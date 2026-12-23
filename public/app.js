import {alternateTitles,cleanTitle,expandTitles,findRecordings,recordingHint} from './recording.js'
import {createPlayer, parseVideoId} from './youtube.js'
import {readFavourites, removeFavourite, restoreHistory, saveFavourite} from './favourites.js'
import {activeLine} from './timing.js'
import {hiragana} from './kana.js'
import {refrainContext,studyGroups} from './groups.js'
import {tokenize} from './morph.js'
import {correctionKey, dictionaryFile, lookup, readingVersion, resolveReadings, studyReadings, wordAt} from './readings.js'
const $ = selector => document.querySelector(selector)
const art = {
  heart:'<path d="M12 21 3.8 13C-2 6.6 6.6-.8 12 5.4 17.4-.8 26 6.6 20.2 13Z"/>',
  search:'<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
  back:'<path d="m14 5-7 7 7 7"/>',
  next:'<path d="m9 5 7 7-7 7"/>',
  close:'<path d="M5 5l14 14M19 5 5 19"/>',
  history:'<path d="M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l4 2"/>',
  sync:'<path d="M3 10a9 9 0 0 1 15-5l3 3m0-6v6h-6M21 14a9 9 0 0 1-15 5l-3-3m0 6v-6h6"/>',
  lock:'<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3"/>',
  play:'<path d="M7 4v16l13-8z" fill="currentColor"/>',
  pause:'<path d="M8 5v14M16 5v14" stroke-width="4"/>',
  wave:'<path d="M3 11v3M8 6v12M13 3v18M18 7v10M22 10v4"/>',
  disc:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M6 12a6 6 0 0 1 6-6"/>',
}
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24">'+art[name]+'</svg>'
const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const time = n => Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0')
const params = data => new URLSearchParams(data).toString()
const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem('song:'+key)) ?? fallback } catch { return fallback }
}
function save(key,value) {
  try { localStorage.setItem('song:'+key, JSON.stringify(value)); return true }
  catch { $('#notice').textContent = 'Device storage is full. History may not be saved.'; return false }
}
let history = read('history', [])
let corrections = read('corrections', {})
let readings = read('furigana', true)
let current, searchVersion = 0, sheetVersion = 0, lyricsOnly = false

async function api(path, body, signal) {
  const response = await fetch('/api/'+path, {
    method: body ? 'POST' : 'GET', signal,
    ...(body && {headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)})
  })
  if (response.status === 401) { location.reload(); throw Error('Session expired.') }
  const result = await response.json()
  if (!response.ok) throw Object.assign(Error(result.error || 'Try again shortly.'), {status:response.status})
  return result
}

export function start() {
  $('#app').innerHTML = `
    <section id="library" class="library">
      <header><h1><button class="brand" type="button" aria-label="UtaTori home"><img src="/utatori-180.png" width="31" alt="">UtaTori</button></h1>
        <button id="lock" class="quiet">${icon('lock')} Lock</button></header>
      <div class="finder">
        <img class="record" src="/record.svg" alt="">
        <div class="collection">
          <h2>Find a song</h2>
          <form id="search" role="search"><div class="field">${icon('search')}
            <input type="search" id="query" aria-label="Search YouTube" placeholder="Song, artist or video link" maxlength="500" enterkeyhint="search" required>
            <button class="go" aria-label="Search">${icon('next')}</button>
          </div></form>
          <div class="search-mode"><span id="source">YouTube</span><button type="button" id="lyrics-only" class="text">Lyrics only</button></div>
          <div id="notice" role="status"></div>
          <section id="favourites" hidden></section>
          <section id="results" aria-live="polite"></section>
          <a class="policy" href="/privacy" target="_blank" rel="noopener">Privacy and terms</a>
        </div>
      </div>
    </section>
    <section id="reader" hidden>
      <aside>
        <div class="navigation"><button id="back" class="quiet">${icon('back')} Search</button>
          <button id="youtube" class="quiet" disabled>YouTube</button>
          <button id="reading" class="quiet" aria-pressed="${readings}"><span lang="ja">あ</span> Furigana</button>
        </div>
        <div id="video-stage" hidden><div id="player"></div>
          <div id="video-status" role="status"></div>
        </div>
        <div id="track"></div>
        <div class="transport">
          <div id="status" role="status"></div>
          <div id="clock">
            <div class="meter"><output id="elapsed">0:00</output><input id="bar" type="range" min="0" step="0.1" value="0" aria-label="Lyric position"><span id="duration"></span></div>
            <div class="actions"><button class="quiet" id="sync">${icon('sync')} Sync</button>
              <button id="run" class="primary"></button>
              <button id="follow" class="quiet">${icon('wave')} Live</button>
            </div>
          </div>
        </div>
      </aside>
      <section id="lines" tabindex="0" aria-label="Japanese and English lyrics"></section>
      <dialog id="sheet" aria-labelledby="heading"><div class="sheet-head">
      <h2 id="heading"></h2><button class="round" aria-label="Close">${icon('close')}</button>
      </div><div id="detail"></div></dialog>
    </section>`
  $('#lock').onclick = async () => {
    try { await api('logout',{}); location.reload() }
    catch { $('#notice').textContent = 'Could not lock. Check your connection and try again.' }
  }
  $('#search').onsubmit = event => { event.preventDefault(); search() }
  $('#query').oninput = () => {
    searchVersion++
    $('#search .go').disabled = false
    if (!$('#query').value.trim()) showHistory()
    else {
      $('#notice').textContent = ''
      $('#results').replaceChildren()
    }
  }
  function resetSearch(lyrics) {
    lyricsOnly = lyrics
    $('#source').textContent = lyricsOnly ? 'LRCLIB' : 'YouTube'
    $('#lyrics-only').textContent = lyricsOnly ? 'Search YouTube' : 'Lyrics only'
    const input = $('#query')
    input.placeholder = lyricsOnly ? 'Song title or artist' : 'Song, artist or video link'
    input.setAttribute('aria-label',lyricsOnly ? 'Song or artist' : 'Search YouTube')
    input.value = ''
    input.oninput()
    $('.collection').scrollTop = 0
  }
  $('.library .brand').onclick = () => {
    $('#query').blur()
    resetSearch(false)
    window.scrollTo(0,0)
  }
  $('#lyrics-only').onclick = () => {
    resetSearch(!lyricsOnly)
    $('#query').focus()
  }
  $('#back').onclick = () => { goHome(); window.history.back() }
  window.onpopstate = () => { if (!$('#reader').hidden) goHome() }
  $('#youtube').onclick = videoSearch
  $('#reading').onclick = () => {
    readings = !readings
    save('furigana',readings)
    $('#reading').setAttribute('aria-pressed',String(readings))
    $('#reader').classList.toggle('no-ruby',!readings)
    if (current?.following) center(current,false)
  }
  $('#sheet button').onclick = () => $('#sheet').close()
  $('#sheet').onclick = event => {
    if (event.target === $('#sheet') && event.clientY < $('#sheet').getBoundingClientRect().top) $('#sheet').close()
  }
  $('#sheet').onclose = () => {
    if ($('#sheet').open) return
    sheetVersion++
    if (current) current.refreshStudy = null
    if (current?.synced && (current.running || current.video)) follow()
  }
  $('#sync').onclick = sync
  $('#follow').onclick = follow
  $('#run').onclick = () => {
    const s = current
    if (s.running) setClock(s, position(s),false)
    else setClock(s, s.elapsed >= s.duration ? 0 : s.elapsed,true)
  }
  $('#bar').oninput = e => setClock(current, Number(e.target.value),current.running,false)
  for (const event of ['touchstart','wheel','keydown']) $('#lines').addEventListener(event, () => {
    if (current) { current.following = false; updateButtons(current) }
  }, {passive:true})
  $('#lines').onclick = e => {
    const row = e.target.closest('[data-line]')
    if (!row || !current) return
    const i = Number(row.dataset.line)
    if (e.target.closest('.jump-line')) {
      const s = current
      if (!s.video) return setClock(s,s.lines[i].time,s.running)
      if (!s.video.ready || checkVideoChange()) return
      if (s.video.handle.seek(s.lines[i].time - s.video.offset)) follow()
      return
    }
    if (!row.classList.contains('studyable')) return
    const start = e.target.closest('[data-start]')?.dataset.start ?? e.target.closest('[data-char]')?.dataset.char
    study(current,i,start == null ? null : Number(start))
  }
  showHistory()
  function refreshClock() {
    if (document.hidden || !current || checkVideoChange()) return
    if (current.synced && (current.running || current.video?.ready)) tick(current)
  }
  setInterval(refreshClock,150)
  document.addEventListener('visibilitychange',refreshClock)
  window.addEventListener('resize',()=>{ if (current?.following) center(current,false) })
  document.addEventListener('keydown',event=>{
    if (event.key === 'Escape' && current?.video) $('#sheet').close()
  })
}

