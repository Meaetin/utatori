export class YouTubeSearchError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const unavailable = (name) => new YouTubeSearchError(502, name + ' is unavailable. Try again shortly.')
const missingVideo = () => new YouTubeSearchError(404, 'This video is unavailable or private.')
const entities = { amp: '&', quot: '"', '#39': "'", apos: "'", lt: '<', gt: '>' }

function label(value) {
  if (typeof value !== 'string') return ''
  return value.trim().replace(/&(amp|quot|#39|apos|lt|gt);/g, (_, key) => entities[key])
}

function video(item) {
  const videoId = item?.id?.videoId
  const title = label(item?.snippet?.title)
  const channel = label(item?.snippet?.channelTitle)
  if (typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId) || !title || !channel) return null
  const image = item.snippet.thumbnails?.medium?.url
  const thumbnail = typeof image === 'string' && image.startsWith('https://i.ytimg.com/') ? image : ''
  return { videoId, title, channel, thumbnail }
}

const pageSize = 50
const validPageToken = token => typeof token === 'string' && /^[!-~]{1,1024}$/.test(token)

export async function searchVideos(query, key, pageToken) {
  const q = typeof query === 'string' && query.trim()
  if (!q || q.length > 200 || /[\x00-\x1f\x7f]/.test(q)) {
    throw new YouTubeSearchError(400, 'Enter a song or artist in 200 characters or fewer.')
  }
  if (pageToken !== undefined && !validPageToken(pageToken)) {
    throw new YouTubeSearchError(400, 'Invalid results page. Search again.')
  }
  const params = new URLSearchParams({
    part: 'snippet', q, type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', maxResults: String(pageSize),
    fields: 'nextPageToken,items(id/videoId,snippet(title,channelTitle,thumbnails/medium/url))',
  })
  if (pageToken) params.set('pageToken', pageToken)
  const { items, nextPageToken } = await list('search', params, key)
  const videos = items.slice(0, pageSize).map(video).filter(Boolean)
  return validPageToken(nextPageToken) && nextPageToken !== pageToken ? { videos, nextPageToken } : { videos }
}

function durationSeconds(value) {
  if (typeof value !== 'string') return null
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value)
  if (!match || value === 'P' || value.endsWith('T')) return null
  const [, days, hours, minutes, seconds] = match.map(unit => Number(unit ?? 0))
  const total = days * 86400 + hours * 3600 + minutes * 60 + seconds
  return Number.isSafeInteger(total) ? total : null
}

export async function getVideo(videoId, key) {
  if (typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId)) {
    throw new YouTubeSearchError(400, 'Choose a valid YouTube video.')
  }
  const params = new URLSearchParams({
    part: 'snippet,contentDetails', id: videoId,
    fields: 'items(id,snippet(title,channelTitle,description),contentDetails/duration)',
  })
  const { items: [item] } = await list('videos', params, key)
  if (!item) throw missingVideo()
  const title = label(item.snippet?.title)
  const channel = label(item.snippet?.channelTitle)
  const duration = durationSeconds(item.contentDetails?.duration)
  if (item.id !== videoId || !title || !channel || duration === null) throw unavailable('YouTube video information')
  const description = typeof item.snippet.description === 'string' ? item.snippet.description : ''
  return { videoId, title, channel, duration, description }
}

async function list(resource, params, key) {
  const name = resource === 'search' ? 'YouTube search' : 'YouTube video lookup'
  if (typeof key !== 'string' || !key.trim()) {
    throw new YouTubeSearchError(503, name + ' is not configured.')
  }
  let response, data
  try {
    response = await fetch('https://youtube.googleapis.com/youtube/v3/' + resource + '?' + params, {
      headers: { 'X-Goog-Api-Key': key.trim() },
      signal: AbortSignal.timeout(8000),
      redirect: 'manual',
    })
    data = await response.json().catch(() => null)
  } catch {
    throw unavailable(name)
  }

  if (!response.ok) {
    const reasons = data?.error?.errors
    const exhausted = Array.isArray(reasons) && reasons.some(e =>
      ['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded'].includes(e?.reason))
    if (response.status === 429 || exhausted || data?.error?.status === 'RESOURCE_EXHAUSTED') {
      throw new YouTubeSearchError(429, name + ' limit reached. Try again later.')
    }
    if (Array.isArray(reasons) && reasons.some(e => e?.reason === 'invalidPageToken')) {
      throw new YouTubeSearchError(400, 'These results have expired. Search again.')
    }
    if ([400, 401, 403].includes(response.status)) {
      throw new YouTubeSearchError(503, name + ' access is unavailable. Check the API key and project settings.')
    }
    if (resource === 'videos' && response.status === 404) throw missingVideo()
    throw unavailable(name)
  }
  if (!Array.isArray(data?.items)) throw unavailable(name)
  return data
}
