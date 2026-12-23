<img src="assets/brand/songbird-180.png" width="88" height="88" alt="">

# UtaTori

Learn Japanese with synchronized lyrics, furigana, English translations and word-by-word explanations. UtaTori runs on iPhone with iOS 17 or later. The SwiftUI client connects to a private, passphrase-protected Cloudflare Worker.

For your own installation, [deploy the Worker](#private-deployment) and [configure the iPhone app](#iphone-development). The repository includes the dictionaries and player integration. Each installation needs its own Worker address, passphrase and YouTube API key.

## Listening and study

Unlock UtaTori with your passphrase. Search YouTube from the home screen or paste a video link. Search returns up to 50 embeddable videos per page. Select **Load more** to request the next page when available.

Choose a video and press play. UtaTori removes video labels such as “OFFICIAL VIDEO” before searching LRCLIB. If the first search misses, it checks the recording length, the title alone, bilingual title variants and [artist aliases](https://musicbrainz.org/doc/Artist/Alias).

When those checks leave you in the lyric picker, UtaTori looks for other spellings. It can use the on-device dictionary to romanize a Japanese title or compare a romanized title with Japanese recordings of similar length by the same artist from MusicBrainz. If the uploader includes a LinkCore release link, UtaTori checks TuneCore Japan’s public Japanese and English release metadata. It pairs titles by track number after matching the original title and artist. All study sheets still come from LRCLIB. Confirm the right recording in the picker. For an untimed sheet, tap **Find timed lyrics** to try these checks.

If there is no matching sheet, **YouTube description** displays the uploader’s original text when available. It is read-only, with no translation, study or timing. Reopening a video without a sheet fetches the description and checks for a matching sheet again. **Search outside UtaTori** contains optional Google links to PetitLyrics and AWA.

The app prefers the exact runtime. It accepts a difference of up to two seconds when the title and artist match and the duration is unambiguous. For uncertain matches, covers or live performances, choose a recording or search again in the lyric picker. **Change lyrics** lets you correct a match without restarting playback. The heart saves a pairing. Changing the sheet for a favourite updates that pairing.

When a different video loads, the app clears the previous lyric sheet and any open lesson. It also checks for video changes inside the YouTube player. Timed lyrics follow the player's position, including pauses and seeks. Tap the timestamp to the left of any timed line to jump to that line in the video. In lyrics-only mode this moves the lyric clock. For untimed video lyrics, use **Find timed lyrics** to check for a version with timestamps. If an intro differs, choose **Sync** and tap a line when it starts. A single adjustment can correct an intro but cannot compensate for rearranged verses or a different tempo.

Tap a recommended video in the YouTube player to switch songs. If YouTube opens its app or the system browser, return to UtaTori to see the selected video and its matching lyrics. Press play in UtaTori to follow along. The lyric clock follows only the embedded player.

**Recently opened** keeps the five latest video or lyrics-only visits on this device. A video entry reopens its video, matching lyrics and sync offset. Lyrics-only visits open with the manual timer. In the reader menu, use **Link YouTube video** to connect a video.

Tap the heart to keep a video, its LRCLIB recording reference and the timing adjustment in **Favourites** on this iPhone. Reopening it needs a network connection. If playback is restricted for a recording, use **Choose video** or **Disconnect video** in the reader menu.

Choose **Lyrics only** on the home screen for manual timing with a separate player such as Spotify. Choose **Sync** and tap a line as the singer starts it. The play button starts the lyric clock from its current position. Adjust the scrubber or use the one-second controls in **Sync** if the clocks drift. Repeat after a pause, seek, or track change in the music app.

Tap a Japanese word in the lyrics to study it in context. Verb endings stay attached, so tapping た in 酔った selects 酔った. Particles such as は and に are separate. Switch words at the top of **Phrase study** or choose **Whole sentence** for a breakdown of every word. Tapping the English line opens that breakdown directly. Close the panel to return to the current line. The **Live** button resumes following after you scroll. **Furigana** toggles kanji readings. Plain lyrics support reading and study without a clock.

## Pronunciation

Tap a kanji to see the selected word's reading. Expand **Readings & meanings** for alternatives when available. The app bundles the [IPADIC word analyzer](docs/morph.md) and runs it locally in a separate WebKit context. The visible player uses the YouTube IFrame API. Dictionary forms, English glosses and related words come from [JMdict](docs/dictionary.md), © James William Breen and the Electronic Dictionary Research and Development Group, adapted under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Refresh the JMdict files monthly using the instructions in the dictionary notes.

The analyzer segments the original line. For ambiguous words, a reading from the contextual AI translation can select an attested alternative. The app cannot hear how the singer performs the line. Use **Correct reading** to enter the full word in hiragana or katakana, including kana already written in it. This affects only the selected occurrence, on this device, and leaves the translation unchanged. Use **Edit correction → Restore automatic reading** to undo. If the lyric text or timestamps change, those occurrences may need new corrections.

Corrections are stored separately from recently opened songs. They include the source line and survive clearing history. Use **Clear reading corrections** on the search screen to erase them. Clear both on a shared device. Corrections are applied on this iPhone and are not sent to the model.

See [Spotify playback research](docs/spotify-sync.md) for why external music apps require manual alignment.

## Data and limits

- Video results and recording details come from YouTube. Lyric search and text come from [LRCLIB](https://lrclib.net/docs). Matching recordings, timestamps, and accurate readings aren't guaranteed.
- Cloudflare Workers AI processes batches of up to eight lines and their surrounding context. Words are grouped on the device. Selecting a word or sentence requests an explanation with the original line, its word groups and the displayed English translation when available. Model output can be wrong, especially for song-specific pronunciations. Unmatched readings are omitted. Lyrics remain readable if inference fails or the free daily allowance runs out.
- The app stores the last five visits, favourite pairings, timing adjustments and reading corrections on the iPhone. It fetches lyrics and timestamps again on opening. Cached translations and lessons are reused when the source text matches. **Clear history** removes recent visits, translations and notes. Favourites and corrections survive clearing history. **Lock** signs out without clearing local data. Safari storage is separate and is never imported.
- Search, study and video requests require an authenticated session. The [privacy notice](public/privacy.html) and dictionary credits are public. There is no Spotify connection, microphone, screenshot upload or cloud account database.

## iPhone development

Create `ios/Local.xcconfig` to override the [build defaults](ios/UtaTori.xcconfig). Replace the example hostname with the one printed by Wrangler, omitting the scheme and trailing slash. Use your own bundle identifier and keep it stable for updates.

```xcconfig
UTATORI_WORKER_HOST = utatori.your-subdomain.workers.dev
UTATORI_BUNDLE_ID = com.example.utatori
```

Open [UtaTori.xcodeproj](ios/UtaTori.xcodeproj) in Xcode, select the UtaTori scheme and an iPhone simulator, then use Product → Test and Product → Run. For a physical phone, select your signing team and the connected iPhone. Git ignores the local configuration file. Its settings can appear in the built app, so keep all secrets on the Worker.

The Xcode project and language bundle are included. After changing the source file list or project settings, run `(cd ios && xcodegen generate)` using [project.yml](ios/project.yml). After updating the shared JavaScript language or matching tools, rebuild and test the bundle from the repository root.

```sh
npm ci
node scripts/build-ios-engine.mjs
node --test ios/EngineSources/LanguageRuntime.test.mjs
```

## Worker and browser regression tests

Use Node 26 and npm. Run the following from the project root.

```sh
npm ci
npm test
npx playwright install webkit
npm run test:browser
npm run local
```

The loopback server prints a temporary passphrase if PASSPHRASE is unset. It uses live catalog data. AI calls report that the binding is unavailable. Set YOUTUBE_API_KEY in the process environment for local YouTube search. The WebKit tests simulate the catalog, lessons, video search and player while exercising the application and session code.

For a Cloudflare-backed development session, authenticate Wrangler on a Workers Free account, set PASSPHRASE in a local ignored .dev.vars file, and run `npm run dev -- --local-protocol https`. Development AI calls can consume the account allowance. Use a separate, unique passphrase for deployment.

## Private deployment

Use a Workers Free account with a workers.dev subdomain. Check that the name in the Wrangler config is unused or belongs to this app. The Worker fails closed without PASSPHRASE. Use at least 16 characters for a standalone passphrase. Configuring a separate random SESSION_KEY of at least 32 characters allows passwords of 8 or more characters. Store a long random passphrase in a password manager. To revoke existing sessions, rotate the signing key or, if no key is configured, change the passphrase. Sessions expire in 30 days.

```sh
npm ci
npx wrangler deploy --dry-run
npx wrangler login
npx wrangler whoami
npm run deploy
npx wrangler secret put PASSPHRASE
npx wrangler secret put YOUTUBE_API_KEY
```

Enable [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) for the search key and restrict the key to this API. Keep it server-side. Referrer-based website restrictions do not work for Worker requests. Submitting a YouTube query or selecting **Load more** uses [search.list](https://developers.google.com/youtube/v3/docs/search/list). Opening a new video or rechecking a favourite saved before automatic matching uses a [video details lookup](https://developers.google.com/youtube/v3/docs/videos/list). Reopening a matched favourite skips both requests.

With `IOS_ONLY` set to the string `true`, the Worker serves an iPhone notice at the root and denies the browser reader assets. The API, privacy page and dictionary credits stay available. This does not delete browser storage. To restore the web reader, set the flag to the string `false` and redeploy.

After deployment, check the root, the privacy page and both credits pages. Confirm that protected APIs refuse unauthenticated access. Unlock the iPhone app and search for tuki. Marlboro. Check the 3:53 version, furigana, English translations and a phrase explanation.