function displaySongs(label, entries, recent = false) {
  const root = $('#results')
  root.innerHTML = `<div class="section-title"><h3>${label}</h3>${recent?'<button class="text" id="clear">Clear history</button>':''}</div>`
  if (recent) $('#clear').onclick = () => {
    history = []
    save('history', [])
    showHistory()
  }
  for (const entry of entries) {
    const song = recent ? entry.song ?? entry.video : entry
    const videoId = recent && parseVideoId(entry.videoId)
    const duplicate = videoId && entry.song && entries.some(other=>other !== entry && other.videoId && other.song?.id === song.id)
    const source = videoId ? 'YouTube'+(duplicate ? ' · '+videoId : '') : recent ? 'Choose video' : time(song.duration)
    const row = document.createElement('button')
    row.className = 'song'
    row.innerHTML = `<span class="thumbnail">${icon(videoId ? 'play' : 'disc')}</span><span class="song-name"><strong>${esc(song.title)}</strong><small>${esc(song.artist ?? song.channel)} · ${esc(source)}</small></span>
       <span class="type">${entry.video ? 'Video' : song.synced?'Timed':'Plain'}</span>${icon('next')}`
    async function reopen() {
      if (entry.video && videoId) return openVideo(videoId)
      const s = beginReader()
      if (videoId) attachVideo(s,videoId,Number.isFinite(entry.offset) ? entry.offset : 0)
      await openSong(s,song.id,recent && entry.videoId === undefined)
      return s
    }
    row.onclick = reopen
    if (recent && !videoId) {
      const group = document.createElement('div')
      group.className = 'unpaired'
      const manual = document.createElement('button')
      manual.className = 'quiet read-only'
      manual.textContent = 'Lyrics only'
      manual.onclick = reopen
      row.onclick = async ()=>{
        const s = await reopen()
        if (current === s && s.id) {
          videoSearch()
          $('#video-search').requestSubmit()
        }
      }
      group.append(row,manual)
      root.append(group)
    } else root.append(row)
  }
}
function showHistory() {
  displayFavourites()
  history = restoreHistory(history,readFavourites())
  $('#notice').textContent = ''
  if (history.length) displaySongs('Recently opened',history,true)
  else if (!lyricsOnly) {
    $('#results').innerHTML = '<div class="section-title"><h3>Try a song</h3></div><button class="song"><span class="thumbnail">'+icon('play')+'</span><span class="song-name"><strong>マルボロ - Marlboro</strong><small>tuki. · YouTube</small></span>'+icon('next')+'</button>'
    $('#results .song').onclick = ()=>openVideo('_at-zfqPOqM')
  }
  else displaySongs('Try a song',[{id:21024502, title:'マルボロ - Marlboro',artist:'tuki.',duration:233,synced:true}])
  if (Object.keys(corrections).length) {
    const reset = document.createElement('button')
    reset.className = 'text'
    reset.textContent = 'Clear reading corrections'
    reset.onclick = () => {
      if (confirm('Remove all saved reading corrections on this device?') && save('corrections',{})) {
        corrections = {}
        showHistory()
      }
    }
    $('#results').append(reset)
  }
}
const isLink = q => /^(?:https?:\/\/|(?:www\.|m\.|music\.)?youtu(?:be\.com|\.be)\/)/i.test(q)

function showMatches(matches,output,results,active,choose=openVideo) {
  const seen = new Set()
  let pageToken
  const more = document.createElement('button')
  more.className = 'quiet more-videos'
  more.textContent = 'Load more'
  const message = document.createElement('div')
  message.setAttribute('role','status')
  function append(video) {
    if (seen.has(video.videoId)) return
    seen.add(video.videoId)
    const row = document.createElement('button')
    row.className = 'video-result'
    row.innerHTML = `${video.thumbnail ? '<img alt="" loading="lazy" src="'+esc(video.thumbnail)+'">' : icon('play')}
      <span><strong>${esc(video.title)}</strong><small>${esc(video.channel)}</small></span>`
    row.onclick = () => choose(video.videoId,matches)
    results.append(row)
  }
  function render(focused = false) {
    pageToken = matches.nextPageToken
    more.remove()
    message.remove()
    const previous = results.lastElementChild
    for (const video of matches.videos) append(video)
    output.textContent = seen.size ? 'YouTube results · Select a video' : 'No embeddable videos found. Try the Japanese title or a different artist.'
    if (pageToken) results.append(more,message)
    if (focused) (previous?.nextElementSibling || results.firstElementChild)?.focus({preventScroll:true})
  }
  more.onclick = async () => {
    if (more.disabled || !active()) return
    const focused = document.activeElement === more
    // The video picker may have already loaded the next page of this search.
    if (pageToken !== matches.nextPageToken) return render(focused)
    more.disabled = true
    more.textContent = 'Loading…'
    message.textContent = ''
    try {
      const page = await api('youtube',{q:matches.q,pageToken})
      if (!active() || !results.contains(more)) return
      if (pageToken === matches.nextPageToken) {
        matches.videos.push(...page.videos)
        matches.nextPageToken = page.nextPageToken
      }
      render(focused)
    } catch (e) {
      if (active()) message.textContent = e.message
    } finally {
      more.disabled = false
      more.textContent = 'Load more'
    }
  }
  render()
}

function offerLyricSearch(container,query) {
  if (!query.trim()) return
  const section = document.createElement('details')
  section.className = 'lyric-links'
  section.innerHTML = '<summary>Search outside UtaTori</summary>'
  for (const [name,site] of [['PetitLyrics','petitlyrics.com/lyrics/'],['AWA','s.awa.fm/track/']]) {
    const link = document.createElement('a')
    link.href = 'https://www.google.com/search?'+params({q:'site:'+site+' '+query.trim()})
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.textContent = name+' ↗'
    link.setAttribute('aria-label','Search '+name+' via Google (opens in a new tab)')
    section.append(link)
  }
  container.append(section)
}

function trySpellings(q,artists,video,signal) {
  return expandTitles({q,artists,video},(path,args)=>api(path+'?'+params(args),null,signal),signal,tokenize)
}

