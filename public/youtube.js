const videoIdPattern = /^[\w-]{11}$/
const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'])

export function parseVideoId(input) {
  if (typeof input !== 'string') return null
  const text = input.trim()
  if (videoIdPattern.test(text)) return text
  if (!/^(?:https?:\/\/)?[a-z0-9.-]+\//i.test(text) || /[\\\s\x00-\x1f]/.test(text)) return null
  let url
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text)
  } catch { return null }
  if (url.username || url.password || url.port) return null
  if (url.hostname === 'youtu.be') return url.pathname.match(/^\/([\w-]{11})\/?$/)?.[1] ?? null
  if (!youtubeHosts.has(url.hostname)) return null
  if (/^\/watch\/?$/.test(url.pathname)) {
    const ids = url.searchParams.getAll('v')
    return ids.length === 1 && videoIdPattern.test(ids[0]) ? ids[0] : null
  }
  return url.pathname.match(/^\/(?:shorts|embed)\/([\w-]{11})\/?$/)?.[1] ?? null
}

let loading
function loadAPI() {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (loading) return loading
  loading = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    const previous = window.onYouTubeIframeAPIReady
    const timer = setTimeout(fail, 15000)
    function cleanup() {
      clearTimeout(timer)
      script.onerror = null
      if (window.onYouTubeIframeAPIReady === ready) window.onYouTubeIframeAPIReady = previous
    }
    function fail() {
      cleanup()
      script.remove()
      reject(new Error('YouTube could not load. Check your connection or content blocker and retry.'))
    }
    function ready() {
      if (!window.YT?.Player) return fail()
      cleanup()
      resolve(window.YT)
      previous?.()
    }
    window.onYouTubeIframeAPIReady = ready
    script.onerror = fail
    script.async = true
    script.src = 'https://www.youtube.com/iframe_api'
    document.head.append(script)
  }).finally(() => { loading = null })
  return loading
}

const states = new Map([
  [-1, 'unstarted'], [0, 'ended'], [1, 'playing'], [2, 'paused'], [3, 'buffering'], [5, 'cued'],
])

function playbackError(code) {
  switch (code) {
    case 2: return 'Invalid YouTube video. Check the link and try again.'
    case 5: return 'This browser could not play the video. Try another video or browser.'
    case 100: return 'This video is private or unavailable. Try another video.'
    case 101:
    case 150: return 'The owner disabled embedded playback. Choose another video.'
    case 153: return 'YouTube could not verify this site. Open UtaTori directly and retry.'
    default: return 'YouTube could not play this video. Retry or choose another video.'
  }
}

export async function createPlayer(element, videoId, { onReady, onState, onError } = {}) {
  if (typeof videoId !== 'string' || !videoIdPattern.test(videoId)) {
    onError?.(playbackError(2))
    return null
  }
  // YouTube replaces its target with an iframe. Keep the caller's container intact.
  const mount = document.createElement('div')
  element.replaceChildren(mount)
  let api
  try {
    api = await loadAPI()
  } catch (error) {
    if (element.contains(mount)) {
      mount.remove()
      onError?.(error.message)
    }
    return null
  }
  if (!element.contains(mount)) return null

  let player
  let ready = false
  let destroyed = false
  const timer = setTimeout(() => fail('YouTube took too long to respond. Retry or choose another video.'), 15000)
  function fail(message) {
    if (destroyed) return
    handle.destroy()
    onError?.(message)
  }
  const handle = {
    destroy() {
      if (destroyed) return
      destroyed = true
      ready = false
      clearTimeout(timer)
      player?.destroy()
      mount.remove()
    },
    state: () => ready ? states.get(player.getPlayerState()) ?? 'unstarted' : 'unstarted',
    currentTime: () => ready ? player.getCurrentTime() || 0 : 0,
    duration: () => ready ? player.getDuration() || 0 : 0,
    videoId() {
      // An in-player suggestion can change the video without replacing the iframe.
      if (!ready) return null
      try { return parseVideoId(player.getVideoUrl?.()) }
      catch { return null }
    },
    title() {
      const title = ready ? player.getIframe().title?.trim() : ''
      return title && title !== 'YouTube video player' ? title : ''
    },
    seek(seconds) {
      // The user activates this from a line's play button. A paused player stays paused.
      if (!ready || !Number.isFinite(seconds)) return false
      const duration = handle.duration()
      player.seekTo(Math.max(0, Math.min(seconds, duration || Infinity)), true)
      return true
    },
  }
  try {
    player = new api.Player(mount, {
      videoId,
      width: '100%',
      height: '100%',
      playerVars: { controls: 1, playsinline: 1, autoplay: 0, origin: window.location.origin },
      events: {
        onReady(event) {
          if (destroyed || ready) return
          clearTimeout(timer)
          player = event.target
          ready = true
          onReady?.(handle)
        },
        onStateChange(event) {
          if (!destroyed && states.has(event.data)) onState?.(states.get(event.data))
        },
        onError: event => fail(playbackError(event.data)),
      },
    })
    return handle
  } catch {
    fail('The YouTube player could not start. Please retry.')
    return null
  }
}
