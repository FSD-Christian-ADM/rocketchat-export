# NOTE: This tool was made for a personal one time use purpose and is 100% vibe-coded. there is absolutely no guarantee for flawless and damgeless operation!



# Rocket.Chat Local Export

A local Node.js application for exporting your own accessible Rocket.Chat conversations as JSON and an offline HTML archive. Targets Rocket.Chat **8.5.1**. Apps-Engine 1.63.0 requires no separate integration.

## Start on Windows or Linux

The launcher uses Node.js 22 or newer if it is already on `PATH`. Otherwise, it downloads a pinned Node.js LTS release from nodejs.org, verifies its SHA-256 checksum, and saves the executable in `.runtime/` for subsequent starts. No administrator rights, changes to `PATH`, or `npm install` are needed.

1. On Windows, double-click **start.cmd**. On Linux, run **`bash start.sh`** from the project directory.
2. Open **http://127.0.0.1:4317** in your browser.
3. Enter your Rocket.Chat workspace URL, personal access token (API key), and user ID. These are the credentials of the person using this app.
4. Select conversations, then click **Export now**.
5. Open the archive link, or open **exports/<unique-export-folder>/index.html** directly in your browser.

Automatic setup supports Windows x64/ARM64 with PowerShell and Linux x86-64/ARM64 with glibc, Bash, `curl`, `tar`, and GNU coreutils. The first download needs internet access and a writable project directory. On other Linux distributions or architectures, use a compatible Node.js 22 or newer on `PATH` and run `bash start.sh`. If Node.js is already installed, you can also run `node server.mjs` directly.

Use **How do I create a Rocket.Chat API token?** in the connection form for instructions. Rocket.Chat requires both the personal access token and user ID. The tool does not request your password.

Keep the terminal open while exporting. Stop the server with Ctrl+C. For another port, set `RC_EXPORT_PORT` before starting: on Linux `RC_EXPORT_PORT=4318 bash start.sh`, or from PowerShell `$env:RC_EXPORT_PORT = '4318'; .\start.cmd`. Open the printed URL.

When sharing the application, leave out `exports/` and `.qa/`; they can contain archives or local browser data. The `.runtime/` directory can be omitted as well.

## Archive contents

Each export creates a new, unique folder in this project's **exports/** directory:

- One JSON file per successfully fetched conversation.
- **index.html**: a standalone viewer containing all exported conversations, CSS, JavaScript, and message data. It works offline without a running server.
- **manifest.json**: conversation inventory, result counts, errors, and discovery warnings.

The viewer uses a dark messenger layout, your messages on the right, local dates and author names, full-conversation search including thread replies, and a right-hand thread sidebar. Nested reply relationships open as subthreads when supplied by Rocket.Chat. Search results include replies even when their thread is closed. Conversations initially display the latest 2,000 top-level messages in chronological order and open at the bottom. Choose 500, 2,000, 10,000, or all messages; load older messages above without losing your scroll position. Search covers every exported message, including messages not yet displayed.

The archive includes direct and group direct messages, joined public/private rooms, team rooms, discussions, archived rooms returned by membership APIs, bot messages, available system events, reactions with usernames, quote blocks, mentions, edited timestamps/editor, pin/star metadata, and available poll/card/call metadata. Full sanitized metadata is retained in JSON; individual messages have no metadata dropdown in the viewer. Room authors have consistent colored initials generated locally from their identity. Common Markdown (links, bold, italics, inline/fenced code, quote blocks) is rendered safely; other formatting remains readable text or metadata. Poll/card/call payloads are preserved as available metadata; interactive actions are not executed.

File, image, video, and audio binaries and avatars are never fetched. They become filename/type placeholders. Textual quote/card data is retained, with media properties and credential-like fields removed. Custom emoji names and reactions are retained without downloading emoji images. Giphy HTTPS references are retained: direct GIF URLs have a click-to-load button; other Giphy links open externally. Ordinary links never generate automatic previews. A GIF request goes directly to Giphy only after clicking.

## Reliability and limits

The exporter uses subscriptions.get, rooms.get, channels.list.joined, groups.list, im.list and teams.list for discovery, the version-appropriate channels/groups/im.history endpoints, and chat.getThreadMessages/chat.getMessage for reply recovery. It does not use rooms.history, which was introduced after 8.5.1.

Pagination continues to an empty page or explicit total; it does not assume the requested page size is honored. Message IDs are deduplicated. A fixed history cutoff excludes new messages during export. Rate limits retry up to four times; requests time out after 60 seconds. A room-history failure is reported without writing a misleading partial room JSON. Thread fetch failures and reported reply-count gaps trigger a room-message query fallback compatible with 8.5.1. Accessible orphan replies are retained when a parent was deleted. If the fallback enumerates available replies successfully, stale/deleted reply-count differences become availability notes with a structured threadReport, rather than failing the chat. Unresolved fetch failures still set complete:false with warnings. Empty conversations are skipped without writing per-chat JSON or listing them in the viewer.

This is an API-level export, not a database backup:

- Only content visible to the supplied account and API is available. The app never joins rooms.
- Discovery failures appear as warnings. Hidden chats are supplemented from subscriptions; archived memberships are included when the server returns them.
- Teams are represented by their joined rooms, with team IDs/names; team membership does not imply access to every team room.
- Deleted message markers, edit metadata, poll results, and call records are included only if returned. Deleted content and earlier edit versions are not reconstructed.
- End-to-end encrypted messages cannot be decrypted by this tool; ciphertext/available metadata is retained.
- Native parent-thread references are preserved. Subthreads are displayed only when those relationships actually exist in the source data. Quotes do not invent thread relationships.
- Concurrent edits/deletions can affect pagination. Export while the workspace is quiet for best consistency.
- Quotes embedded in Markdown are rendered as blockquotes; structured quote payloads retain their text/author. Missing quote content cannot be recovered automatically.
- Large archives require enough memory for both server export generation and browser JSON loading. The HTML viewer embeds all selected chats; export smaller selections for very large histories.

## Local storage and credentials

The server binds only to 127.0.0.1 and checks Host, Origin, and session ownership. Credentials remain in server memory, are never saved to configuration or logs, and are removed on disconnect or server shutdown. Do not close the browser alone if you want to clear the server's session; use Disconnect or stop the server. Connection URLs may include a workspace subpath. HTTPS certificate validation stays enabled; install your organization's trusted CA appropriately if necessary.

All application, runtime, and export files stay in this project directory. The app uses only Node.js built-ins, creates export files exclusively, and never overwrites existing exports. Source creation did not modify pre-existing project files. JSON/HTML archives contain private conversation content, so store and share them accordingly.

## Validation

Run **npm test**. The tests cover capped/stalled pagination, nested thread recovery, incomplete thread handling, discovery, attachment exclusion, metadata retention, and safe embedded JSON. Live workspace behavior still needs validation with your own account; no credentials are bundled.

Official references:
- https://developer.rocket.chat/apidocs/authenticate-a-rest-client
- https://developer.rocket.chat/apidocs/get-channel-history
- https://developer.rocket.chat/apidocs/get-thread-messages
- https://developer.rocket.chat/apidocs/get-rooms
The end-to-end test also starts a local mock Rocket.Chat server and creates a clearly named **QA fixture** archive under exports/. This contains synthetic messages only. Browser verification can be repeated with **node qa-browser.mjs** after **npm test**; that helper uses installed Google Chrome on Windows and keeps its test HTML, profile, and screenshot in **.qa/**. Common reaction names render as emoji; custom or unknown emoji retain their original shortcode and reaction usernames.
