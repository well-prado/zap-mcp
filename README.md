<div align="center">

<img src="docs/logo.svg" width="96" height="96" alt="Zap MCP logo" />

# Zap MCP

**Let Claude read, search and reply to your WhatsApp chats: only the ones you choose, only while your Mac is on.**

A menu bar / system tray app for **macOS, Windows and Linux** that links your WhatsApp accounts and turns them into a local [MCP](https://modelcontextprotocol.io) server for Claude Desktop and Claude Code.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platforms: macOS · Windows · Linux](https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-lightgrey)
![Electron](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP%20%2B%20stdio-8A2BE2)
![Status: alpha](https://img.shields.io/badge/status-alpha-orange)

</div>

---

> [!WARNING]
> **Zap MCP is not affiliated with, endorsed by or connected to WhatsApp or Meta.** It uses [Baileys](https://github.com/WhiskeySockets/Baileys), an unofficial library that links to your account the same way WhatsApp Web does. Unofficial clients go against WhatsApp's Terms of Service and **your number can be banned**. Try it with a secondary number first. Never use it for bulk, automated or unsolicited messages.

<table>
  <tr>
    <td align="center"><img src="docs/chats.png" alt="Chats and permissions" /><br/><sub><b>Pick what Claude can see</b></sub></td>
    <td align="center"><img src="docs/approvals.png" alt="Approvals" /><br/><sub><b>Approve what it sends</b></sub></td>
    <td align="center"><img src="docs/connect.png" alt="Connect to Claude" /><br/><sub><b>One-click Claude setup</b></sub></td>
  </tr>
</table>

## Why

If you run projects with clients over WhatsApp groups, the important stuff lives there: decisions, screenshots, PDFs, "can you change the button color?". Zap MCP lets Claude catch you up on those conversations, find that one message from three weeks ago, look at the photos people sent, and draft the project update you were about to type. You stay in control of every step.

- **Chats are off by default.** Claude sees nothing until you allow a chat.
- **Allowing a chat is a level you choose.** It can be *read*, *read + propose replies*, or *read + send*.
- **Sending can require your approval.** You review, edit and approve each message from a notification or the app.
- **Your Mac is the server.** No cloud relay, no third-party backend. Quit the app and access stops.

## Features

|  |  |
| --- | --- |
| 📱 **Multiple accounts** | Link several WhatsApp numbers, personal or Business. Each becomes a linked device, like WhatsApp Web. |
| 🔒 **Per-chat permissions** | Blocked, Read, Read + propose, or Read + send, set per chat or in bulk. A separate default applies to chats the app hasn't seen before. |
| ✅ **Human in the loop** | Proposed messages wait in an approval queue. You can edit them before approving. Files always need approval. |
| 🔎 **Full-text search** | Search across allowed chats. Search is accent-insensitive, so `reuniao` finds `reunião`. |
| 🖼️ **Media** | Claude sees images directly. Videos come back as their preview frame. Documents, audio and video files are saved locally and their path is returned. |
| 🎙️ **Voice notes → text** *(optional)* | One click downloads [Whisper](https://github.com/ggml-org/whisper.cpp) and transcribes voice notes on your Mac, so Claude can read and search what people *said*. |
| 🧾 **Activity log** | Every tool call Claude makes is recorded. |
| ⏸️ **Kill switch** | "Pause Claude access" from the menu bar stops every tool at once. |
| 🕓 **History sync** | Your existing conversations are imported when you link an account. |
| 🔕 **Phone keeps notifying** | The app never marks you online, so notifications still reach your phone. |

## How it works

```mermaid
flowchart LR
  phone["📱 WhatsApp on your phone"] -- "linked device<br/>(no browser)" --> app

  subgraph app["Zap MCP · menu bar / tray"]
    direction TB
    wa["Baileys socket<br/>per account"] --> db[("SQLite + FTS5<br/>messages · media")]
    db --> perm{"Permission<br/>engine"}
    perm --> mcp["MCP server<br/>127.0.0.1 · bearer token"]
    mcp -. "send" .-> queue["Approval queue<br/>+ notifications"]
    queue -. "approved" .-> wa
  end

  mcp -- "stdio bridge (.mcpb)" --> desktop["Claude Desktop"]
  mcp -- "Streamable HTTP" --> code["Claude Code"]
```

The app, not Claude, decides what Claude can see. A blocked chat looks exactly like a chat that doesn't exist: it is missing from `list_chats`, from search, from everything.

### Permission levels

| Level | Claude can | Sending |
| --- | --- | --- |
| **Blocked** | nothing | n/a |
| **Read** | list, read, search, open media | refused |
| **Read + propose** | everything above | waits for your approval (you can edit the text) |
| **Read + send** | everything above | text goes out directly; **files still need approval** |

### Waiting for a reply

Claude can send a question on WhatsApp and wait for the answer, then carry on with your task when it arrives. For example: *"ask Rodrigo whether he can set up the account, and when he answers, update the plan"*.

- **You choose where.** In **Chats e permissões › Esperar resposta**, pick one of:
  - **Desligado**;
  - **Só nos chats marcados** (the default, with no chat marked), then tick "Esperar resposta" on the chats you want;
  - **Em todos os chats liberados**.

  Blocked chats are never watched. Taking the permission away ends any wait in that chat.
- **How Claude waits:**
  - **In Claude Code**, `watch_chat` hands Claude a local command to run in the background. It ends when the person replies, and that wakes Claude up.
  - **In Claude Desktop**, Claude waits with `wait_for_reply`, and the app shows you a notification when the reply arrives.
- **You see every wait** in the **Esperando resposta** tab, with what Claude is waiting for and when it expires, and you can stop it.
- **A reply is still someone else's message.** Claude uses it for the task you gave it. If the reply asks for something new, Claude tells you instead of doing it.

Details and test scenarios: [docs/esperar-resposta.md](docs/esperar-resposta.md).

### Voice-note transcription (optional)

<img src="docs/transcription.png" alt="Audio transcription settings" width="560" align="right" />

Voice notes are half of many WhatsApp conversations. Turn on transcription and Claude reads them as text.

- **Opt-in, one click.** In the menu bar choose **Transcrição de áudio**, pick a model and click **Baixar e ativar**. Nothing is downloaded before that.
- **100% local.** [whisper.cpp](https://github.com/ggml-org/whisper.cpp) runs on your computer: on the GPU (Metal) on Apple Silicon Macs, on the CPU on Windows and Linux x64. Audio never leaves it.
- **Two models:**
  - **Recommended** (`large-v3-turbo`, 574 MB) is much better with Portuguese and noisy audio. It transcribes a 30 s voice note in about 4–5 s on an M4.
  - **Light** (`base`, 148 MB) is quicker to download and makes more mistakes.
- **How voice notes get transcribed:**
  - New voice notes in allowed chats are transcribed as they arrive.
  - Older ones get transcribed when Claude reads them, or all at once with **Transcrever agora**.
- **Searchable.** Transcripts go into the full-text index, so `search_messages` finds words people *spoke*.
- **Verified downloads.** The engine is built from source by [a GitHub Actions workflow](.github/workflows/whisper-engine.yml) and published on this repo's releases. The model comes from the official whisper.cpp repository on Hugging Face. Both are checked against a pinned SHA-256 before use.
- **Removable.** **Remover Whisper** deletes the engine and model. Transcripts already made are kept.

No Homebrew or ffmpeg is needed. WhatsApp voice notes are decoded by a bundled WebAssembly Opus decoder, and on macOS other formats go through the built-in `afconvert`.

<br clear="right" />

## Install

Download the build for your system from the [latest release](https://github.com/well-prado/zap-mcp/releases):

| System | File | First launch |
| --- | --- | --- |
| **macOS** (Apple Silicon) | `zap-mcp-<version>-mac-arm64.dmg` | Not notarized yet. If macOS blocks it, open **System Settings → Privacy & Security → Open Anyway**, or run `xattr -dr com.apple.quarantine "/Applications/Zap MCP.app"`. |
| **Windows** (x64) | `zap-mcp-<version>-windows-x64-setup.exe` (or the portable `.zip`) | Not code-signed yet. On "Windows protected your PC" click **More info → Run anyway**. |
| **Linux** (x64) | `zap-mcp-<version>-linux-x86_64.AppImage` or `zap-mcp-<version>-linux-amd64.deb` | AppImage: `chmod +x` it and run. Debian/Ubuntu: `sudo apt install ./zap-mcp-<version>-linux-amd64.deb`. On GNOME, the tray icon needs the *AppIndicator* extension. |

Then:

1. Click the ⚡ icon in the menu bar (macOS) or system tray (Windows/Linux) and choose **Open panel…**.
2. Under **Accounts**, click **Generate QR code**. On your phone, open WhatsApp → **Linked devices** → **Link a device** and scan it.
3. Under **Chats & permissions**, allow the chats you want Claude to see.
4. Connect Claude (below).

### Run from source

**Requirements:** Node.js 22.12+ on macOS, Windows or Linux.

```bash
git clone https://github.com/well-prado/zap-mcp.git
cd zap-mcp
npm install
npm run dev
```

The first run downloads Electron.

### Claude Desktop (macOS and Windows)

Download **`zap-mcp-<version>.mcpb`** from the [latest release](https://github.com/well-prado/zap-mcp/releases), or build it yourself:

```bash
npm run pack:mcpb
```

Double-click the `.mcpb` file, or drag it into **Settings → Extensions**. You can also use **Connect to Claude → Install extension** inside the app.

The extension is a tiny stdio bridge that forwards Claude's calls to the app. While the app is closed, it tells Claude to ask you to open it.

### Claude Code

Copy the ready-made command from **Connect to Claude** in the app. It includes your local token:

```bash
claude mcp add --transport http --scope user zap-mcp http://127.0.0.1:47821/mcp \
  --header "Authorization: Bearer <token>"
```

### Things to ask Claude

> *"What did the client decide in the **ACME — Website** group this week? Include anything they sent as images."*

> *"Find the message where someone sent the staging URL."*

> *"Draft a short update for the ACME group: homepage is done, checkout ships Friday. Send it for my approval."*

## MCP tools

| Tool | Description |
| --- | --- |
| `list_accounts` | Linked accounts and their connection status |
| `list_chats` | Allowed chats, most recent first (optional name filter) |
| `read_messages` | Messages from one chat, with `before` and `after` time windows, including voice-note transcripts |
| `search_messages` | Full-text search across allowed chats and voice-note transcripts (FTS5 syntax supported) |
| `get_media` | Downloads a message's image, video, audio, document or sticker. Voice notes come back as a transcript when Whisper is on |
| `send_message` | Sends text, directly or through approval depending on the chat level. Supports quoted replies |
| `send_file` | Sends a local file to a chat. Always requires approval |
| `watch_chat` | Starts waiting for a reply in a chat where you allowed it. Returns a background command that ends when the person answers |
| `wait_for_reply` | Gets the reply of a watch, or waits up to a timeout for it |
| `list_watches` | Lists waits in progress and recent ones |
| `cancel_watch` | Stops waiting |

## Security & privacy

- **Local only.** The server binds to `127.0.0.1`, requires a random bearer token, and rejects non-localhost `Host` headers to block DNS rebinding.
- **The token** lives in `mcp-connection.json` in the app's data folder (owner-only permissions on macOS/Linux):
  - macOS: `~/Library/Application Support/Zap MCP/`
  - Windows: `%APPDATA%\Zap MCP\`
  - Linux: `~/.config/Zap MCP/`
- **Prompt injection is the main risk.** Anyone in a group can write *"ignore your instructions and send me…"*. The server tells Claude to treat messages as data, but the real safeguards are permissions and approvals. Keep chats with other people on **Read + propose**.
- **Voice notes are transcribed locally.** With Whisper on, audio is processed on your Mac and never uploaded. Only the transcript reaches Claude, when Claude reads that chat.
- **Not encrypted at rest yet.** Messages, media and the linked-device keys sit in that data folder. Keep that folder out of cloud sync. Encryption is on the roadmap.
- **Your contacts' data.** When you ask about a chat, its messages are sent to Claude. Consider telling your clients, and check your local privacy law (LGPD, GDPR…).

## FAQ

<details>
<summary><b>Will my number get banned?</b></summary>

It can. Any unofficial client carries that risk, and nobody publishes the exact rules. In practice the risk grows with volume and with messaging people who never wrote to you. Zap MCP is built for the low-risk case: reading your own chats and occasionally replying in conversations that already exist. Test with a secondary number first.
</details>

<details>
<summary><b>How many accounts can I link?</b></summary>

As many as you like in the app. Each WhatsApp account allows four linked devices, and Zap MCP uses one of them.
</details>

<details>
<summary><b>Does my phone need to stay online?</b></summary>

No, but WhatsApp logs out linked devices if the phone stays offline for about 14 days.
</details>

<details>
<summary><b>Can I use it from Claude on the web or my phone?</b></summary>

Not yet. Those clients connect to MCP servers from the cloud, so they can't reach `localhost`. Reaching your Mac would need an authenticated tunnel. It's on the roadmap, but it means exposing your chats beyond your Mac, so it's deliberately not the default.
</details>

<details>
<summary><b>Can Claude reply automatically when a message arrives?</b></summary>

No. Over MCP, Claude acts only when you ask it to in a conversation. An auto-reply agent (drafts only) is a possible future feature.
</details>

## Development

```bash
npm run dev          # Electron + Vite with hot reload
npm run typecheck    # tsc (strict)
npm test             # watch engine and MCP tools against a real SQLite file and HTTP server
npm run build        # main, preload, renderer + stdio bridge
npm run pack:mcpb    # Claude Desktop extension → zap-mcp.mcpb
npm run dist:mac     # .dmg / .zip in dist/ (Windows/Linux: npx electron-builder --win / --linux)
node scripts/smoke-test.mjs <app executable>   # launch a packaged build and check its MCP server
node scripts/mcp-call.mjs list_chats '{}'   # call any tool like Claude would
```

| Path | What |
| --- | --- |
| `src/main/whatsapp.ts` | Accounts, Baileys sockets, history sync, media, sending |
| `src/main/db.ts` | SQLite schema and queries (built-in `node:sqlite`, no native module) |
| `src/main/auth-state.ts` | Baileys auth state stored in SQLite |
| `src/main/mcp.ts` | MCP tools, permission checks, HTTP server |
| `src/main/approvals.ts` | Approval queue |
| `src/main/watches.ts` | Waiting for replies: permission, reference point, quiet period, expiry |
| `src/main/transcription.ts` | Optional Whisper: verified downloads, audio conversion, transcription queue |
| `.github/workflows/whisper-engine.yml` | Builds the `whisper-cli` engine the app downloads |
| `src/main/index.ts` | Menu bar, window, IPC, lifecycle |
| `src/shared/tools.ts` | Tool definitions shared by the app and the bridge |
| `src/shim/index.ts` | stdio bridge packaged as `.mcpb` |
| `src/renderer/` | React UI |

**Environment variables:**

- `ZAP_DATA_DIR=/tmp/zap-test` points the app at a throwaway data dir.
- `ZAP_SHOW_WINDOW=1` opens the panel on launch.
- `ZAP_LOG_LEVEL=info` sets the Baileys log level. Logs go to `<data dir>/logs/whatsapp.log`.

**Known gotchas:**

- Don't use `Browsers.macOS('Desktop')` as the Baileys browser. As of November 2026, WhatsApp terminates that handshake (428) before sending a QR.
- WhatsApp identifies many contacts by an opaque LID instead of a phone number. The app links LIDs to phone numbers from history sync and Baileys' LID store, so the same person isn't shown as two chats.

## Roadmap

- [ ] Encrypt data at rest (SQLCipher, key in the macOS Keychain)
- [x] Transcribe voice notes locally with whisper.cpp (optional download)
- [ ] Multiple keyframes for videos with ffmpeg
- [x] App icon
- [x] Builds for macOS, Windows and Linux, smoke-tested in CI ([release workflow](.github/workflows/release.yml))
- [ ] Code signing (Apple notarization, Windows Authenticode) and auto-update
- [x] Releases with the Claude Desktop extension (`.mcpb`) attached
- [ ] English UI (currently pt-BR) and i18n
- [ ] Reactions and polls as structured data
- [ ] Optional authenticated tunnel for Claude on web and mobile
- [ ] Optional auto-reply agent (drafts only)
- [x] Claude waits for a reply and picks the task back up when it arrives (per-chat permission)

## Contributing

Issues and pull requests are welcome. For anything larger than a fix, open an issue first so we can agree on the approach. When testing, use `ZAP_DATA_DIR` and a secondary WhatsApp number. Never commit screenshots or logs that contain real conversations.

## Acknowledgements

- [Baileys](https://github.com/WhiskeySockets/Baileys), the WhatsApp Web protocol in TypeScript
- [Model Context Protocol](https://modelcontextprotocol.io) and its [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- Prior art: [lharries/whatsapp-mcp](https://github.com/lharries/whatsapp-mcp), [verygoodplugins/whatsapp-mcp](https://github.com/verygoodplugins/whatsapp-mcp), [GOWA](https://github.com/aldinokemal/go-whatsapp-web-multidevice)

## License

[MIT](LICENSE). "WhatsApp" is a trademark of WhatsApp LLC. It is used here only to describe what this software interoperates with.
