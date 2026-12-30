'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const tvRoot = path.join(__dirname, '../android-tv/app/src/main');
const read = (rel) => fs.readFileSync(path.join(tvRoot, rel), 'utf8');

test('Android TV tvOS redesign and remote navigation wiring', () => {
  const mainLayout = read('res/layout/activity_main.xml');
  const cardLayout = read('res/layout/item_game_card.xml');
  const settingsLayout = read('res/layout/activity_settings.xml');
  const playerLayout = read('res/layout/activity_player.xml');
  const colors = read('res/values/colors.xml');
  const manifest = read('AndroidManifest.xml');
  const strings = read('res/values/strings.xml');
  const mainActivity = read('java/com/willstream/tv/MainActivity.kt');
  const gameAdapter = read('java/com/willstream/tv/GameAdapter.kt');
  const logoLoader = read('java/com/willstream/tv/LogoLoader.kt');
  const models = read('java/com/willstream/tv/Models.kt');
  const settingsActivity = read('java/com/willstream/tv/SettingsActivity.kt');

  // tvOS palette and glass chrome
  assert.match(colors, /<color name="bg">#000000<\/color>/);
  assert.match(colors, /<color name="text_primary">#F5F5F7<\/color>/);
  assert.match(colors, /<color name="accent">#0A84FF<\/color>/);

  // Home shell: pill nav, hero, shelves/grid
  for (const id of ['tabHome', 'tabNba', 'tabNfl', 'heroPanel', 'heroTitle', 'heroAwayLogo', 'heroAwayFallback', 'heroVs', 'heroHomeLogo', 'heroHomeFallback', 'gamesGrid']) {
    assert.ok(mainLayout.includes(`android:id="@+id/${id}"`), `Missing TV main view id=${id}`);
  }
  assert.match(mainLayout, /@drawable\/nav_pill_bg/);
  assert.match(mainLayout, /@drawable\/hero_panel|@drawable\/hero_bg/);
  assert.match(strings, /hint_bar[^<]*D-Pad Navigate/);

  // Cards: focus lift, fallbacks, event-only row
  assert.match(cardLayout, /@drawable\/card_selector/);
  assert.match(cardLayout, /android:id="@\+id\/homeRow"/);
  assert.match(cardLayout, /android:id="@\+id\/awayLogoFallback"/);
  assert.match(gameAdapter, /scaleX\(if \(hasFocus\) 1\.045f else 1f\)/);
  assert.match(gameAdapter, /PAYLOAD_QUEUE/);
  assert.match(gameAdapter, /queuedIds = newQueuedIds\.toSet\(\)/);
  assert.match(gameAdapter, /onGameFocused/);
  assert.match(logoLoader, /SvgDecoder/);
  assert.match(logoLoader, /monogramFor/);
  assert.match(models, /fun displayStatusLabel/);
  assert.match(models, /fun shortName/);

  // Main activity: Home tab, hero updates, initial/returned focus
  assert.match(mainActivity, /private var currentLeague = "home"/);
  assert.match(mainActivity, /private fun updateHero/);
  assert.match(mainActivity, /private fun focusGameCard/);
  assert.match(mainActivity, /onGameFocused = \{ game ->/);
  assert.match(mainActivity, /updateTabVisuals\(\)/);

  // Settings: tvOS cards, switches, D-pad graph, IME behavior
  assert.match(settingsLayout, /@drawable\/input_selector/);
  assert.match(settingsLayout, /@drawable\/setting_row_bg/);
  assert.match(settingsLayout, /android:nextFocusDown="@id\/inputToken"/);
  assert.match(settingsLayout, /android:nextFocusDown="@id\/chkWillblockMusic"/);
  assert.match(settingsLayout, /android:nextFocusRight="@id\/btnCancel"/);
  assert.match(settingsActivity, /bindVerticalFocus\(inputUrl/);
  assert.match(settingsActivity, /inputUrl\.post \{/);
  assert.match(manifest, /android:name="\.SettingsActivity"[\s\S]*?android:windowSoftInputMode="stateAlwaysHidden"/);

  // Player chrome glass controls
  assert.match(playerLayout, /@drawable\/panel_bg/);
  assert.match(playerLayout, /android:id="@\+id\/btnExitPlayer"[\s\S]*?@drawable\/btn_primary_selector/);
  assert.match(playerLayout, /android:textColor="@color\/button_text"/);

  // Auto-refresh makes the manual refresh button redundant; keep it removed.
  assert.doesNotMatch(mainLayout, /android:id="@\+id\/btnRefresh"/);
  assert.doesNotMatch(mainActivity, /R\.id\.btnRefresh/);
  assert.match(mainActivity, /postDelayed\(refreshRunnable, 20_000L\)/);

  // Token-free public release updater with optional token + digest verification.
  const appUpdater = read('java/com/willstream/tv/AppUpdater.kt');
  const gradle = fs.readFileSync(path.join(__dirname, '../android-tv/app/build.gradle.kts'), 'utf8');
  assert.match(gradle, /UPDATE_REPOSITORY_OWNER[\s\S]*?willhutchcs/);
  assert.match(gradle, /UPDATE_REPOSITORY_NAME[\s\S]*?WillStream/);
  assert.match(appUpdater, /browser_download_url/);
  assert.match(appUpdater, /SHA-256/);
  assert.match(appUpdater, /if \(token\.isNotEmpty\(\)\)/);
  assert.doesNotMatch(settingsActivity, /updates_token_required/);
  assert.match(settingsLayout, /updates_token_optional_hint/);
  assert.match(strings, /Not required: updates come from the public willhutchcs\/WillStream feed/);

  // Spinner-picture setting flows from /api/tv/health into the loading overlay.
  const apiClient = read('java/com/willstream/tv/ApiClient.kt');
  assert.match(apiClient, /loadingSpinnerPicturesEnabled/);
  assert.match(models, /loadingSpinnerPicturesEnabled/);
  assert.match(mainActivity, /loadingIcon\.visibility = if \(showSpinnerPictures\)/);
  assert.match(mainActivity, /loadingSpinner\.visibility = View\.GONE/);

  // Standalone mode wiring: local scoreboards, resolver, WebView extractor, and ONNX Willblock.
  assert.match(settingsLayout, /android:id="@\+id\/chkStandaloneMode"/);
  assert.match(settingsLayout, /android:id="@\+id\/inputCustomSources"/);
  assert.match(mainActivity, /LocalScoreboardClient/);
  assert.match(mainActivity, /LocalStreamResolver/);
  const playerActivity = read('java/com/willstream/tv/PlayerActivity.kt');
  assert.match(playerActivity, /LocalWillblockDetector/);
  assert.match(playerActivity, /KEYCODE_MEDIA_FAST_FORWARD/);
  assert.match(playerActivity, /KEYCODE_MEDIA_REWIND/);
  assert.match(read('java/com/willstream/tv/StreamDiagnosticUi.kt'), /KEYCODE_MEDIA_FAST_FORWARD/);
  assert.ok(fs.existsSync(path.join(tvRoot, 'java/com/willstream/tv/WebViewStreamExtractor.kt')));
  assert.ok(fs.existsSync(path.join(tvRoot, 'assets/willblock/nba_vs_ad.int8.onnx')));
});
