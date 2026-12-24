# Set up UtaTori

Use Node 26, npm and Xcode. Run shell commands from the repository root.

## 1. Deploy the private API

Use a Cloudflare Workers Free account with a workers.dev subdomain. Check the Worker name in [wrangler.jsonc](../wrangler.jsonc) before deploying. Enable [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) and restrict the API key to that service.

```sh
npm ci
npx wrangler login
npx wrangler whoami
npx wrangler deploy --dry-run
npm run deploy
npx wrangler secret put PASSPHRASE
npx wrangler secret put YOUTUBE_API_KEY
```

Use a unique passphrase of at least 16 characters. Keep both secrets on the Worker. Sessions last up to 30 days. Changing the passphrase invalidates existing sessions.

The default `IOS_ONLY` setting keeps the web reader closed. The root page shows an iPhone notice. Privacy and dictionary credits remain public. Check that `/api/search` returns HTTP 401 without a session.

## 2. Configure the iPhone app

Create `ios/Local.xcconfig` with the hostname from Wrangler and your own bundle identifier. Keep the identifier stable for updates.

```xcconfig
UTATORI_WORKER_HOST = utatori.your-subdomain.workers.dev
UTATORI_BUNDLE_ID = com.example.utatori
```

Git ignores this file. Its settings can appear in the built app, so keep secrets out of it.

Open [UtaTori.xcodeproj](../ios/UtaTori.xcodeproj) in Xcode. Select the UtaTori scheme and an iPhone simulator. For a physical iPhone, select your signing team and connected device. Choose **Product → Test**, then **Product → Run**.

Unlock the app with your passphrase. Try a timed recording and check playback, line jumps and phrase study. If a recording is wrong, use **Change lyrics**. Untimed sheets still support study. A YouTube description is read-only.

## Development

Run the Worker, bundled language and WebKit tests with these commands.

```sh
npm test
node --test ios/EngineSources/LanguageRuntime.test.mjs
npx playwright install webkit
npm run test:browser
```

- `npm run local` starts the local web reader with a temporary passphrase and live catalogue data. Set `YOUTUBE_API_KEY` for video search. Workers AI is unavailable in this mode.
- After changing shared JavaScript language or matching tools, run `node scripts/build-ios-engine.mjs` and repeat the language tests.
- After changing the Xcode file list or settings in [project.yml](../ios/project.yml), run `(cd ios && xcodegen generate)`.
- Refresh [JMdict](dictionary.md) monthly. See [word analysis](morph.md) for IPADIC and Kuromoji credits and [Spotify research](spotify-sync.md) for playback limits.
