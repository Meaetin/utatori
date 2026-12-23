import {romanTitles,sameReading} from './romanize.js'

// Punctuation and spacing often differ between a channel name and a release.
const key = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
const edition = /\b(?:live|remix|acoustic|cover|instrumental|karaoke|slowed|sped up|short ver|piano ver)\b|ライブ|歌ってみた|カバー|弾き語り|カラオケ/i
const label = String.raw`(?:official\s*(?:video|audio|visuali[sz]er)|(?:official\s*)?(?:music\s*video|mv|lyrics?\s*video|ミュージックビデオ|公式mv))`
const wrapped = String.raw`[(【\[]\s*${label}\s*[)】\]]`
const videoLabel = new RegExp(String.raw`^${wrapped}\s*|(?:\s+[-–—|/])?(?:\s*${wrapped}|\s+${label})$`, 'iu')

export function cleanTitle(value) {
  let title = value.normalize('NFKC').trim()
  // Match whole labels only, preserving subtitles and performance versions.
  for (;;) {
    const next = title.replace(videoLabel,'').trim()
    if (!next || next === title) return title
    title = next
  }
}

// Shorter names are search hints only. A subtitle or another language can
// indicate a different recording, so they never replace the canonical title.
export function alternateTitles(q,artists=[]) {
  const title = cleanTitle(q)
  if (!title || edition.test(title)) return []
  const names = new Set(artists.map(key).filter(Boolean))
  const parts = title.replace(/\s*\(([^()]+)\)$/u,' / $1')
    .split(/\s+[-–—]\s+|\s*[|/]\s*/u)
    .filter(part=>part && !names.has(key(part)))
  const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
  if (parts.length === 2 && japanese.test(parts[0]) !== japanese.test(parts[1])) {
    return parts.filter(part=>key(part))
  }
  if (parts.length !== 1) return []
  if (key(parts[0]) !== key(title)) return [parts[0]]
  // An artist alias may follow the title without punctuation, e.g. a
  // Japanese artist credit followed by the title and the romanized credit.
  const words = title.split(/\s+/)
  for (let i=1;i<words.length;i++) {
    const left = words.slice(0,i).join(' '), right = words.slice(i).join(' ')
    if (names.has(key(right)) && key(left)) return [left]
    if (names.has(key(left)) && key(right)) return [right]
  }
  return []
}

