import {tuneCoreTitles} from './tunecore.js'

const lyricsApi = 'https://lrclib.net/api'
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u
const error = (status, message) => Response.json({ error: message }, { status })

function track(row) {
  return {
    id: row.id,
    title: row.trackName,
    artist: row.artistName,
    album: row.albumName || '',
    duration: Math.round(row.duration),
    synced: Boolean(row.hasSyncedLyrics),
  }
}

function readLyrics(row) {
  const lrc = row.syncedLyrics || ''
  const offset = Number(lrc.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0)
  const lines = []
  for (const raw of lrc.split('\n')) {
    const stamps = [...raw.matchAll(/\[(\d+):([0-5]\d(?:\.\d+)?)\]/g)]
    const last = stamps.at(-1)
    if (!last) continue
    const text = raw.slice(last.index + last[0].length)
      .replace(/<\d+:[\d.]+>/g, '').trim()
    if (!text) continue
    for (const [, minutes, seconds] of stamps) {
      const ms = Number(minutes) * 60000 + Math.round(Number(seconds) * 1000) - offset
      lines.push({ time: Math.max(0, ms) / 1000, text })
    }
  }
  if (lines.length) return lines.sort((a, b) => a.time - b.time)
  return (row.plainLyrics || '').split('\n').map(s => s.trim()).filter(Boolean)
    .map(text => ({ time: null, text }))
}

async function search(params, get) {
  const q = params.get('q')?.trim()
  const artist = params.get('artist')?.trim()
  const duration = Number(params.get('duration'))
  if (!q || q.length > 200 || artist?.length > 200) return error(400, 'Enter a song title or artist.')
  // The English title alone hits LRCLIB's 20-result limit before its Japanese namesake.
  const query = artist ? { track_name: q, artist_name: artist } :
    { q: normalize(q) === 'marlboro' ? 'マルボロ' : q }
  const response = await get(lyricsApi + '/v2/search?' + new URLSearchParams(query))
  if (!response.ok) return upstreamError(response)
  const rows = await response.json()
  const tracks = rows.filter(row => !row.instrumental && (row.hasSyncedLyrics || row.hasPlainLyrics))
    .filter(row => !(duration > 0) || Math.abs(duration - row.duration) <= 2)
    .map(track)

  function score(t) {
    const featured = normalize(t.artist) === 'tuki' && t.duration === 233 && t.album === '15' &&
      t.title === 'マルボロ - Marlboro'
    return 8 * Number(featured) + 4 * Number(t.synced) + 2 * Number(japanese.test(t.title)) +
      Number(normalize(t.title) === normalize(q))
  }
  tracks.sort((a, b) => score(b) - score(a))
  // Keep separate live editions while collapsing duplicate uploads of one recording.
  const results = []
  const releases = new Set()
  const recordings = new Set()
  for (const t of tracks) {
    const name = [t.artist, t.title].map(normalize).join('/')
    const release = name + '/' + normalize(t.album)
    const recording = name + '/' + t.duration
    if ((!artist && releases.has(release)) || recordings.has(recording)) continue
    releases.add(release)
    recordings.add(recording)
    results.push(t)
  }
  return Response.json({ results })
}

