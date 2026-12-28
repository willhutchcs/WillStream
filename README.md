# WillStream

A standalone, cross-platform (Windows, Linux, and Raspberry Pi) Electron sports scoreboard and stream player with multistreaming, AI commercial detection (**Willblock**), live stream chat overlay, and ad/popup protection.

## Features

- **Live NBA & NFL Scoreboard Home Page**:
  - Dedicated **NBA**, **NFL**, and **Settings** tabs with full keyboard / remote D-pad navigation.
  - Displays team logos, division rankings (`#1`, `#2`, etc.), conference seeds (`East` / `West`), live quarter/clock, upcoming tipoff/kickoff times, and final results.
  - Press `M` on game cards to queue **Multistream**, then press `Enter` / `W` to search your `sources.txt` sites, probe bitrates across embedded iframes, and launch playback.
  - Randomized spinning **Loading Screen** icons from `loading_icons/` with live probing progress.
- **Multistream & Live Drawer**:
  - Watch up to 4 streams simultaneously in **Grid** or **Focus** layout, mute/focus individual panes, or add another game mid-stream from the right-hand Multistream drawer.
- **Floating iOS-Style Stream & Home Notifications**:
  - **Clutch & Overtime Alerts**: Polls live NBA/NFL games (`Q4 <= 7:00 & <= 10 pts` for NBA, `Q4 & <= 7 pts` for NFL, plus OT) and shows a top-center frosted notification to **Add to Multistream**, **Switch Stream**, or **Dismiss**.
  - **Buffering Fallback Prompt**: Detects stalled/buffering playback and offers one-click switching to the next lower-bitrate candidate.
  - **GitHub Auto-Update Prompt**: Every time you return to or open the home page, WillStream checks the GitHub repo for updates and prompts with **`Update Now`** / **`Later`**.
  - Works in both windowed and borderless modes and supports **Arrow keys / D-pad** + **Enter** + **Esc** without leaving your controller/keyboard.
- **Willblock Commercial Blocker & Model Training**:
  - Polls active NBA streams every 3 seconds with a local `ResNet18` ONNX model (`nba_vs_ad.onnx`), requiring 2 consecutive ad detections before activating.
  - Three commercial modes in **Settings → Willblock**: **Overlay** (image + `music.mp3`), **Video** (`videos/` folder), or **Game** (5 built-in retro arcade mini-games, showing live game PiP in the bottom corner when basketball returns).
  - **Manual Ad Break (`P`)**: Toggle anytime on any stream to show Willblock while keeping the muted stream visible in the bottom-right corner.
  - **Wrong-Read Training & Live Retrain**: Enable in **Settings → Training**, click **Wrong Read** (or press your configured hotkey, `F6` by default) to save misclassified scans under the opposite label in `willblock/training_data/`, and click **Retrain Model** (`willblock/retrain.py`) to fine-tune `nba_vs_ad.pth`, re-export ONNX, and hot-reload weights without restarting.
- **Stream Chat Overlay**:
  - Observes host-page stream chat divs and renders the last 5 messages transparently in the top-left corner (`C` to toggle), with configurable **Opacity** (default `70%`) in **Settings → Chat**.
- **Themes, Adblocker, Site Finder & Proxy**:
  - Includes Dark and **Christmas** theme (falling snow, lights, snowmen, and randomized `music/christmas.mp3` menu playback).
  - Multi-layer ad/popup/redirect blocking with community filter lists, smart 3rd-party policy, cosmetic overlay shield, `sources.txt` live reload, and SOCKS5 / HTTP(S) proxy + WebRTC leak protection.

## Setup & Running (Windows, Linux, & Raspberry Pi)

Requires **Node.js 20+ (LTS)** and Git (with **Git LFS** if pulling `willblock/Willblock-main/music.mp3`):

```bash
git clone https://github.com/willhutchcs/WillStream.git
cd WillStream
npm install
npm start
```

