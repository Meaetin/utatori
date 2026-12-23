import SwiftUI
import WebKit

@MainActor @Observable
final class Playback {
    fileprivate(set) var position: Double = 0
    fileprivate(set) var duration: Double = 0
    fileprivate(set) var ready = false
    fileprivate(set) var playing = false
    fileprivate(set) var error: String?
    fileprivate(set) var currentVideoID: String?
    private(set) var linkedVideoID: String?
    @ObservationIgnored fileprivate weak var view: WKWebView?

    func openPlayerLink(_ url: URL, open: (URL) -> Void) {
        guard url.scheme == "https" else { return }
        if let id = Self.videoID(from: url.absoluteString), id != currentVideoID {
            linkedVideoID = id
        }
        open(url)
    }

    func seek(_ seconds: Double) {
        guard ready, seconds.isFinite, let view else { return }
        let target = max(0, duration > 0 ? min(seconds, duration) : seconds)
        view.callAsyncJavaScript("window.seekPlayer(target)", arguments: ["target": target],
                                 in: nil, in: .page, completionHandler: nil)
    }

    fileprivate func reset(error: String? = nil) {
        position = 0
        duration = 0
        playing = false
        ready = false
        self.error = error
        currentVideoID = nil
    }

    nonisolated static func videoID(from input: String) -> String? {
        func valid(_ id: String?) -> String? {
            guard let id, id.utf8.count == 11,
                  id.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil else { return nil }
            return id
        }

        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if let id = valid(text) { return id }
        guard !text.contains("\\"), !text.contains(where: { $0.isWhitespace }),
              let url = URLComponents(string: text.contains("://") ? text : "https://" + text),
              let scheme = url.scheme?.lowercased(), ["http","https"].contains(scheme),
              let host = url.host?.lowercased(),
              url.user == nil, url.password == nil, url.port == nil else { return nil }
        var path = url.percentEncodedPath
        if path.hasSuffix("/") { path.removeLast() }
        if host == "youtu.be" { return valid(String(path.dropFirst())) }
        guard ["youtube.com","www.youtube.com","m.youtube.com","music.youtube.com"].contains(host) else { return nil }
        if path == "/watch" {
            let ids = url.queryItems?.filter { $0.name == "v" } ?? []
            return ids.count == 1 ? valid(ids[0].value) : nil
        }
        for prefix in ["/embed/", "/shorts/", "/live/"] where path.hasPrefix(prefix) {
            return valid(String(path.dropFirst(prefix.count)))
        }
        return nil
    }
}

struct YouTubePlayer: View {
    let videoID: String
    let playback: Playback

    var body: some View {
        // Keep the same player when YouTube changes videos inline.
        PlayerFrame(videoID: videoID, playback: playback)
            .id(videoID)
            .id(ObjectIdentifier(playback))
            .frame(minWidth: 200, minHeight: 200)
    }
}

private struct PlayerFrame: UIViewRepresentable {
    let videoID: String
    let playback: Playback

    func makeCoordinator() -> Coordinator { Coordinator(playback: playback) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = false
        config.userContentController.add(context.coordinator, name: "playback")
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = false
        view.backgroundColor = .black
        view.scrollView.isScrollEnabled = false
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        playback.view = view
        // YouTube uses the installed app's HTTPS identity as the referrer for local embeds.
        guard Playback.videoID(from: videoID) == videoID,
              let bundleID = Bundle.main.bundleIdentifier?.lowercased(),
              let base = URL(string: "https://" + bundleID + "/"), base.host == bundleID else {
            Task { @MainActor in
                if playback.view === view { playback.reset(error: "Couldn’t start this video.") }
            }
            return view
        }
        view.loadHTMLString(Self.document(videoID: videoID), baseURL: base)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.navigationDelegate = nil
        view.uiDelegate = nil
        view.configuration.userContentController.removeScriptMessageHandler(forName: "playback")
        view.stopLoading()
        view.evaluateJavaScript("window.disposePlayer?.()")
        if coordinator.playback.view === view { coordinator.playback.view = nil }
    }

    @MainActor final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
        let playback: Playback

        init(playback: Playback) { self.playback = playback }