async function match(params, get) {
  const title = params.get('q')?.trim()
  const artist = params.get('artist')?.trim()
  const seconds = params.get('duration')?.trim()
  const duration = Number(seconds)
  if (!title || !artist || title.length > 200 || artist.length > 200 ||
      /[\x00-\x1f\x7f]/.test(title + artist) || !/^\d+(?:\.\d+)?$/.test(seconds) ||
      duration < 1 || duration > 3600) {
    return error(400, 'Enter a title, artist and duration between 1 and 3600 seconds.')
  }
  const query = new URLSearchParams({ track_name: title, artist_name: artist, duration: String(duration) })
  const response = await get(lyricsApi + '/get?' + query, 'manual')
  const empty = () => Response.json({ results: [] })
  if (response.status === 404) return empty()
  if (!response.ok) return upstreamError(response)
  const row = await response.json().catch(() => null)
  if (!Number.isSafeInteger(row?.id) || row.id <= 0 || row.id >= 1e15 || row.instrumental ||
      typeof row.trackName !== 'string' || !row.trackName.trim() ||
      typeof row.artistName !== 'string' || !row.artistName.trim() ||
      (row.albumName != null && typeof row.albumName !== 'string') ||
      !Number.isFinite(row.duration) || row.duration <= 0 || Math.abs(row.duration - duration) > 2 ||
      (row.syncedLyrics != null && typeof row.syncedLyrics !== 'string') ||
      (row.plainLyrics != null && typeof row.plainLyrics !== 'string')) return empty()
  const lines = readLyrics(row)
  if (!lines.length) return empty()
  return Response.json({ results: [{ ...track(row), synced: lines[0].time !== null }] })
}

function upstreamError(response) {
  if (response.status === 404) return error(404, 'Lyrics unavailable for this recording.')
  if (response.status === 429 || response.status === 503) {
    return Response.json({ error: 'Lyrics service is busy. Try again shortly.' }, {
      status: response.status,
      headers: { 'Retry-After': response.headers.get('Retry-After') || '5' },
    })
  }
  return error(502, 'Could not reach the lyrics service.')
}

async function song(params, get) {
  const id = params.get('id')
  if (!/^[1-9]\d{0,14}$/.test(id)) return error(400, 'Choose a valid song.')
  const response = await get(lyricsApi + '/get/' + id)
  if (!response.ok) return upstreamError(response)
  const row = await response.json()
  const lines = readLyrics(row)
  if (!lines.length || row.instrumental) return error(404, 'Lyrics unavailable for this recording.')
  return Response.json({ ...track(row), synced: lines[0].time !== null, lines }, {
    headers: { 'Cache-Control': 'no-store' },
  })
}