> **Note for Raspberry Pi (64-bit Raspberry Pi OS)**: Install Node.js 20+, then run `npm install && npm start` (or `npx electron . --no-sandbox` if user-namespace sandboxing is restricted on your kernel).
>
> **Note for Model Retraining**: **Settings → Training → Retrain Model** uses Python with `torch`, `torchvision`, `onnx`, and `Pillow` (`pip install torch torchvision onnx pillow`).

Run unit tests:

```bash
npm test
```

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `B` / `F9` / `F11` / `Ctrl+H` | Toggle Borderless / Cinema Mode |
| `C` | Toggle Top-Left Stream Chat Overlay |
| `P` | Toggle Manual Ad Break (Stream in Bottom Corner) |
| `Ctrl+B` | Toggle Willblock Commercial Override |
| `F6` (configurable) | Report Wrong Willblock Reading (Save Training Mistake) |
| `Ctrl+T` | Toggle Always-on-Top |
| `Ctrl+M` | Mute / Unmute Stream Audio |
| `Ctrl+R` / `F5` | Hard Reload Stream |
| `Arrow Keys` + `Enter` / `Esc` | Highlight & Activate Floating iOS Notifications |
| `Esc` / `G` | Return Stream from Game Corner PiP |

### KUNSI MX3 Pro Remote Controls

WillStream works out of the box with both the air-mouse/D-pad side and QWERTY back side of the **KUNSI MX3 Pro** 2.4GHz USB remote (Windows, Linux, & Raspberry Pi):

- **D-Pad (`Up` / `Down` / `Left` / `Right`) + `OK`**: Navigate scoreboard games, top bar buttons, Settings, and floating iOS notifications.
- **`Play / Pause`**: Launch focused game on the scoreboard, or pause/play the stream video while watching.
- **`Back` / `Return`**: Universal back (dismisses notifications, closes drawer/PiP/Settings, or stops stream back to Home).
- **`Home`**: Jumps back to the Scoreboard home page from anywhere.
- **`Menu`**: Opens/closes Settings from anywhere.
- **`PG+` / `PG-` (`PageUp` / `PageDown`)**: Switches focused stream pane in Multistream, toggles Chat/Manual Ad Break in single-stream, or scrolls faster on the scoreboard.
- **`Stop`**: Stops active stream(s) back to Home.

## Android TV Home Server

The native Android TV app connects to a Home Server hosted by WillStream. In the desktop app, open **Settings → Server** to configure the TV Server's bind address, port, optional Bearer token, and TV features, then enable it with **Enable Android TV Home Server**. The server is off by default. The same backend can run without the desktop window using `npm run start:tv` (Electron mode) or `npm run start:tv:node` (static, pure-Node mode).

The Android TV project is in `android-tv/`; build the debug APK with `gradle assembleDebug` from that directory. The resulting APK is at `android-tv/app/build/outputs/apk/debug/app-debug.apk`.

## Browser Web App (LAN / Tailscale)

WillStream includes a responsive browser Web App, disabled by default. Open **Settings → Server → Web App (LAN / Tailscale)**, enable **Enable Browser Web App**, optionally configure device pairing / an access token, and click **Save & Apply** (default port `17847`, bind address `0.0.0.0` for LAN/Tailscale access).

The Server settings list the URLs to open from a phone, tablet, or another computer:

- **This device:** `http://127.0.0.1:17847`
- **Local network:** `http://<your-lan-ip>:17847`
- **Tailscale:** `http://<your-tailscale-100.x-ip>:17847` (when Tailscale is running and bound to all interfaces)

The web app shows live scoreboards for NBA, NFL, soccer/fútbol, NCAA, NHL, MLB, golf, UFC/MMA, tennis, F1, and Big Events, lets you search games or keywords, resolves streams through the desktop server, and plays HLS, DASH, and MP4 streams via the local proxy (bundled `hls.js` + `dash.js`). Failed candidates automatically fail over to the next source when available.

### Device Pairing & Security

