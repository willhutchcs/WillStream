# WillStream Android TV Client

Standalone native Android TV / Fire TV APK (**Media3 ExoPlayer** + **OkHttp** + **WebView** + **ONNX Runtime**), with optional **WillStream Home Server** mode.

In **Standalone Mode** (enabled by default), the TV app directly fetches live NBA/NFL/sports scoreboards, scrapes configured source websites and the FMHY catalog, extracts and bitrate-probes players in off-screen `WebView` instances, injects `Referer`/`Origin` headers into ExoPlayer, and runs **Willblock** ONNX commercial detection on-device.

## 1. Optional Home Server Mode

If you prefer offloading scraping, multi-tab probing, or PyTorch retraining to a PC or Raspberry Pi, disable **Standalone Mode** in **Settings** and connect to your Home Server:

The desktop WillStream app can host the service from **Settings → TV Server**. Configure the port and optional Bearer token there, then enable **Enable Android TV Home Server**. It is disabled by default.

For a separate server process, run from the WillStream repo root on your PC / home server:

```bash
# Full mode (recommended): Chromium scraper/prober + Willblock AI + thumbnail downscaler
npm run start:tv

# Pure headless Node mode (no Electron/display required; static HLS discovery only)
npm run start:tv:node
```

Optional environment variables:
- `WILLSTREAM_HOST=0.0.0.0` (default)
- `WILLSTREAM_PORT=17845` (default)
- `WILLSTREAM_TOKEN=your-secret` (optional Bearer auth)

The server prints your LAN URL (e.g. `http://192.168.1.50:17845`).

## 2. Build the APK

Requires **JDK 17+** (JDK 21 works) and the **Android SDK** (`platform-35` & `build-tools`).

### Option A: Android Studio (easiest)
1. Open the `android-tv/` folder in Android Studio.
2. Wait for Gradle sync.
3. Click **Build → Build Bundle(s) / APK(s) → Build APK(s)**.

### Option B: Command Line
```bash
cd android-tv
./gradlew assembleRelease   # standard app id: com.willstream.tv
./gradlew assembleDebug     # development app id: com.willstream.tv.debug
```

APK outputs:
- `app/build/outputs/apk/release/app-release.apk`
- `app/build/outputs/apk/debug/app-debug.apk`

Sideload to Android TV / Fire TV:
```bash
adb connect <TV_IP>:5555
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

## 3. First-Run Setup
1. Launch **WillStream TV** on your TV.
2. Enter your Home Server URL (e.g. `http://192.168.1.50:17845`) and optional Bearer token.
3. Press **Test Connection** → **Save**.

## 4. In-App Updates

Open **Settings → App Updates** and choose **Check for Updates**. The app checks the latest published GitHub Release and looks for the APK matching the installed build (`WillStream-TV-debug.apk` for debug builds or `WillStream-TV.apk` for release builds). If an update is available, **Download & Install** stages the APK with Android's package installer; Android may ask you to allow WillStream TV to install updates from this source.

The app is configured for the public `willhutchcs/WillStream` repository, so **no access token is required** to check for updates or download the APK. The token field in App Updates is optional and only useful if you hit GitHub API rate limits; if entered, it is encrypted with Android Keystore on the TV. Release assets with a GitHub SHA-256 digest are verified before installation.

Release tags use `vMAJOR.MINOR.PATCH` form, such as `v1.1.4`. Before a future release, bump `versionName` and `versionCode` in `app/build.gradle.kts`, commit the changes, and push a matching tag. The workflow publishes both `WillStream-TV.apk` (release) and `WillStream-TV-debug.apk` (debug). Both variants use the preserved local Android signing key supplied through the `WILLSTREAM_DEBUG_KEYSTORE_BASE64` Actions secret, so future in-app updates can replace either installed app without a signature mismatch. Keep using that key for updates.

## Remote Controls
- **D-Pad + OK**: Navigate scoreboard, launch game, or open player control bar.
- **Play/Pause or `M` (on scoreboard)**: Queue up to 4 games for **Multistream**.
- **Channel Up/Down (`PG+`/`PG-`)**: Switch focused multistream pane (or next source / manual ad break in single-stream).
- **Menu**: Open Settings / Player controls.
- **Back**: Dismiss overlay → exit manual ad break → return to scoreboard.