async function searchLyrics(q,signal,artists=[]) {
  const {results} = await api('search?'+params({q}),null,signal)
  if (results.length) return results
  const found = new Map()
  for (const title of alternateTitles(q,artists)) {
    try {
      const page = await api('search?'+params({q:title}),null,signal)
      for (const song of page.results) found.set(song.id,song)
    } catch (e) {
      if (!found.size || signal?.aborted) throw e
      break
    }
  }
  return [...found.values()]
}

async function search() {
  const q = $('#query').value.trim()
  if (!q) return showHistory()
  $('#query').blur()
  const output = $('#notice'), results = $('#results'), button = $('#search .go')
  if (button.disabled) return
  const version = ++searchVersion
  if (!lyricsOnly && isLink(q)) {
    const id = parseVideoId(q)
    if (!id) { output.textContent = 'Use a YouTube link to a single video.'; return }
    $('#query').value = ''
    return openVideo(id)
  }
  $('#favourites').hidden = true
  results.replaceChildren()
  button.disabled = true
  output.textContent = lyricsOnly ? 'Searching lyrics…' : 'Searching YouTube…'
  try {
    if (!lyricsOnly) {
      const page = await api('youtube',{q})
      const active = () => version === searchVersion
      if (active()) showMatches({q,...page},output,results,active)
      return
    }
    const title = cleanTitle(q)
    let songs = await searchLyrics(title)
    if (version !== searchVersion) return
    if (!songs.length) {
      output.textContent = 'Checking other spellings…'
      songs = (await trySpellings(title,[],null)).results
    }
    if (version !== searchVersion) return
    output.textContent = songs.length ? '' : 'No lyrics found. Try the Japanese title or add the artist.'
    if (songs.length) displaySongs('Search results', songs)
    else offerLyricSearch(results,cleanTitle(q))
  } catch(e) { if (version === searchVersion) output.textContent = e.message }
  finally { if (version === searchVersion) button.disabled = false }
}

function goHome() {
  current?.abort.abort()
  if (current?.video) disposeVideo(current)
  current = null
  $('#sheet').close()
  $('#reader').hidden = true
  $('#library').hidden = false
  document.body.removeAttribute('style')
  document.title = 'UtaTori'
  if (!$('#query').value.trim()) showHistory()
}

// A fresh scope owns each sheet and its pending work. The iframe may keep playing.
function beginReader(keepPlayer=false) {
  const previous = current
  previous?.abort.abort()
  $('#sheet').close()
  $('#detail').replaceChildren()
  if (previous?.video && !keepPlayer) disposeVideo(previous)
  if ($('#reader').hidden) window.history.pushState({},'', '#song')
  $('#library').hidden = true
  $('#reader').hidden = false
  $('#reader').classList.toggle('no-ruby',!readings)
  $('#youtube').textContent = 'YouTube'
  $('#youtube').disabled = !keepPlayer
  $('#track').textContent = 'Finding lyrics…'
  $('#status').replaceChildren()
  $('#clock').hidden = true
  $('#lines').replaceChildren()
  $('#lines').scrollTop = 0
  document.body.removeAttribute('style')
  document.title = 'UtaTori'
  return current = {abort:new AbortController(),elapsed:0,index:-1,rows:[],video:keepPlayer ? previous.video : null,
    matches:previous?.matches}
}

async function openSong(s,id,unknownPlayback=false) {
  try {
    const song = await api('song?'+params({id}),null,s.abort.signal)
    if (current !== s || checkVideoChange()) return
    if (song.id !== id) throw Error('The recording changed. Choose a lyric sheet again.')
    const {lines,...meta} = song
    const source = lines.map(l=>l.text).join('\n')
    const prior = history.find(item=>item.song?.id===id && item.text===source && item.version===readingVersion)
    // Reuse lessons for identical text, but keep each video's pairing and timing independent.
    const cache = {song:meta, text:source, notes:prior?.notes ?? {}, translations:prior?.translations ?? {},
      version:readingVersion, videoId:unknownPlayback ? undefined : s.video?.videoId ?? null, ...(s.video && {offset:s.video.offset})}
    if (s.video && history.some(item=>item.linked && item.videoId === s.video.videoId && item.song?.id === id)) cache.linked = true
    lines.forEach(({text},i) => {
      // A model translation always has reading data, even when alignment yields an empty reading.
      const parts = cache.translations[i]?.parts
      if (parts?.length === 1 && parts[0].reading === undefined && /\p{Script=Han}/u.test(text)) {
        delete cache.translations[i]
        for (const key of Object.keys(cache.notes)) if (key.startsWith(i+'-')) delete cache.notes[key]
      }
      if (!/[\p{L}\p{N}]/u.test(text)) {
        cache.translations[i] = {parts:[{text}],english:/[♪♫♬🎵🎶]/u.test(text) ? 'Instrumental' : ''}
      }
    })
    history = [cache,...history.filter(item=>{
      if (!cache.videoId) return item.videoId || item.song.id !== id
      if (item.videoId === undefined && item.song.id === id) return false
      return item.videoId !== cache.videoId
    })].slice(0,5)
    save('history', history)
    Object.assign(s,{...song,cache,running:false,following:true,tokens:[],resolved:[],analyzing:[]})
    document.title = song.title+' · UtaTori'
    $('#track').innerHTML = `<div class="sleeve">${icon('disc')}</div>
      <div class="metadata"><h2>${esc(song.title)}</h2><p>${esc(song.artist)}</p></div>
      <button id="change-lyrics" class="text">Change lyrics</button>
      <button id="favourite" class="quiet">${icon('heart')}<span>Save</span></button>`
    $('#favourite').onclick = toggleFavourite
    $('#change-lyrics').onclick = () => lyricPicker(s)
    if (s.video && !s.synced) $('#change-lyrics').textContent = 'Find timed lyrics'
    $('#youtube').textContent = s.video ? 'YouTube' : 'Find video'
    if (s.video) {
      if (s.video.ready) $('#video-status').textContent = 'Lyrics via LRCLIB · Study by UtaTori'
      const prior = readFavourites().find(entry=>entry.videoId === s.video.videoId)
      if (prior?.song.id === id && !prior.matched) {
        try { saveFavourite({...prior,matched:true}) }
        catch { $('#video-status').textContent = 'Could not save this match on your device.' }
      }
      updateHeart(s)
    }
    $('#youtube').disabled = false
    setCover(s)
    $('#clock').hidden = !song.synced
    $('#duration').textContent = time(s.duration)
    $('#bar').max = s.duration
    $('#lines').innerHTML = lines.map((_,i)=>'<div class="line" role="group" data-line="'+i+'"></div>').join('')+
      '<p class="credit">Lyrics via LRCLIB · AI translations and readings may contain errors.<br>Readings via <a href="/morph/credits.html" target="_blank" rel="noopener">IPADIC</a> and <a href="/dict/credits.html" target="_blank" rel="noopener">JMdict · EDRDG</a></p>'
    s.rows = [...document.querySelectorAll('.line')]
    s.studyEnabled = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(cache.text)
    lines.forEach((_,i)=>renderLine(s,i))
    $('#lines').scrollTop = 0
    if (song.synced) setClock(s,0,false,false)
    const enable = () => {
      if (!s.studyEnabled) {
        s.studyEnabled = true
        lines.forEach((_,i)=>renderLine(s,i))
      }
      analyzeSong(s)
      translate(s)
    }
    if (s.studyEnabled) enable()
    else {
      $('#status').textContent = 'No Japanese kana detected. '
      if (/\p{Script=Han}/u.test(cache.text)) {
        const button = document.createElement('button')
        button.textContent = 'Study as Japanese'
        button.className = 'text'
        button.onclick = enable
        $('#status').append(button)
      }
    }
  } catch (e) {
    if (current !== s) return
    if (s.video) lyricPicker(s,[],e.message)
    else $('#track').textContent = e.message
  }
}