- **Require device pairing** is enabled by default when bound to LAN/Tailscale (`0.0.0.0`). Click **Generate Pairing Code** in **Settings → Server → Device Pairing**, then enter the 6-character code in the browser.
- Each paired browser receives its own revocable device token (stored hashed on disk); revoke any browser from Server settings.
- HLS/DASH proxy URLs and EventSource tickets use short-lived HMAC-signed scoped tokens instead of exposing the master token. Tokens are minted per stream/event and expire automatically.
- Master tokens and proxy passwords are encrypted at rest through the OS secure storage (`safeStorage`/DPAPI/Keychain) when available.
- The HTTP API/Web App server enforces rate limits and an origin allowlist (same-origin + localhost by default; add LAN origins in **Settings → External JS API → Allowed CORS Origins**).

## Willblock Model Lifecycle

- Retraining (`Settings → Training → Retrain Model`) now uses a deterministic **video/session-grouped validation split**, reports validation accuracy, false-positive rate, and expected calibration error (ECE), and records model versions/backups in `willblock/model_manifest.json`.
- **Rollback Last Model** restores the previous ONNX/weights backup and hot-reloads it.
- Quantized INT8 models (`willblock/*.int8.onnx`, ~11 MB each instead of ~43 MB) are preferred automatically when present; package builds include the base ONNX + INT8 sports models rather than all float32 models.
- `python willblock/evaluate_models.py` writes grouped-split/calibration reports to `willblock/model_reports/<sport>.json` and updates the manifest; optional hard-negative screen frames can be placed in `willblock/auto_datasets/<sport>/eval_hard_negatives/{game,ad}`.
- `python willblock/quantize_models.py` generates INT8 variants (requires `onnxruntime` + `onnx`).
- Runtime telemetry counters (scans, ad/game predictions, blocks, overrides, wrong reads, retrains, rollbacks) are stored per sport and shown in Training settings. Use only content you have the right to use when collecting training frames.

## Testing, Diagnostics & Signed Releases

- `npm test` runs unit/integration tests; `npm run test:e2e` runs real Electron E2E checks (multistream, Web App pairing/auth/assets, browser player failover/session cleanup). CI runs both on pushes/PRs.
- Structured JSON logs with sensitive-value redaction rotate under `<userData>/logs/willstream.log`; uncaught errors, renderer/child crashes, and performance-budget violations are logged. Memory/process budgets are sampled periodically and exposed via the API status payload.
- Packaged desktop builds do not run `git pull`. The desktop app checks the public `willhutchcs/WillStream` GitHub Releases feed for a newer `WillStream-Desktop-*-win-x64.exe` without requiring an access token, shows an in-app update banner, streams the download with progress, and verifies the release asset's SHA-256 digest before launching it. `Settings → General & Playback → App Updates` includes a manual **Check for Updates** button. Optional overrides: `WILLSTREAM_UPDATE_REPO_OWNER`, `WILLSTREAM_UPDATE_REPO_NAME`, `WILLSTREAM_UPDATE_API_URL`, `WILLSTREAM_UPDATE_GITHUB_TOKEN`, and the signed-manifest flow (`WILLSTREAM_UPDATE_MANIFEST_URL`, `WILLSTREAM_UPDATE_PUBLIC_KEY`) generated with `npm run release:manifest -- --private-key <pem> --version <ver> --artifact <file> --url <url> --platform win32 --arch x64 --out dist/update-manifest.json`. Code signing can be enabled with electron-builder's standard `CSC_LINK` / `CSC_KEY_PASSWORD` environment variables.
- **Loading screens:** `Settings → General & Playback → Loading Screens → Disable loading spinner pictures & graphics` hides spinning artwork across the desktop loading screen, Web App loading/player overlays, and Android TV loading overlay. It is off by default and is honored by the TV/Web App servers through `/api/tv/health` and `/api/tv/assets/loading-icons`.
- **Public update feed:** release artifacts are published directly to the public `willhutchcs/WillStream` repo so Android TV and desktop apps update without any end-user access token. After publishing a new release, you can also mirror to another repo if desired with `npm run release:mirror -- --tag vX.Y.Z` (requires `gh` auth).

## Local HTTP API (`http://127.0.0.1:17845`)

WillStream exposes a configurable local HTTP+JSON API (`Settings → External JS API`) with `/api/health`, `/api/status`, `/api/find`, `/api/watch`, `/api/stop`, `/api/sources`, and `/api/window`.
