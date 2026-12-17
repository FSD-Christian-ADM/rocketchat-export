#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
node_version=24.24.0
minimum_major=22

usable_node() {
    local version
    version=$("$1" --version 2>/dev/null) || return 1
    [[ $version =~ ^v([1-9][0-9]*)\.[0-9]+\.[0-9]+$ ]] &&
        (( BASH_REMATCH[1] >= minimum_major ))
}

fail() {
    printf 'Cannot start Rocket.Chat Export: %s\n' "$1" >&2
    exit 1
}

if system_node=$(command -v node) && usable_node "$system_node"; then
    exec "$system_node" server.mjs
fi

case "$(uname -s):$(uname -m)" in
    Linux:x86_64)
        platform=linux-x64
        sha256=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937
        ;;
    Linux:aarch64|Linux:arm64)
        platform=linux-arm64
        sha256=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8
        ;;
    *)
        fail 'Automatic Node.js setup is available on Linux x86-64 and ARM64. Use Node.js 22 or newer for your system.'
        ;;
esac

distribution="node-v$node_version-$platform"
runtime="$PWD/.runtime"
node="$runtime/$distribution"
if ! usable_node "$node"; then
    for tool in curl sha256sum tar; do
        command -v "$tool" >/dev/null || fail "Automatic Node.js setup requires $tool."
    done
    mkdir -p -- "$runtime" || fail "Cannot create $runtime."
    staging=$(mktemp -d -- "$runtime/.download-XXXXXXXX") || fail "Cannot create a temporary directory in $runtime."
    trap 'rm -rf -- "$staging"' EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM

    archive="$staging/$distribution.tar.gz"
    printf 'Downloading Node.js %s (%s)...\n' "$node_version" "$platform"
    curl --fail --silent --show-error --proto '=https' --connect-timeout 15 --max-time 120 \
        --output "$archive" "https://nodejs.org/dist/v$node_version/$distribution.tar.gz" ||
        fail 'The Node.js download failed. Check your internet connection and try again.'
    (cd -- "$staging" && printf '%s  %s.tar.gz\n' "$sha256" "$distribution" | sha256sum --check --status) ||
        fail 'The Node.js download failed SHA-256 verification.'
    tar -xzf "$archive" -C "$staging" "$distribution/bin/node" ||
        fail 'The Node.js archive could not be extracted.'
    candidate="$staging/$distribution/bin/node"
    usable_node "$candidate" ||
        fail 'The downloaded Node.js cannot run on this system. Use Node.js 22 or newer for your distribution.'
    mv -fT -- "$candidate" "$node" || fail "Cannot install the Node.js executable in $runtime."
    rm -rf -- "$staging"
    trap - EXIT INT TERM
fi

exec "$node" server.mjs
