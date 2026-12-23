# Following Spotify playback on an iPhone

Checked 23 December 2026 for UtaTori in Safari, with Spotify playing through headphones on the same phone.

**Recommendation** — Keep Spotify playback separate and retain manual lyric alignment. I found no route under Spotify’s published developer rules to automatically follow Spotify playback with third-party lyrics, even for a private, read-only app.

## What the technology supports

With the listener’s authorization, a website can read the active Spotify device’s [playback state](https://developer.spotify.com/personal/documentation/web-api/reference/get-information-about-the-users-current-playback). The [current track response](https://developer.spotify.com/personal/documentation/web-api/reference/get-the-users-currently-playing-track) includes the track, play/pause state and elapsed milliseconds when available. These values can reveal a pause, resume, seek or skip without listening through the microphone. Headphones are fine. No Mac or Shortcut is needed.

Spotify’s [playback guide](https://developer.spotify.com/personal/documentation/web-api/tutorials/control-playback) says the Web API requires polling. Changes can lag, and rate limits apply. Sending commands to pause, resume, skip or [seek to a timestamp](https://developer.spotify.com/personal/documentation/web-api/reference/seek-to-position-in-currently-playing-track) requires additional authorization and a Premium listener.

Safari’s [Media Session API](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/mediaSession) covers the web page’s own media. [iOS Safari lacks screen audio capture](https://caniuse.com/mdn-api_mediadevices_getdisplaymedia_audio_capture_support). A separate website cannot use those features to monitor the Spotify app.

## What Spotify permits

Spotify’s [Personal](https://developer.spotify.com/personal/documentation/policy) and [Business](https://developer.spotify.com/business/documentation/policy) policies, sections III.5–6, prohibit integrating another service’s lyrics and synchronizing recordings with visuals. The [transition announcement](https://developer.spotify.com/personal/blog/2026-12-08-updates-to-spotify-for-developers) sets 7 January 2027 as the compliance deadline for existing developers. The [Spotify developer forum response](https://community.spotify.com/forum/en/discussion/comment/7567342) addresses the same proposal involving LRCLIB, translations and vocabulary study. It says read-only synchronization is disallowed.

Reconsider only with explicit written permission from Spotify covering this use and appropriate rights for the lyrics and translations. [Partner access](https://developer.spotify.com/partner) is by invitation. Spotify publishes no automatic exception for partners.

## Practical choices

- **Keep Spotify.** Use Sync and tap the line being sung after pausing or seeking. Select the next song manually after a skip.
- **Prioritize automatic timing.** Play authorized audio directly in UtaTori with matching timed lyrics. The browser’s [playback clock](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/currentTime) then follows pauses, resumes and seeks. A track change in that player can load the next song’s lyrics. This would require adding an audio player.