function setCover(s) {
  const img = new Image()
  img.alt = ''
  img.onload = () => {
    if (current !== s) return
    $('.sleeve').replaceChildren(img)
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.drawImage(img,0,0,12,12)
    const pixels = ctx.getImageData(0,0,12,12).data
    let total = 0, sums = [0,0,0]
    for (let i=0;i<pixels.length;i+=4) {
      const rgb = pixels.slice(i,i+3)
      const weight = Math.max(...rgb)-Math.min(...rgb)+1
      total += weight
      rgb.forEach((channel,j)=> sums[j]+=channel*weight)
    }
    const tint = sums.map(sum=>Math.round(sum/total))
    document.body.style.setProperty('--glow','rgb('+tint.join(' ')+')')
    document.body.style.setProperty('--accent','rgb('+tint.map(v=>Math.round(160+v*.37)).join(' ')+')')
  }
  img.src = '/api/cover?'+params({artist:s.artist,title:s.title,album:s.album})
}

function annotated(parts,offset=0) {
  return parts.map(part => {
    const start = offset
    const chars = Array.from(part.text, c => {
      const tag = c.trim() ? '<span data-char="'+offset+'">'+esc(c)+'</span>' : esc(c)
      offset += c.length
      return tag
    }).join('')
    return part.reading ? '<ruby>'+chars+'<rt data-char="'+start+'">'+esc(part.reading)+'</rt></ruby>' : chars
  }).join('')
}
function analyzeSong(s) {
  const variants = dictionaryFile('variants')
  s.analyzing = s.lines.map(async (line,i) => {
    if (!/[\p{L}\p{N}]/u.test(line.text) || line.text.length>200) return
    try {
      const [tokens, choices] = await Promise.all([tokenize(line.text),variants])
      if (current !== s) return
      s.variants = choices
      s.tokens[i] = tokens
    } catch {
      s.dictionaryFailed = true
      s.tokens[i] = []
    }
    if (current !== s) return
    renderLine(s,i)
    if (s.following && s.index >= 0 && !$('#sheet').open) center(s,false)
  })
}
function wordButtons(text,resolved,selected) {
  const {parts,groups} = resolved
  let cursor = 0, index = 0, position = 0
  let html = ''
  for (const {text:word,start,end} of groups) {
    html += esc(text.slice(cursor,start))
    const pieces = []
    while (index < parts.length && position < end) {
      const part = parts[index]
      const limit = position+part.text.length
      if (limit > start) pieces.push(position >= start && limit <= end ? part :
        {text:part.text.slice(Math.max(0,start-position),end-position)})
      if (limit > end) break
      position = limit
      index++
    }
    const pressed = selected === undefined ? '' : ' aria-pressed="'+(selected === start)+'"'
    html += `<button class="lyric-word" data-start="${start}" aria-label="${esc(word)}"${pressed}>${annotated(pieces,start)}</button>`
    cursor = end
  }
  return html+esc(text.slice(cursor))
}

function jumpButton(s,line) {
  if (!s.synced || !Number.isFinite(line.time)) return ''
  const stamp = time(Math.max(0,line.time-(s.video?.offset ?? 0)))
  const label = (s.video ? 'Jump to ' : 'Jump lyric clock to ')+stamp
  return `<button class="jump-line" title="${label}" aria-label="${label}" ${s.video && !s.video.ready?'disabled':''}>
    ${icon(s.video?'play':'history')}<span>${stamp}</span></button>`
}

function refreshJumps(s) {
  s.rows.forEach((row,i)=>{
    const jump = row.querySelector('.jump-line')
    if (jump) jump.outerHTML = jumpButton(s,s.lines[i])
  })
}

function renderLine(s,i) {
  const line = s.lines[i]
  const result = s.cache.translations[i]
  s.resolved[i] = resolveReadings(line.text,s.tokens[i],result?.parts,s.variants,
    word=>corrections[correctionKey(s,i,word)])
  const resolved = s.resolved[i]
  resolved.groups = s.tokens[i] ? studyGroups(line.text,resolved.words) : []
  const row = s.rows[i]
  const focused = row.contains(document.activeElement) ? document.activeElement : null
  const studyable = s.studyEnabled && /[\p{L}\p{N}]/u.test(line.text) && line.text.length <= 200
  const japanese = resolved.groups.length ? wordButtons(line.text,resolved) : annotated(resolved.parts)
  row.classList.toggle('studyable',studyable)
  row.innerHTML = jumpButton(s,line)+(studyable ? `<span class="japanese" lang="ja">${japanese}</span>
    <button class="english" aria-label="Study whole sentence${result?.english ? ' · '+esc(result.english) : ''}">${esc(result?.english)}</button>` :
    `<span class="japanese" lang="ja">${annotated(resolved.parts)}</span><span class="english">${esc(result?.english)}</span>`)
  if (focused) {
    const prior = focused.dataset.start
    const selector = focused.matches('.jump-line') ? '.jump-line' : prior == null ? '.english' : '[data-start="'+prior+'"]'
    row.querySelector(selector)?.focus({preventScroll:true})
  }
  s.refreshStudy?.(i)
}
function context(s,start,end=start) {
  const related = refrainContext(s.lines,start,end)
  return {before:s.lines[start-1]?.text.slice(-200),after:s.lines[end+1]?.text.slice(0,200),
    ...(related.length && {related})}
}

async function translate(s) {
  const output = $('#status')
  const lines = s.lines
  const translated = s.cache.translations
  const failed = new Set()
  const pending = (l,i) => !translated[i] && !failed.has(i) && l.text.length <= 200
  let batchSize = 8
  while (s === current) {
    const pivot = Math.max(0,s.index)
    let start = lines.findIndex((l,i)=>i>=pivot && pending(l,i))
    if (start < 0) start = lines.findIndex(pending)
    if (start < 0) {
      output.textContent = s.synced ? (s.video ? 'Tap a time to jump the video or a word to study.' : 'Tap a time to move the lyric clock or a word to study.') :
        (s.video ? 'Untimed lyrics · Choose a timed sheet to jump.' : 'Untimed lyrics · Tap a word to study.')
      if (lines.some(l=>l.text.length>200)) output.textContent = 'Lines over 200 characters are shown in the original only.'
      if (failed.size) {
        output.innerHTML = 'Some lines could not be translated. <button class="text">Retry</button>'
        $('#status button').onclick = () => translate(s)
      }
      return
    }
    let end = start
    while (end+1 < Math.min(start+batchSize,lines.length) && pending(lines[end+1],end+1)) end++
    output.textContent = 'Translating · '+Object.keys(translated).length+' of '+lines.length+' lines'
    try {
      const result = await api('translate', {
        lines:lines.slice(start,end+1).map(l=>l.text), ...context(s,start,end)
      },s.abort.signal)
      if (s !== current) return
      result.lines.forEach((line,i)=> {
        translated[start+i] = line
        renderLine(s,start+i)
      })
      save('history', history)
      batchSize = 8
      if (s.following && s.index >= 0) center(s,false)
    } catch(e) {
      if (s !== current) return
      if (e.status === 502 && failed.size < 2) {
        if (end > start) batchSize = Math.ceil((end-start+1)/2)
        else { failed.add(start); batchSize = 8 }
        continue
      }
      output.innerHTML = esc(e.message)+' <button class="text">Retry</button>'
      $('#status button').onclick = () => translate(s)
      return
    }
  }
}

