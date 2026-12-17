$ErrorActionPreference = 'Stop'
$nodeVersion = '24.24.0'

function Test-NodeVersion([string]$Path) {
    try {
        $version = & $Path --version 2>$null
        return ($LASTEXITCODE -eq 0 -and $version -match '^v(\d+)\.\d+\.\d+$' -and [int]$Matches[1] -ge 22)
    } catch {
        return $false
    }
}

try {
    Set-Location -LiteralPath $PSScriptRoot
    $systemNode = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue
    if ($systemNode -and (Test-NodeVersion $systemNode.Path)) {
        $node = $systemNode.Path
    } else {
        # PROCESSOR_ARCHITEW6432 is the native architecture when PowerShell is emulated.
        $architecture = $env:PROCESSOR_ARCHITEW6432
        if (-not $architecture) { $architecture = $env:PROCESSOR_ARCHITECTURE }
        switch ($architecture) {
            'AMD64' {
                $platform = 'win-x64'
                $sha256 = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'
            }
            'ARM64' {
                $platform = 'win-arm64'
                $sha256 = 'd195496fd982b3eb399836039a4e94a110c887aa500d33ac3e4c0a4f347de096'
            }
            default { throw "Automatic Node.js setup is unavailable on Windows architecture '$architecture'. Use Node.js 22 or newer." }
        }

        $runtime = Join-Path $PSScriptRoot '.runtime'
        $node = Join-Path $runtime "node-v$nodeVersion-$platform.exe"
        if (-not ((Test-Path -LiteralPath $node -PathType Leaf) -and (Test-NodeVersion $node))) {
            $null = [System.IO.Directory]::CreateDirectory($runtime)
            $download = Join-Path $runtime ('.download-' + [guid]::NewGuid() + '.exe')
            try {
                Write-Host "Downloading Node.js $nodeVersion ($platform)..."
                $url = "https://nodejs.org/dist/v$nodeVersion/$platform/node.exe"
                Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $download -TimeoutSec 120
                if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne $sha256) {
                    throw 'The Node.js download failed SHA-256 verification.'
                }
                if (-not (Test-NodeVersion $download)) {
                    throw 'The downloaded Node.js cannot run on this system.'
                }
                try {
                    Move-Item -LiteralPath $download -Destination $node -Force
                } catch {
                    if (-not (Test-NodeVersion $node)) { throw }
                }
            } finally {
                Remove-Item -LiteralPath $download -ErrorAction SilentlyContinue
            }
        }
    }
    & $node (Join-Path $PSScriptRoot 'server.mjs')
    exit $LASTEXITCODE
} catch {
    [Console]::Error.WriteLine("Cannot start Rocket.Chat Export: $($_.Exception.Message)")
    exit 1
}