export function recordingHint(video) {
  const channel = video.channel.normalize('NFKC').replace(/\s*[-–—]\s*Topic$/i,'').replace(/\s*(?:official(?: (?:youtube )?channel)?|vevo)$/i,'').trim()
  const title = cleanTitle(video.title)
  const quoted = title.match(/^(.+?)[「『]([^」』]+)[」』]/)
  const parts = title.split(/\s+[-–—|/]\s+/)
  let artist = channel, q = title
  if (quoted) {
    artist = quoted[1].trim()
    q = quoted[2].trim()
  } else if (parts.length > 1 && key(parts[0]) === key(channel)) {
    artist = parts.shift()
    q = parts.join(' - ')
  } else if (parts.length > 1 && key(parts.at(-1)) === key(channel)) {
    artist = parts.pop()
    q = parts.join(' - ')
  } else if (parts.length > 1 && !/ - Topic$/i.test(video.channel)) {
    artist = parts.shift()
    q = parts.join(' - ')
  }
  // Channels sometimes repeat the same artist in both scripts.
  const dual = artist.match(/^([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー・]+)\s*(?:\(|\/|\s)\s*([a-z][a-z .'-]*)\)?$/iu)
  if (dual) artist = dual[1]
  return {q:cleanTitle(q).slice(0,200),artist:artist.slice(0,200)}
}

function ranked(video,results,aliases,alternates=[]) {
  const {artist,q} = recordingHint(video)
  const artists = [artist,...aliases].map(key).filter(Boolean)
  const title = key(q)
  return results.map(song=>{
    const name = key(song.artist)
    const artistMatch = artists.includes(name)
    const songTitle = key(song.title)
    const titleMatch = title && songTitle === title
    const delta = video.duration && song.duration ? Math.abs(song.duration-video.duration) : Infinity
    const eligible = artistMatch && titleMatch && delta <= 2 && !edition.test(song.album || '')
    const score = 16*Number(eligible) + (titleMatch ? 8 : alternates.includes(songTitle) ? 4 : 0) + 4*Number(artistMatch) +
      2*Number(delta === 0) + Number(song.synced)
    return {song,eligible,delta,score}
  }).sort((a,b)=>b.score-a.score || a.delta-b.delta)
}

export function chooseRecording(video,results,aliases=[]) {
  if (!video.duration || edition.test(video.title)) return null
  const strong = ranked(video,results,aliases).filter(item=>item.eligible)
  // Prefer an exact runtime over rounded copies. Don't guess between two near misses.
  if (strong[0]?.delta === 0) return strong[0].song
  if (new Set(strong.map(item=>item.song.duration)).size > 1) return null
  return strong[0]?.song ?? null
}

export async function findRecordings(video,request,signal) {
  const {q,artist} = recordingHint(video)
  const entries = new Map()
  const aliases = []
  const attempts = new Set()
  let problem
  async function lookup(path,args) {
    signal.throwIfAborted()
    if (problem?.status === 429) return
    const attempt = JSON.stringify([path,key(args.q),key(args.artist || '')])
    if (attempts.has(attempt)) return
    attempts.add(attempt)
    try {
      const {results} = await request(path,args)
      signal.throwIfAborted()
      for (const song of results) entries.set(song.id,song)
    } catch (error) {
      signal.throwIfAborted()
      problem = error
    }
  }
  const best = () => chooseRecording(video,[...entries.values()],aliases)
  const canMatch = video.duration >= 1 && video.duration <= 3600
  async function tryArtist(name) {
    await lookup('search',{q,artist:name})
    if (canMatch && !best()) await lookup('match',{q,artist:name,duration:video.duration})
  }
  if (artist) await tryArtist(artist)
  if (!best() && (!entries.size || !edition.test(video.title))) {
    await lookup('search',{q})
    if (!best() && artist && problem?.status !== 429) {
      const data = await request('aliases',{artist}).catch(()=>({aliases:[]}))
      signal.throwIfAborted()
      const other = data.aliases[0]
      if (other) {
        aliases.push(other)
        if (!best()) await tryArtist(other)
      }
    }
  }
  const names = [artist,...aliases]
  const alternatives = best() ? [] : alternateTitles(q,names)
  for (const title of alternatives) {
    await lookup('search',artist ? {q:title,artist} : {q:title})
    if (best()) break
  }
  if (!entries.size && problem) throw problem
  const options = ranked(video,[...entries.values()],aliases,alternatives.map(key)).map(item=>item.song)
  return {options,song:best(),aliases,throttled:problem?.status === 429}
}

// Release links are only used to look up track names. Never forward the description.
function releaseCode(description) {
  return description?.match(/(?:^|[\s(（【:：\p{Extended_Pictographic}\uFE0F])https:\/\/linkco\.re\/([a-zA-Z0-9]{8})(?=[?/#\s)）】]|$)/u)?.[1]
}

const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
const spelling = text => text.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ')

// These are suggestions for the picker. Even an exact reading can belong to another song.
export async function expandTitles({q,artists=[],video},request,signal,analyze) {
  const names = new Set(artists.map(key))
  const results = new Map()
  const tried = new Set()
  let releaseTitle = ''
  const artist = artists[0]
  const distance = song => video?.duration ? Math.abs(song.duration-video.duration) : 0
  const answer = () => ({
    results:[...results.values()].sort((a,b)=>distance(a)-distance(b) || Number(b.synced)-Number(a.synced)),
    releaseTitle,
  })
  if (!q || edition.test(q) || edition.test(video?.title ?? '')) return answer()

  async function search(title,by,expected=title) {
    const id = spelling(title)+'/'+key(by || '')
    if (!title || title.length>200 || tried.has(id) || tried.size>=4) return
    tried.add(id)
    signal?.throwIfAborted()
    const page = await request('search',by ? {q:title,artist:by} : {q:title})
    signal?.throwIfAborted()
    const matches = text=>key(text)===key(expected) || sameReading(text,expected)
    for (const song of page.results) {
      if (names.size && !names.has(key(song.artist))) continue
      if (edition.test(song.album ?? '') || edition.test(song.title)) continue
      if (!matches(song.title) && !alternateTitles(song.title).some(matches)) continue
      results.set(song.id,song)
    }
  }
  const release = releaseCode(video?.description)
  if (release && artist) {
    const data = await request('tunecore',{q,artist,release}).catch(()=>null)
    signal?.throwIfAborted()
    const other = data?.titles.find(t=>spelling(t.title)!==spelling(q) || key(t.artist)!==key(artist))
    if (other) {
      names.add(key(other.artist))
      releaseTitle = other.title+' · '+other.artist
      await search(other.title,other.artist)
      if (!results.size && key(other.title)!==key(q)) await search(other.title)
      if (results.size) return answer()
    }
  }

  const read = async title => {
    let tokens
    try { tokens = await analyze(title) }
    catch { tokens = [] }
    signal?.throwIfAborted()
    return romanTitles(tokens)
  }
  if (japanese.test(q)) {
    for (const title of await read(q)) {
      if ([...tried].some(entry=>entry.startsWith(spelling(title)+'/'))) continue
      await search(title)
      if (results.size) break
    }
  } else {
    // Word boundaries vary between catalogues. Verify the entire title after using a single keyword.
    const words = q.split(/\s+/)
    if (words.length>1) {
      const word = words.filter(w=>/^[a-z]{4,}$/i.test(w)).at(-1)
      if (word) {
        for (const by of artists.length ? artists : [null]) {
          await search(word,by,q)
          if (results.size) return answer()
        }
      }
    }
    if (artist && video?.duration && video.duration<=3600 && !releaseTitle) {
      const by = artists.find(name=>japanese.test(name)) || artist
      const data = await request('titles',{artist:by,duration:video.duration}).catch(()=>null)
      signal?.throwIfAborted()
      for (const title of data?.titles ?? []) {
        if (edition.test(title) || !(await read(title)).some(roman=>sameReading(roman,q))) continue
        await search(title,by)
        if (!results.size) await search(title)
        if (results.size) break
      }
    }
  }
  return answer()
}