let nextLookup = 0
const quote = text => '"' + text.replace(/["\\]/g, '\\$&') + '"'
// Verified primary artist names, also available when MusicBrainz is throttled.
const artistPairs = [['ヨルシカ','Yorushika'],['米津玄師','Kenshi Yonezu']]

export function alternateNames(artists,artist) {
  const matches = []
  for (const row of artists) {
    if (row.country !== 'JP') continue
    const names = (row.aliases || []).filter(a=>a.primary && a.type === 'Artist name' &&
      ['ja','en'].includes(a.locale) && a.name?.length <= 200).map(a=>a.name)
    if (row.name) names.unshift(row.name)
    if (names.some(name=>normalize(name) === normalize(artist))) matches.push(names)
  }
  if (matches.length !== 1) return []
  const other = matches[0].find(name=>name.length <= 200 && japanese.test(name) !== japanese.test(artist))
  return other ? [other] : []
}

async function aliases(params,get) {
  const artist = params.get('artist')?.trim()
  if (!artist || artist.length > 200 || !normalize(artist)) return error(400,'Enter the artist name.')
  const pair = artistPairs.find(names=>names.some(name=>normalize(name) === normalize(artist)))
  if (pair) return Response.json({aliases:pair.filter(name=>normalize(name) !== normalize(artist))})
  // Cover and alias lookups share MusicBrainz's one-request-per-second allowance.
  if (Date.now() < nextLookup) return Response.json({aliases:[]})
  nextLookup = Date.now()+1000
  const query = quote(artist)+' AND country:JP'
  const url = 'https://musicbrainz.org/ws/2/artist/?'+new URLSearchParams({query,fmt:'json',limit:10})
  const response = await get(url,'manual',3000)
  if (!response.ok) return Response.json({aliases:[]})
  const data = await response.json()
  return Response.json({aliases:alternateNames(data.artists,artist)})
}

// Duration narrows the search. The client still has to verify the title's reading.
async function recordingTitles(params,get) {
  const artist = params.get('artist')?.trim()
  const duration = Number(params.get('duration'))
  if (!artist || artist.length > 200 || !normalize(artist) || !Number.isInteger(duration) ||
      duration < 1 || duration > 3600) return error(400,'Enter an artist and video duration.')
  const empty = () => Response.json({titles:[]})
  if (Date.now() < nextLookup) return empty()
  nextLookup = Date.now()+1000
  const ms = duration * 1000
  const query = 'artist:'+quote(artist)+' AND dur:['+(ms-2500)+' TO '+(ms+2500)+']'
  const url = 'https://musicbrainz.org/ws/2/recording/?'+new URLSearchParams({query,fmt:'json',limit:40})
  const response = await get(url,'manual',3500)
  if (!response.ok) return empty()
  const {recordings} = await response.json()
  const names = new Set()
  for (const row of recordings) {
    if (!row.length || Math.abs(row.length-ms)>2500 || !row.title || row.title.length>200 ||
        !japanese.test(row.title) || !row['artist-credit']?.some(c=>normalize(c.name)===normalize(artist))) continue
    names.add(row.title)
  }
  return Response.json({titles:[...names].slice(0,16)})
}

async function releaseId(artist, album, get) {
  // MusicBrainz lists several identically titled physical and digital editions of 15.
  if (normalize(artist) === 'tuki' && album === '15') return 'ea4f6a4d-9d39-4049-8e3f-2bc8274eb30e'
  if (Date.now() < nextLookup) return null
  nextLookup = Date.now() + 1000
  const query = 'release:' + quote(album) + ' AND artist:' + quote(artist)
  const response = await get('https://musicbrainz.org/ws/2/release?' +
    new URLSearchParams({ query, fmt: 'json', limit: 8 }))
  if (!response.ok) return null
  const { releases } = await response.json()
  const matches = releases.filter(r => r.status === 'Official' &&
    normalize(r.title) === normalize(album) &&
    r['artist-credit']?.some(c => normalize(c.name) === normalize(artist)))
  return (matches.find(r => r.media?.some(m => m.format === 'Digital Media')) || matches[0])?.id
}

async function cover(params, get) {
  const artist = params.get('artist')?.trim()
  const album = params.get('album')?.trim() || params.get('title')?.trim()
  if (!artist || !album || artist.length > 200 || album.length > 200) {
    return error(400, 'Enter an artist and album or title.')
  }
  const id = await releaseId(artist, album, get)
  if (id && /^[\da-f-]{36}$/i.test(id)) {
    const url = 'https://coverartarchive.org/release/' + id + '/front-250'
    const image = await get(url).catch(reason => {
      if (reason.name === 'TimeoutError') throw reason
      return get(url)
    })
    const type = image.headers.get('Content-Type')?.split(';')[0]
    if (image.ok && ['image/jpeg', 'image/png', 'image/webp'].includes(type)) {
      return new Response(image.body, {
        headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400' },
      })
    }
  }
  return error(404, 'No cover available.')
}

export async function catalog(request) {
  if (request.method !== 'GET') return error(405, 'Use GET.')
  const { origin, pathname, searchParams } = new URL(request.url)
  const get = (url, redirect = 'follow', timeout = 8000) => fetch(url, {
    headers: { 'User-Agent': 'UtaTori/0.1 (' + origin + ')' },
    signal: AbortSignal.timeout(timeout),
    redirect,
  })
  try {
    if (pathname === '/api/search') return await search(searchParams, get)
    if (pathname === '/api/match') return await match(searchParams, get)
    if (pathname === '/api/aliases') return await aliases(searchParams,get)
    if (pathname === '/api/titles') return await recordingTitles(searchParams,get)
    if (pathname === '/api/tunecore') return await tuneCoreTitles(searchParams,get)
    if (pathname === '/api/song') return await song(searchParams, get)
    if (pathname === '/api/cover') return await cover(searchParams, get)
    return error(404, 'Unknown catalog endpoint.')
  } catch {
    return error(502, 'Catalog temporarily unavailable. Please try again.')
  }
}