function position(s) {
  if (s.video) return s.video.ready ? s.video.handle.currentTime() + s.video.offset : -1
  return Math.min(s.duration,s.elapsed+(s.running ? (Date.now()-s.anchor)/1000 : 0))
}
function center(s,animated=true) {
  const row = s.rows[Math.max(0,s.index)]
  const area = $('#lines')
  if (!row) return
  const top = row.getBoundingClientRect().top-area.getBoundingClientRect().top+area.scrollTop
  area.scrollTo({top:top-area.clientHeight*.36+row.offsetHeight/2,
    behavior:animated && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth':'instant'})
}
function updateButtons(s) {
  $('#run').innerHTML = s.running ? icon('pause')+' Pause lyrics' : icon('play')+' Start lyrics'
  $('#follow').disabled = s.following
  $('#follow').classList.toggle('on',!s.following)
}
function follow() {
  if (!current?.synced) return
  current.following = true
  updateButtons(current)
  tick(current)
  center(current)
}
function setClock(s,seconds,running,animated=true) {
  s.elapsed = Math.max(0,Math.min(seconds,s.duration))
  s.anchor = Date.now()
  s.running = running && s.elapsed < s.duration
  s.following = true
  updateButtons(s)
  tick(s,animated)
  center(s,animated)
}
function tick(s,animated=true) {
  const seconds = position(s)
  if (s.running && seconds >= s.duration) {
    s.running = false
    s.elapsed = s.duration
    updateButtons(s)
  }
  $('#elapsed').textContent = time(Math.max(0,seconds))
  $('#bar').value = seconds
  $('#bar').style.setProperty('--fill',100*seconds/Math.max(1,s.duration)+'%')
  const i = seconds >= s.duration ? -1 : activeLine(s.lines,seconds)
  if ($('#sheet').open && $('#adjusted')) {
    $('#adjusted').textContent = s.video ? offsetLabel(s.video.offset) : time(seconds)
    if (s.index !== i) {
      $('#picks .on')?.classList.remove('on')
      $('#picks').children[i]?.classList.add('on')
    }
  }
  if (s.index === i) return
  s.rows[s.index]?.removeAttribute('aria-current')
  s.index = i
  s.rows[i]?.setAttribute('aria-current','true')
  if (s.following && i >= 0 && !$('#sheet').open) center(s,animated)
}
function sheet(name,content) {
  current.refreshStudy = null
  $('#heading').textContent = name
  $('#detail').innerHTML = content
  if (!$('#sheet').open) {
    if (current.video) $('#sheet').show()
    else $('#sheet').showModal()
  }
  $('#detail').scrollTop = 0
  return ++sheetVersion
}
function sync() {
  if (checkVideoChange()) return
  const s = current
  const hint = s.video ? 'Select a line when it starts in the video. Use +1 sec to show lyrics earlier or −1 sec to show them later.' :
    'Choose a line as you hear it begin. This adjusts the lyrics only. Sync again after pausing or skipping in your player.'
  sheet('Sync lyrics', `<p>${hint}</p>
    <div class="nudges"><button class="quiet" id="minus">−1 sec</button><strong id="adjusted">${s.video ? offsetLabel(s.video.offset) : time(position(s))}</strong><button class="quiet" id="plus">+1 sec</button></div>
    <div id="picks">${s.lines.map((l,i)=>'<button data-id="'+i+'"><small>'+time(l.time)+'</small><span lang="ja">'+esc(l.text)+'</span></button>').join('')}</div>`)
  function adjust(d) {
    if (s.video) return calibrate(s,s.video.offset+d)
    setClock(s,position(s)+d,s.running,false)
    $('#adjusted').textContent = time(position(s))
  }
  $('#minus').onclick = ()=>adjust(-1)
  $('#plus').onclick = ()=>adjust(1)
  $('#picks').onclick = event => {
    const btn = event.target.closest('button')
    if (!btn) return
    const start = s.lines[Number(btn.dataset.id)].time
    if (s.video) calibrate(s,start-s.video.handle.currentTime())
    else setClock(s,start,true)
    $('#sheet').close()
  }
  if (s.index >= 0) {
    const picks = $('#picks')
    const row = picks.children[s.index]
    row.classList.add('on')
    picks.scrollTop = row.offsetTop-(picks.clientHeight-row.offsetHeight)/2
    row.scrollIntoView({block:'nearest'})
  }
}

function wordNoteKey(i,group) {
  return i+'-word-'+group.start+'-'+group.end
}

function paintLesson(s,i,offset,note,example,whole) {
  const line = s.lines[i].text
  const shown = studyReadings(note,line,offset,s.resolved[i].parts)
  const english = s.cache.translations[i]?.english || note.translation
  const sentence = note.sentence.split('\n').map((text,n) => {
    const index = i-(note.contextBefore || 0)+n
    const translation = index === i ? english : s.cache.translations[index]?.english
    return `<p class="quote" lang="ja">${annotated(s.resolved[index]?.parts || [{text}])}</p><p>${esc(translation)}</p>`
  }).join('')
  $('#summary').innerHTML = `
    <h3 lang="ja" class="phrase">${esc(note.phrase)}</h3>
    ${shown.reading && shown.reading !== note.phrase ? '<span class="pronunciation" lang="ja">'+esc(shown.reading)+'</span>' : ''}
    <p class="meaning">${esc(whole ? english : note.meaning)}</p>`
  const words = whole ? '<div class="words">'+shown.words.map((w,n)=>{
    const saved = s.cache.notes[wordNoteKey(i,s.resolved[i].groups[n])]
    return `<div><b lang="ja">${esc(w.text)}</b><span lang="ja">${esc(w.reading)}</span><span>${esc(saved?.meaning || w.meaning)}</span></div>`
  }).join('')+'</div>' : ''
  $('#lesson').innerHTML = `
    <h4>Literally</h4><p>${esc(note.literal)}</p>
    <h4>How it works</h4><p>${esc(note.grammar)}</p>
    ${words}
    ${!whole || note.sentence !== line ? '<h4>In the song</h4>'+sentence : ''}
    <h4>Another example</h4><p class="quote" lang="ja">${annotated(example)}</p><p>${esc(note.example.english)}</p>
    <p class="credit">AI explanation · Readings and interpretations can vary.</p>`
}

function readingEditor(s,i,offset,info,notify) {
  const word = wordAt(s.resolved[i].words,offset)
  if (!word) return
  const {entries,spelling,examples} = info
  const key = correctionKey(s,i,word)
  const form = $('#pronunciation')
  const base = spelling !== word.text
  const grouped = s.resolved[i].groups.some(group=>group.start === word.start && group.end > word.end)
  const alternatives = entries.filter(([kana])=>base || kana !== word.reading)
  const currentMeaning = !base && entries.find(([kana])=>kana === word.reading)?.[1]
  const standaloneNow = word.text === '今' && s.lines[i].text.startsWith('でも',word.end)
  const otherReadings = alternatives.map(([kana,gloss]) =>
    `<li><b lang="ja">${esc(kana)}</b><span>${esc(gloss)}</span></li>`).join('')
  const related = examples.map(([written,kana,gloss]) =>
    `<li><b lang="ja">${esc(written)} <small>${esc(kana)}</small></b><span>${esc(gloss)}</span></li>`).join('')
  form.innerHTML = `
    <div class="reading-head">
      <div>${grouped ? '<small>Stem </small>' : ''}<strong lang="ja">${esc(word.text)}</strong> <span lang="ja">${esc(word.reading)}</span></div>
      <button class="text" id="edit-reading" aria-expanded="false" aria-controls="change-reading">${word.correction?'Edit correction':'Correct reading'}</button>
    </div>
    ${word.correction?'<small>Saved for this occurrence on this device</small>':''}
    ${standaloneNow ? '<p class="gloss">In 今でも (“even now”), 今 stands alone and normally reads いま. As a prefix in 今週, it reads こん.</p>' :
      currentMeaning?'<p class="gloss">'+esc(currentMeaning)+'</p>':''}
    <form id="change-reading" hidden>
      <label for="kana">How is <b lang="ja">${esc(word.text)}</b> sung here?</label>
      <div class="kana-input"><input autocomplete="off" id="kana" lang="ja" placeholder="ひらがな" maxlength="60" required value="${esc(word.reading)}"><button class="primary">Save</button></div>
      <small>Use kana for ${esc(word.text)} only. Only this lyric changes.</small>
      <p class="edit-error" role="alert"></p>
      ${word.correction?'<button type="button" class="text" id="reset-reading">Restore automatic reading</button>':''}
    </form>
    ${otherReadings||related?`<details class="variants">
      <summary>${base?'Dictionary form · '+esc(spelling):otherReadings?'Other readings & meanings':'Related words'}</summary>
      ${otherReadings?'<ul>'+otherReadings+'</ul>':''}
      ${related?(otherReadings?'<h4>Related words</h4>':'')+'<ul>'+related+'</ul>':''}
      <a href="/dict/credits.html" target="_blank" rel="noopener">JMdict · EDRDG</a>
    </details>`:' '}`
  const edit = $('#edit-reading')
  const controls = $('#change-reading')
  edit.onclick = () => {
    controls.hidden = !controls.hidden
    edit.setAttribute('aria-expanded',String(!controls.hidden))
    edit.textContent = controls.hidden ? (word.correction?'Edit correction':'Correct reading') : 'Cancel'
    if (!controls.hidden) { $('#kana').focus(); $('#kana').select() }
  }
  function commit(reading) {
    const updated = {...corrections}
    if (reading) updated[key] = reading
    else delete updated[key]
    if (!save('corrections',updated)) {
      $('.edit-error').textContent = 'Could not save. Check your browser storage.'
      return
    }
    corrections = updated
    renderLine(s,i)
    readingEditor(s,i,offset,info,notify)
    notify()
  }
  controls.onsubmit = e => {
    e.preventDefault()
    const kana = hiragana($('#kana').value.normalize('NFKC'))
    if (!kana || kana.length > 60 || !/\p{Script=Hiragana}/u.test(kana)) {
      $('.edit-error').textContent = 'Enter the reading in hiragana or katakana.'
      return
    }
    commit(kana)
  }
  if (word.correction) $('#reset-reading').onclick = () => commit('')
}

function studyPicker(s,i,selected) {
  const picker = $('#study-picker')
  const groups = s.resolved[i].groups
  const focused = picker.contains(document.activeElement) ? document.activeElement : null
  const whole = selected === null
  picker.innerHTML = `<div class="study-options"><span>Choose a word</span>
    <button id="whole-sentence" aria-pressed="${whole}">Whole sentence</button></div>
    <div class="study-units" lang="ja">${wordButtons(s.lines[i].text,s.resolved[i],selected)}</div>`
  if (focused) picker.querySelector(focused.id ? '#whole-sentence' : '[data-start="'+focused.dataset.start+'"]')?.focus({preventScroll:true})
  picker.onclick = event => {
    const button = event.target.closest('button')
    if (!button || button.getAttribute('aria-pressed') === 'true') return
    const start = button.id === 'whole-sentence' ? null : Number(button.dataset.start)
    if (start === null || groups.some(group=>group.start === start)) study(s,i,start,true)
  }
}

function dictionaryHint(word,info) {
  if (!word || word.text.length > 80) return
  const inflected = info.spelling !== word.text
  const match = info.entries.find(([kana])=>inflected ? kana.startsWith(word.standard?.slice(0,1)) : kana === word.standard)
  if (!match) return
  return {word:word.text,reading:match[0],gloss:match[1].slice(0,180),...(inflected && {lemma:info.spelling})}
}

async function study(s,i,tap,refocus=false) {
  const line = s.lines[i].text
  const version = sheet('Phrase study',`<div id="study-picker"></div>
    <div id="summary"><div class="lesson-loading" role="status">Preparing AI explanation…</div></div>
    <section id="pronunciation"></section><div id="lesson" aria-busy="true"></div>`)
  const active = () => s === current && version === sheetVersion && $('#sheet').open
  try {
    await s.analyzing[i]
    if (!active()) return
    const groups = s.resolved[i].groups
    const selected = tap == null ? null : groups.find(group=>group.start <= tap && tap < group.end)
    const whole = !selected
    const offset = (selected || groups[0]).start
    const scope = whole ? 'sentence' : 'word'
    const key = whole ? i+'-sentence-'+groups.map(g=>g.end).join('.') : wordNoteKey(i,selected)
    let note = s.cache.notes[key]
    if (note) $('.lesson-loading').textContent = 'Loading saved explanation…'
    studyPicker(s,i,selected?.start ?? null)
    if (refocus) $('#study-picker [aria-pressed=true]').focus({preventScroll:true})
    const word = whole ? null : wordAt(s.resolved[i].words,offset)
    const info = await lookup(word,line)
    if (!active()) return
    let example
    const repaint = () => {
      if (active() && note && example) paintLesson(s,i,offset,note,example,whole)
    }
    if (word) readingEditor(s,i,offset,info,repaint)
    else if (s.dictionaryFailed) $('#pronunciation').textContent = 'Dictionary unavailable. Reload to try again.'
    s.refreshStudy = changed => {
      if (!active() || Math.abs(changed-i)>1) return
      if (changed===i) {
        studyPicker(s,i,selected?.start ?? null)
        if (word && $('#change-reading')?.hidden && !$('.variants')?.open) readingEditor(s,i,offset,info,repaint)
      }
      repaint()
    }
    if (!note) {
      note = await api('study',{
        line,offset,scope,units:groups.map(g=>g.text),english:s.cache.translations[i]?.english || undefined,
        ...context(s,i),dictionary:dictionaryHint(word,info),
      },s.abort.signal)
      if (!active()) return
    }
    const text = note.example.parts.map(p=>p.text).join('')
    try {
      example = resolveReadings(text,await tokenize(text),note.example.parts,s.variants).parts
    } catch { example = [{text}] }
    if (!active()) return
    repaint()
    if (!s.cache.notes[key]) {
      s.cache.notes[key] = note
      save('history',history)
    }
  } catch (e) {
    if (!active()) return
    $('#summary').innerHTML = '<p role="alert">'+esc(e.message)+'</p><button class="quiet">Retry explanation</button>'
    $('#summary button').onclick = ()=>study(s,i,tap)
  } finally {
    if (active()) $('#lesson').setAttribute('aria-busy','false')
  }
}

function displayFavourites() {
  const root = $('#favourites')
  const entries = readFavourites()
  root.hidden = !entries.length
  root.innerHTML = '<div class="section-title"><h3>Favourites</h3><small>On this device</small></div>'
  for (const entry of entries) {
    const {song,videoId} = entry
    const row = document.createElement('div')
    row.className = 'saved-video'
    const duplicate = entries.some(other=>other !== entry && other.song.id === song.id)
    row.innerHTML = `<button class="song"><span class="thumbnail">${icon('play')}</span>
      <span class="song-name"><strong>${esc(song.title)}</strong>
      <small>${esc(song.artist)} · YouTube${duplicate ? ' · '+esc(videoId) : ''}</small></span></button>
      <button class="remove" aria-label="Remove ${esc(song.title)} from favourites">${icon('heart')}</button>`
    row.querySelector('.song').onclick = () => openVideo(videoId)
    row.querySelector('.remove').onclick = () => {
      if (!confirm('Remove this video and its saved timing from favourites?')) return
      try { removeFavourite(videoId); displayFavourites() }
      catch { $('#notice').textContent = 'Could not remove favourite. Check your browser storage.' }
    }
    root.append(row)
  }
}

function linkVideo(s,videoId) {
  if (current !== s || s.video || !s.id) return
  const source = s.cache
  const samePair = item=>item.videoId === videoId && item.song?.id === s.id
  const paired = history.find(samePair) ?? readFavourites().find(samePair)
  const offset = Number.isFinite(paired?.offset) ? paired.offset : 0
  s.cache = {...source,videoId,offset,linked:true}
  history = [s.cache,...history.filter(item=>item.videoId !== videoId && (item !== source || item.videoId))].slice(0,5)
  const stored = save('history',history)
  s.running = false
  $('#sheet').close()
  attachVideo(s,videoId,offset)
  $('#youtube').textContent = 'YouTube'
  $('#change-lyrics').textContent = s.synced ? 'Change lyrics' : 'Find timed lyrics'
  refreshJumps(s)
  updateHeart(s)
  if (!stored) $('#status').textContent = 'Video linked for this session only. Check your browser storage.'
}

function videoSearch() {
  const s = current
  const query = s.matches?.q ?? (s.id ? (s.artist+' '+s.title).slice(0,200) : s.video?.info?.title ?? '')
  const linking = !s.video && s.id
  const choose = linking ? id=>linkVideo(s,id) : openVideo
  const version = sheet(s.video ? 'Change YouTube video' : 'Choose a YouTube video',`
    ${linking ? '<p class="pair-hint">Link a video to <strong>'+esc(s.artist)+' · '+esc(s.title)+'</strong>. This keeps the selected lyrics.</p>' : ''}
    <form id="video-search" role="search">
      <div class="field">${icon('search')}
        <input type="search" id="video-query" aria-label="YouTube search or video link" maxlength="500" enterkeyhint="search" required value="${esc(query)}">
        <button class="go" aria-label="Search YouTube">${icon('next')}</button>
      </div>
      <p class="policy">Search by title or paste a YouTube link. By continuing you agree to the <a href="/privacy" target="_blank" rel="noopener">privacy policy</a> and <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTube Terms</a>.</p>
    </form>
    ${s.video && s.id ? '<button class="text" id="detach">Disconnect video · Use manual timing</button>' : ''}
    <div id="video-message" role="status"></div>
    <div id="video-results"></div>`)
  if (s.video && s.id) $('#detach').onclick = () => {
    const seconds = s.video.ready ? position(s) : s.elapsed
    $('#sheet').close()
    disposeVideo(s)
    if (s.synced) setClock(s,seconds,false,false)
  }
  const output = $('#video-message')
  const results = $('#video-results')
  const input = $('#video-query')
  const button = $('#video-search .go')
  let revision = 0
  const active = () => s === current && version === sheetVersion && $('#sheet').open
  if (s.matches) showMatches(s.matches,output,results,active,choose)
  input.oninput = () => {
    revision++
    button.disabled = false
    output.textContent = ''
    results.replaceChildren()
  }
  $('#video-search').onsubmit = async event => {
    event.preventDefault()
    if (button.disabled) return
    input.blur()
    const q = input.value.trim()
    const request = ++revision
    results.replaceChildren()
    if (!q) { output.textContent = 'Enter a song or artist.'; return }
    if (isLink(q)) {
      const id = parseVideoId(q)
      if (id) choose(id,s.matches)
      else output.textContent = 'Use a YouTube link to a single video.'
      return
    }
    button.disabled = true
    output.textContent = 'Searching YouTube…'
    try {
      const page = await api('youtube',{q},s.abort.signal)
      if (!active() || revision !== request) return
      s.matches = {q,...page}
      showMatches(s.matches,output,results,active,choose)
    } catch (e) { if (active() && revision === request) output.textContent = e.message }
    finally { if (revision === request) button.disabled = false }
  }
}

function disposeVideo(s) {
  const video = s.video
  s.video = null
  video.handle?.destroy()
  $('#player').replaceChildren()
  $('#video-stage').hidden = true
  $('#reader').classList.remove('video')
  $('#youtube').textContent = 'Find video'
  refreshJumps(s)
  $('#sync').disabled = false
}

async function attachVideo(s,videoId,offset=0) {
  const video = s.video = {videoId,offset,ready:false}
  const active = () => current?.video === video
  $('#reader').classList.add('video')
  $('#video-stage').hidden = false
  $('#sync').disabled = true
  $('#video-status').textContent = 'Loading YouTube…'
  $('#player').hidden = false
  $('#youtube').disabled = false
  const handle = await createPlayer($('#player'),videoId,{
    onReady(player) {
      if (!active()) return player.destroy()
      video.handle = player
      video.ready = true
      $('#lines').querySelectorAll('.jump-line').forEach(button=>button.disabled=false)
      if (current.id) updateHeart(current)
      $('#sync').disabled = false
      $('#video-status').textContent = current.id ? 'Lyrics via LRCLIB · Study by UtaTori' : ''
      if (!checkVideoChange() && current.synced) follow()
    },
    onState() {
      if (active() && video.ready && !checkVideoChange() && current.synced) tick(current)
    },
    onError(message) {
      if (!active()) return
      video.ready = false
      $('#lines').querySelectorAll('.jump-line').forEach(button=>button.disabled=true)
      if (current.id) updateHeart(current)
      $('#sync').disabled = true
      if ($('#adjusted') && $('#sheet').open) $('#sheet').close()
      $('#player').hidden = true
      $('#video-status').innerHTML = esc(message)+' <button class="text">Choose video</button>'
      $('#video-status button').onclick = videoSearch
      if (current.synced) tick(current)
    }
  })
  if (active()) video.handle = handle
  else handle?.destroy()
}

function updateHeart(s) {
  const saved = readFavourites().some(item=>item.videoId === s.video.videoId && item.song.id === s.id)
  $('#favourite').disabled = !s.video.ready && !saved
  $('#favourite').setAttribute('aria-pressed',String(saved))
  $('#favourite').setAttribute('aria-label',saved ? 'Remove from favourites' : 'Add to favourites')
  $('#favourite span').textContent = saved ? 'Saved' : 'Save'
}

function storePair(s) {
  saveFavourite({song:s,videoId:s.video.videoId,offset:s.video.offset,matched:true})
  $('#query').value = ''
  searchVersion++
}

function toggleFavourite() {
  if (checkVideoChange()) return
  const s = current
  const prior = readFavourites().find(entry=>entry.videoId === s.video.videoId)
  try {
    if (prior?.song.id === s.id) removeFavourite(prior.videoId)
    else if (!prior || confirm('Replace the lyric sheet and timing saved for this video?')) storePair(s)
    updateHeart(s)
  } catch { $('#video-status').textContent = 'Could not update favourites. Check your browser storage.' }
}

function offsetLabel(value) {
  return (value > 0 ? '+' : '')+Number(value.toFixed(2))+' sec'
}
function calibrate(s,offset) {
  if (s !== current || checkVideoChange()) return
  s.video.offset = offset
  refreshJumps(s)
  s.cache.offset = offset
  save('history',history)
  tick(s,false)
  if (readFavourites().some(entry=>entry.videoId === s.video.videoId && entry.song.id === s.id)) {
    try { storePair(s) }
    catch { $('#video-status').textContent = 'Timing changed for this session only. Check your browser storage.' }
  }
}

function checkVideoChange() {
  const player = current?.video
  const id = player?.ready && player.handle.videoId()
  if (!id || id === player.videoId) return false
  openVideo(id,current.matches,true)
  return true
}

async function openVideo(videoId,matches,keepPlayer=false) {
  const s = beginReader(keepPlayer)
  s.matches = matches
  if (keepPlayer) Object.assign(s.video,{videoId,offset:0,info:null})
  else attachVideo(s,videoId)
  const saved = readFavourites().find(item=>item.videoId === videoId)
  if (saved?.matched) {
    s.video.offset = saved.offset
    return openSong(s,saved.song.id)
  }
  const linked = history.find(entry=>entry.videoId === videoId && entry.linked && entry.song)
  if (linked) {
    s.video.offset = linked.offset
    return openSong(s,linked.song.id)
  }
  try {
    const {video} = await api('video',{videoId},s.abort.signal)
    if (s !== current || checkVideoChange()) return
    s.video.info = video
    const {song,options,aliases,throttled} = await findRecordings(video,(path,args)=>{
      if (path === 'match') $('#track').textContent = 'Checking recording length…'
      if (path === 'aliases') $('#track').textContent = 'Checking artist names…'
      return api(path+'?'+params(args),null,s.abort.signal)
    },s.abort.signal)
    if (s !== current || checkVideoChange()) return
    s.options = options
    s.aliases = aliases
    s.throttled = throttled
    if (!song) return lyricPicker(s,options)
    if (saved?.song.id === song.id) s.video.offset = saved.offset
    await openSong(s,song.id)
  } catch (e) {
    if (s === current) lyricPicker(s,[],e.message)
  }
}

function lyricPicker(s,options=s.options ?? [],problem='') {
  const preferTimed = Boolean(s.id && !s.synced)
  const sorted = records=>preferTimed ? [...records].sort((a,b)=>Number(b.synced)-Number(a.synced)) : records
  const info = s.video.info
  if (!s.id && info) {
    const {videoId,title,channel} = info
    history = [{videoId,video:{title,channel}},...history.filter(item=>item.videoId !== videoId)].slice(0,5)
    save('history',history)
    if (s.video.ready) $('#video-status').textContent = ''
  }
  const title = info ? recordingHint(info).q : s.title ?? ''
  const hint = info?.duration ? 'Video · '+time(info.duration) : 'Select the matching recording'
  const form = `<section id="lyric-picker">
    <form class="field" role="search">${icon('search')}
      <input type="search" value="${esc(title)}" maxlength="200" placeholder="Song title or artist" aria-label="Find lyrics" required enterkeyhint="search">
      <button class="go" aria-label="Search lyrics">${icon('next')}</button>
    </form>
    <p role="status"></p><div class="recordings"></div></section>`
  if (s.id) sheet('Change lyrics',form)
  else {
    $('#track').textContent = info?.title || 'Choose lyrics'
    $('#lines').innerHTML = form
    $('#lines').scrollTop = 0
  }
  const picker = $(s.id ? '#detail #lyric-picker' : '#lines #lyric-picker')
  const status = picker.querySelector('[role=status]')
  const results = picker.querySelector('.recordings')
  const input = picker.querySelector('input')
  function render(options,query) {
    results.replaceChildren()
    status.textContent = options.length ? hint+' · Choose lyrics' : 'No exact match. Try a different song title or add the artist.'
    if (preferTimed && !options.some(song=>song.synced)) status.textContent = 'No timed version found. Try another title or artist.'
    if (!s.id && info?.description?.trim()) {
      const description = document.createElement('details')
      description.className = 'video-description'
      description.open = !options.length
      description.innerHTML = `<summary>YouTube description</summary>
        <a href="https://www.youtube.com/watch?v=${encodeURIComponent(info.videoId)}" target="_blank" rel="noopener noreferrer">${esc(info.channel)} · Open on YouTube ↗</a>
        <div dir="auto"></div>`
      description.querySelector('div').textContent = info.description
      results.append(description)
      if (!options.length) status.textContent = 'No matching lyric sheet. The description is read-only and has no line sync.'
    }
    for (const song of sorted(options)) {
      const row = document.createElement('button')
      row.className = 'song'
      row.innerHTML = `<span class="song-name"><strong>${esc(song.title)}</strong>
        <small>${esc(song.artist)} · ${time(song.duration)}${song.album ? ' · '+esc(song.album) : ''}</small></span>
        <span class="type">${song.synced?'Timed':'Plain'}</span>${icon('next')}`
      row.onclick = () => {
        if (s !== current || checkVideoChange()) return
        const saved = readFavourites().find(item=>item.videoId === s.video.videoId)
        const next = beginReader(true)
        next.options = options
        next.aliases = s.aliases
        next.video.offset = song.id === s.id ? s.video.offset : saved?.song.id === song.id ? saved.offset : 0
        openSong(next,song.id)
      }
      results.append(row)
    }
    offerLyricSearch(results,query)
  }
  const artists = [...new Set([info && recordingHint(info).artist,s.artist,...(s.aliases ?? [])].filter(Boolean))]
  const query = [title,artists[0]].filter(Boolean).join(' ')
  render(options,query)
  const formElement = picker.querySelector('form')
  const button = formElement.querySelector('button')
  let pending
  async function checkTitles(q,original,signal) {
    if (s.throttled) return
    const previous = status.textContent
    status.textContent = 'Checking other spellings…'
    try {
      const video = q===title ? info : null
      const {results:extra,releaseTitle} = await trySpellings(q,artists,video,signal)
      if (signal.aborted || s!==current || !picker.isConnected) return
      const added = extra.filter(song=>!original.some(row=>row.id===song.id))
      if (added.length) {
        const combined = [...added,...original]
        if (video) s.options = combined
        render(combined,video ? query : q)
        status.textContent = hint+' · Check the recording before choosing lyrics.'
      } else status.textContent = previous
      if (releaseTitle) status.textContent += ' Also searched LRCLIB for '+releaseTitle+' (via TuneCore).'
    } catch {
      if (!signal.aborted) status.textContent = previous+' Could not check other spellings.'
    }
  }
  async function lookup(q,initial) {
    if (!q) return
    pending?.abort()
    const controller = pending = new AbortController()
    const signal = AbortSignal.any([s.abort.signal,controller.signal])
    try {
      if (initial) return await checkTitles(q,initial,signal)
      button.disabled = true
      results.replaceChildren()
      status.textContent = 'Searching lyrics…'
      const songs = await searchLyrics(q,signal,artists)
      if (signal.aborted || !picker.isConnected) return
      render(songs,q)
      if (!songs.length || (preferTimed && !songs.some(song=>song.synced))) await checkTitles(q,songs,signal)
    } catch(e) {
      if (!signal.aborted) status.textContent = e.message
    } finally {
      if (pending===controller) {
        button.disabled = false
        pending = null
      }
    }
  }
  input.oninput = () => {
    if (!pending) return
    pending.abort()
    status.textContent = ''
    button.disabled = false
  }
  formElement.onsubmit = event => {
    event.preventDefault()
    input.blur()
    if (!button.disabled) lookup(cleanTitle(input.value.trim()))
  }
  if (problem) status.textContent = problem+' Try searching for the song title.'
  if (preferTimed && title && !options.some(song=>song.synced)) formElement.requestSubmit()
  else if (!s.id && !problem && info) lookup(title,options)
}