        func userContentController(_ userContentController: WKUserContentController,
                                   didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, let view = message.webView, playback.view === view,
                  let event = message.body as? [String: Any] else { return }
            if let code = event["error"] as? Int {
                let reason = switch code {
                case 2: "Check the video link and try again."
                case 100: "This video is private or unavailable."
                case 101, 150: "This video can only play on YouTube. Try another recording."
                case 153: "YouTube couldn’t verify UtaTori. Please retry."
                case -1: "YouTube didn’t load. Check your connection and retry."
                default: "YouTube couldn’t play this video. Try another recording."
                }
                playback.reset(error: reason)
                return
            }
            if event["loading"] as? Bool == true {
                playback.reset()
                return
            }
            guard let time = event["time"] as? Double, time.isFinite, time >= 0,
                  let duration = event["duration"] as? Double, duration.isFinite, duration >= 0,
                  let state = event["state"] as? Int, let url = event["url"] as? String else { return }
            if let id = Playback.videoID(from: url), id != playback.currentVideoID {
                playback.currentVideoID = id
            }
            if !playback.ready {
                playback.ready = true
                playback.error = nil
            }
            if playback.playing != (state == 1) { playback.playing = state == 1 }
            if playback.duration != duration { playback.duration = duration }
            if playback.position != time { playback.position = time }
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            if playback.view === webView { playback.reset(error: "YouTube closed unexpectedly. Please retry.") }
        }

        private func openLink(_ action: WKNavigationAction, in webView: WKWebView) {
            guard playback.view === webView, let url = action.request.url else { return }
            playback.openPlayerLink(url) { UIApplication.shared.open($0) }
        }

        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            // YouTube recommendation cards request a new window, including for script-initiated taps.
            openLink(action, in: webView)
            return nil
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            // New windows go through WKUIDelegate. Keep the player document in the main frame.
            guard action.targetFrame?.isMainFrame == true else { return .allow }
            if action.navigationType == .other,
               let url = action.request.url, url.absoluteString == "about:blank" ||
                url.absoluteString == "https://" + (Bundle.main.bundleIdentifier?.lowercased() ?? "") + "/" {
                return .allow
            }
            if action.navigationType == .linkActivated { openLink(action, in: webView) }
            return .cancel
        }
    }

    private static func document(videoID: String) -> String {
        #"""
        <!doctype html><html><head>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta name="referrer" content="strict-origin-when-cross-origin">
        <style>html,body,#yt{width:100%;height:100%;margin:0;overflow:hidden;background:#000}</style>
        </head><body><div id="yt"></div>
        <script>
        const send = data => window.webkit.messageHandlers.playback.postMessage(data)
        send({loading:true})
        let player, timer, last = '', ready = false, closed = false
        const timeout = setTimeout(() => fail(-1), 20000)

        function sample() {
          if (!ready || closed) return
          const event = {time:player.getCurrentTime() || 0, duration:player.getDuration() || 0,
                         state:player.getPlayerState(), url:player.getVideoUrl() || ''}
          const key = JSON.stringify(event)
          if (key !== last) { last = key; send(event) }
        }
        window.seekPlayer = seconds => {
          if (ready && !closed) player.seekTo(seconds, true)
        }
        window.disposePlayer = () => {
          if (closed) return
          closed = true
          clearInterval(timer)
          clearTimeout(timeout)
          player?.destroy()
        }
        function fail(error) {
          if (closed) return
          send({error})
          window.disposePlayer()
        }
        window.onYouTubeIframeAPIReady = () => {
          if (closed) return
          player = new YT.Player('yt', {
            width:'100%', height:'100%', videoId:'\#(videoID)',
            playerVars:{playsinline:1, autoplay:0, controls:1, origin:new URL(document.baseURI).origin},
            events:{
              onReady: () => {
                if (ready || closed) return
                clearTimeout(timeout)
                ready = true
                timer = setInterval(sample, 150)
                sample()
              },
              onStateChange: sample,
              onError: event => fail(event.data)
            }
          })
        }
        </script>
        <script src="https://www.youtube.com/iframe_api" onerror="fail(-1)"></script>
        </body></html>
        """#
    }
}
