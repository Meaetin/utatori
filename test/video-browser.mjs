import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import test from 'node:test'
import { devices, webkit } from 'playwright'

const song = {
  id: 21024502, title: '夏の旅', artist: 'Demo Duo', album: 'Sample', duration: 90, synced: true,
  lines: [{ text: '夏が来た', time: 0 }, { text: '海に行こう', time: 15 }, { text: '波の音', time: 40 }],
}
const video = {
  videoId: 'a1B2-c3D_4e', title: 'Demo Duo – 夏の旅', channel: 'Demo Duo',
  thumbnail: 'https://i.ytimg.com/vi/a1B2-c3D_4e/mqdefault.jpg',
}
const suggestion = { videoId: 'j5K6-v7W_8x', title: 'Other Artist – 冬の星', channel: 'Other Artist', description:'Credits from uploader\n\n雪の道 <img src=x> & more' }
const localized = {videoId:'Qe12rTY8LmB', title:'Summer Trip',channel:'Demo Duo - Topic',duration:90,
  description:'Streaming\n🔗https://linkco.re/abcd1234'}
const official = {
  videoId: 'p4L7vJ6z_9b', title: 'ヨルシカ - 千鳥（OFFICIAL VIDEO）',
  channel: 'ヨルシカ / n-buna Official', duration: 251,
}
const exact = { id: 123, title: '千鳥', artist: 'ヨルシカ', album: 'Sample', duration: 251, synced: true }
const sampleLine = { text: 'そらをとぶ', time: 0 }
const note = {
  phrase: '行こう', reading: 'いこう', meaning: 'Let’s go', literal: 'shall go',
  grammar: 'The volitional form invites someone to join you.',
  sentence: song.lines[1].text, translation: 'Let’s go to the sea',
  words: [{ text: '行こう', reading: 'いこう', meaning: 'let’s go' }],
  example: { parts: [{ text: '駅', reading: 'えき' }, { text: 'に行こう' }], english: 'Let’s go to the station.' },
}

// Run in the page via the intercepted API script so the real loader and CSP are exercised.
function installYouTube() {
  window.YT = {
    Player: class {
      constructor(mount, options) {
        this.frame = document.createElement('iframe')
        this.frame.title = 'Demo Duo – 夏の旅'
        this.frame.width = options.width
        this.frame.height = options.height
        this.frame.src = 'https://www.youtube.com/embed/' + options.videoId
        this.videoId = options.videoId
        this.events = options.events
        this.seconds = 0
        this.state = -1
        this.frame.onload = () => {
          this.events.onReady({ target: this })
          window.mockVideo = this
        }
        mount.replaceWith(this.frame)
      }
      move(seconds, state) {
        this.seconds = seconds
        if (state === undefined) return
        this.state = state
        this.events.onStateChange({ target: this, data: state })
      }
      getPlayerState() { return this.state }
      getCurrentTime() { return this.seconds }
      getDuration() { return this.duration ?? 97 }
      getVideoUrl() { return 'https://www.youtube.com/watch?v=' + this.videoId + '&t=' + this.seconds }
      getIframe() { return this.frame }
      seekTo(seconds) { this.move(seconds, this.state === 2 ? 2 : 1) }
      destroy() {
        this.frame.remove()
        window.mockVideo = null
      }
    },
  }
  window.onYouTubeIframeAPIReady()
}

test('iPhone WebKit follows YouTube, studies below the player and restores calibrated favourites', { timeout: 60000 }, async t => {
  const passphrase = crypto.randomUUID()
  const server = spawn(process.execPath, ['scripts/local.js'], {
    cwd: new URL('../', import.meta.url), env: { ...process.env, PORT: '0', PASSPHRASE: passphrase },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => server.kill())
  const [ready] = await once(server.stdout, 'data')
  const origin = ready.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
  assert.ok(origin)
  const browser = await webkit.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ ...devices['iPhone 15'], reducedMotion: 'reduce' })
  page.setDefaultTimeout(8000)
  const errors = []
  const searches = []
  const lookups = []
  const lyricQueries = []
  const matches = []
  const metadata = Promise.withResolvers()
  const exactResponse = Promise.withResolvers()
  t.after(() => metadata.resolve())
  t.after(() => exactResponse.resolve())
  let plain = false
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', res => {
    if (!res.ok()) errors.push(new URL(res.url()).pathname + ' ' + res.status())
  })
  await page.route('**/*', route => {
    const request = route.request()
    const { href, origin: host, pathname, searchParams } = new URL(request.url())
    if (href === 'https://www.youtube.com/iframe_api') {
      return route.fulfill({ contentType: 'text/javascript', body: '(' + installYouTube.toString() + ')()' })
    }
    if ([video,official].some(item=>href === 'https://www.youtube.com/embed/' + item.videoId)) {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>Video</body>' })
    }
    if (href === video.thumbnail || (host === origin && pathname === '/api/cover')) {
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>' })
    }
    if (host === origin) {
      if (pathname === '/api/youtube') {
        searches.push({ method: request.method(), body: request.postDataJSON() })
        return route.fulfill({ json: { videos: [video] } })
      }
      if (pathname === '/api/video' && request.method() === 'POST') {
        const { videoId } = request.postDataJSON()
        lookups.push(videoId)
        if (videoId === suggestion.videoId) {
          return metadata.promise.then(() => route.fulfill({ json: { video: { ...suggestion, duration: 131 } } }))
        }
        if (videoId === official.videoId) return route.fulfill({ json: { video: official } })
        if (videoId === localized.videoId) return route.fulfill({json:{video:localized}})
        if (videoId === video.videoId) return route.fulfill({ json: { video: { ...video, duration: 90 } } })
      }
      if (pathname === '/api/search' && request.method() === 'GET') {
        const q = searchParams.get('q')
        lyricQueries.push(q)
        const results = q?.includes(song.title) ? [{ ...song, synced: !plain }] : []
        return route.fulfill({ json: { results } })
      }
      if (pathname === '/api/aliases') return route.fulfill({json:{aliases:[]}})
      if (pathname === '/api/tunecore') {
        assert.deepEqual(Object.fromEntries(searchParams),{release:'abcd1234',q:'Summer Trip',artist:'Demo Duo'})
        return route.fulfill({json:{titles:[{title:song.title,artist:song.artist},{title:localized.title,artist:song.artist}]}})
      }
      if (pathname === '/api/match' && request.method() === 'GET') {
        const q = searchParams.get('q')
        const artist = searchParams.get('artist')
        const duration = Number(searchParams.get('duration'))
        matches.push({ q, artist, duration })
        if (q === exact.title && artist === exact.artist && duration === exact.duration) {
          return exactResponse.promise.then(() => route.fulfill({ json: { results: [exact] } }))
        }
        return route.fulfill({ json: { results: [] } })
      }
      if (pathname === '/api/song' && request.method() === 'GET' && searchParams.get('id') === String(exact.id)) {
        return route.fulfill({ json: { ...exact, lines: [sampleLine] } })
      }
      if (pathname === '/api/song' && request.method() === 'GET' && searchParams.get('id') === String(song.id)) return route.fulfill({ json: plain ?
        {...song,synced:false,lines:song.lines.map(({text})=>({text,time:null}))} : song })
      if (pathname === '/api/study') return route.fulfill({ json: note })
      if (pathname === '/api/translate') {
        if (request.postDataJSON().lines.includes(sampleLine.text)) {
          return route.fulfill({ json: { lines: [{ english: 'Fly through the sky', parts: [{ text: sampleLine.text }] }] } })
        }
        const english = ['Summer is here', note.translation, 'The sound of waves']
        const lines = song.lines.map(({ text }, i) => ({ english: english[i], parts: [{ text }] }))
        return route.fulfill({ json: { lines } })
      }
      if (!pathname.startsWith('/api/') || ['/api/session', '/api/login'].includes(pathname)) return route.continue()
    }
    errors.push('Unexpected request to ' + host + pathname)
    return route.abort()
  })

  const el = selector => page.locator(selector)
  const tap = selector => el(selector).tap()
  const active = index => el('[data-line="' + index + '"][aria-current="true"]').waitFor({state:"attached"})
  const move = (seconds, state) => page.evaluate(([position, code]) => window.mockVideo.move(position, code), [seconds, state])
  const switchVideo = next => page.evaluate(({ videoId, title, duration }) => {
    // YouTube can change the current item without replacing the iframe or its playing state.
    window.mockVideo.videoId = videoId
    window.mockVideo.duration = duration
    window.mockVideo.frame.title = title
    window.mockVideo.move(1)
  }, next)
  async function assertLyricsCleared() {
    await el('#lines .line').first().waitFor({ state: 'detached' })
    assert.equal(await el('#clock').isVisible(), false)
    assert.equal(await el('#sheet').isVisible(), false)
    assert.equal(await el('#lines').getByText(note.translation).count(), 0)
  }
  const frame = el('#reader.video #video-stage iframe')
  async function playerReady(expected = video) {
    await frame.waitFor()
    await page.waitForFunction(() => Boolean(window.mockVideo))
    assert.equal(await frame.getAttribute('src'), 'https://www.youtube.com/embed/' + expected.videoId)
    const box = await frame.boundingBox()
    assert.ok(box.width >= 200 && box.height >= 200, 'Embedded video must be at least 200 × 200')
    assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height)
    assert.equal(await page.evaluate(() => window.mockVideo.state), -1, 'Video must wait for user playback')
  }

  await page.goto(origin)
  await el('#key').fill(passphrase)
  await tap('#enter')
  await el('#query').fill(song.title)
  await tap('#search .go')
  await tap('.video-result:visible')
  await playerReady()
  await el('#lines').getByText(note.translation).waitFor()
  assert.deepEqual(searches, [{ method: 'POST', body: { q: song.title } }])
  assert.deepEqual(lookups, [video.videoId])
  assert.ok(lyricQueries.some(q => q?.includes(song.title)))
  await tap('[data-line="2"] .jump-line')
  await active(2)
  assert.equal(await page.evaluate(() => window.mockVideo.seconds),40)
  assert.equal(await el('#sheet').isVisible(),false)
  await move(1, 1)
  await active(0)
  await move(17)
  await active(1)
  await move(45, 2)
  await active(2)
  await move(22, 3)
  await move(22, 2)
  await active(1)
  await tap('[data-line="0"] .jump-line')
  await active(0)
  assert.deepEqual(await page.evaluate(() => [window.mockVideo.seconds,window.mockVideo.state]),[0,2])
  await move(22, 2)
  await active(1)

  await tap('[data-line="1"] span[data-char="2"]')
  await el('#sheet .phrase').waitFor()
  const playerBox = await frame.boundingBox()
  const studyBox = await el('#sheet').boundingBox()
  assert.ok(playerBox && studyBox && playerBox.y + playerBox.height <= studyBox.y + 1,
    'Study should leave the entire video visible')
  assert.equal(await page.evaluate(() => window.mockVideo.state), 2)
  await move(42, 1)
  await active(2)
  assert.equal(await el('#sheet .phrase').textContent(), note.phrase)

  // Hold the next metadata response to prove stale lyrics disappear before lookup finishes.
  await switchVideo(suggestion)
  await assertLyricsCleared()
  const missingLyrics = page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname === '/api/search' && url.searchParams.get('q')?.includes('冬の星')
  })
  metadata.resolve()
  await missingLyrics
  await el('#lyric-picker').waitFor()
  const description = el('#lyric-picker .video-description div')
  await description.waitFor()
  assert.equal(await description.textContent(),suggestion.description)
  assert.equal(await description.locator('img').count(),0)
  assert.equal(await page.evaluate(()=>localStorage.getItem('song:history').includes('Credits from uploader')),false)
  const links = el('#lyric-picker .lyric-links a')
  assert.equal(await links.count(),2)
  const query = new URL(await links.last().getAttribute('href')).searchParams.get('q')
  assert.equal(query,'site:s.awa.fm/track/ 冬の星 Other Artist')
  assert.ok(lookups.includes(suggestion.videoId))
  assert.ok(matches.some(match => match.q === '冬の星'))
  await assertLyricsCleared()
  assert.equal(await frame.isVisible(), true)
  await switchVideo(localized)
  await el('#lyric-picker [role=status]').filter({hasText:'TuneCore'}).waitFor()
  assert.equal(await el('#lyric-picker .song').count(),1)
  assert.equal(await el('.jump-line').count(),0)
  await tap('#lyric-picker .song')
  await el('#lines').getByText(note.translation).waitFor()
  assert.equal(await page.evaluate(()=>window.mockVideo.videoId),localized.videoId)
  assert.equal(await el('.jump-line').count(),3)
  await switchVideo(video)
  await el('#lines').getByText(note.translation).waitFor()
  await active(0)
  await el('#lyric-picker').waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.mockVideo.state), 1)

  // A public search miss can still have an exact match by title, artist and duration.
  const fallback = page.waitForRequest(request => {
    const url = new URL(request.url())
    return url.pathname === '/api/match' && url.searchParams.get('q') === exact.title &&
      url.searchParams.get('artist') === exact.artist && url.searchParams.get('duration') === '251'
  })
  await switchVideo(official)
  await fallback
  assert.ok(lyricQueries.some(q => q?.includes(exact.title)), 'Try search before an exact lookup')
  assert.ok(!matches.some(match => match.q === song.title), 'Confident search matches skip the fallback')
  await assertLyricsCleared()
  exactResponse.resolve()
  await el('#lines').getByText('Fly through the sky').waitFor()
  await active(0)
  assert.equal(await el('#track h2').textContent(), exact.title)
  assert.equal(await el('#lines').getByText(note.translation).count(), 0)
  assert.equal(await el('#lyric-picker').isVisible(), false)
  await switchVideo(video)
  await el('#lines').getByText(note.translation).waitFor()
  await active(0)
  assert.equal(await el('#lines').getByText('Fly through the sky').count(), 0)

  // This cut has a seven-second intro. The line at 0:15 starts at 0:22 in the video.
  await move(22, 2)
  await active(1)
  await tap('#favourite')
  await el('#favourite[aria-pressed="true"]').waitFor()
  await tap('#sync')
  await tap('#picks [data-id="1"]')
  await el('#sheet').waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.mockVideo.seconds), 22, 'Calibration must leave the video in place')
  assert.equal(await el('[data-line="2"] .jump-line').getAttribute('aria-label'),'Jump to 0:47')
  await tap('[data-line="2"] .jump-line')
  await active(2)
  assert.equal(await page.evaluate(() => window.mockVideo.seconds),47)
  assert.equal(await el('#follow').isDisabled(),true)
  await move(45, 1)
  await active(1)
  await move(48)
  await active(2)
  await tap('#youtube')
  await el('#sheet .video-result').waitFor()
  assert.equal(searches.length,1,'Changing video reuses the last results')
  await tap('#sheet button.round')
  await tap('#back')
  await el('#favourites .song').waitFor()
  assert.equal(await page.evaluate(() => window.mockVideo), null)
  await page.reload()
  await tap('#favourites .song')
  await playerReady()
  await el('#favourite[aria-pressed="true"]').waitFor()
  await move(45, 1)
  await active(1)
  await move(48)
  await active(2)
  await page.setViewportSize({width:375,height:547})
  await tap('#sync')
  const highlighted = await el('#picks .on').boundingBox()
  const list = await el('#picks').boundingBox()
  assert.ok(highlighted.y >= list.y - 1 && highlighted.y + highlighted.height <= list.y + list.height + 1)
  assert.ok(highlighted.y + highlighted.height <= 547)
  await tap('#sheet button.round')
  await tap('#favourite')
  await el('#favourite[aria-pressed="false"]').waitFor()
  // A standalone lyric visit must not replace the video paired to the same sheet.
  await tap('#sync')
  await tap('#plus')
  await tap('#sheet button.round')
  await tap('#back')
  await tap('#lyrics-only')
  await el('#query').fill(song.title)
  await tap('#search .go')
  await tap('#results .song')
  await el('#reader:not(.video) #run').waitFor()
  assert.equal(await el('.jump-line').count(),3)
  await tap('[data-line="1"] .jump-line')
  assert.equal(await el('#bar').inputValue(),'15')
  assert.equal(await frame.count(),0)
  await tap('#back')
  await tap('#lyrics-only')
  await page.reload()
  const recent = el('#results .song').filter({hasText:song.title})
  await tap('#results .read-only')
  await el('#reader:not(.video) #run').waitFor()
  assert.equal(await frame.count(),0)
  await tap('#back')
  const lookupCount = lookups.length
  await recent.filter({hasText:localized.videoId}).waitFor()
  await recent.filter({hasText:video.videoId}).tap()
  await playerReady()
  await el('#lines').getByText(note.translation).waitFor()
  assert.equal(await el('#favourite').getAttribute('aria-pressed'),'false')
  assert.equal(lookups.length,lookupCount,'Recently opened should restore the exact pair without re-matching')
  await move(45,1)
  await active(1)
  await move(46)
  await active(2)
  await tap('#youtube')
  await tap('#detach')
  await el('#reader:not(.video) #run').waitFor()
  assert.equal(await el('#video-stage iframe').count(), 0)
  assert.equal(await page.evaluate(() => window.mockVideo), null)
  await tap('#back')
  assert.equal(await el('#favourites').isVisible(),false)
  plain = true
  await el('#query').fill('https://www.youtube.com.evil.example/watch?v='+video.videoId)
  await tap('#search .go')
  await page.getByText(/single video/).waitFor()
  await el('#query').fill('https://youtu.be/'+video.videoId+'?si=unused')
  await tap('#search .go')
  await playerReady()
  await el('#lines').getByText(note.translation).waitFor()
  assert.equal(searches.length,1,'A share link should not consume search quota')
  await move(48,1)
  assert.equal(await el('#clock').isVisible(),false)
  assert.equal(await el('.jump-line').count(),0)
  assert.equal(await el('#change-lyrics').textContent(),'Find timed lyrics')
  await tap('#change-lyrics')
  await el('#lyric-picker .song').first().waitFor()
  await page.getByText(/No timed version/).waitFor()
  await tap('#sheet .round')
  assert.equal(await el('[aria-current]').count(),0)
  await page.evaluate(()=>window.mockVideo.events.onError({data:150}))
  await el('#video-status button').waitFor()
  assert.equal(await el('#favourite').isDisabled(),true)
  assert.equal(await frame.count(),0)
  await tap('#video-status button')
  await tap('#detach')
  await el('#reader:not(.video)').waitFor()
  assert.equal(await el('#clock').isVisible(),false)
  await tap('#back')
  plain = false
  // A favourite from the sheet-first reader may have inherited a different recording.
  await page.evaluate(({videoId,song})=>{
    localStorage.setItem('song:favourites',JSON.stringify([{
      videoId, song:{...song,id:15,title:'Wrong recording'}, offset:40,
    }]))
  },{videoId:video.videoId,song})
  await page.reload()
  await tap('#favourites .song')
  await playerReady()
  await el('#lines').getByText(note.translation).waitFor()
  await move(1,1)
  await active(0)
  assert.equal(await el('#track h2').textContent(),song.title)
  assert.equal(await el('#favourite').getAttribute('aria-pressed'),'false')
  await tap('#change-lyrics')
  await tap('#lyric-picker .song')
  await el('#lines').getByText(note.translation).waitFor()
  assert.equal(await page.evaluate(()=>window.mockVideo.seconds),1)
  page.once('dialog',dialog=>dialog.accept())
  await tap('#favourite')
  await el('#favourite[aria-pressed=true]').waitFor()
  const saved = await page.evaluate(()=>JSON.parse(localStorage.getItem('song:favourites')))
  assert.equal(saved[0].song.id,song.id)
  assert.equal(saved[0].offset,0)
  assert.equal(saved[0].matched,true)

  // A manual choice for a second video must supersede its own automatic match only.
  await switchVideo(official)
  await el('#lines').getByText('Fly through the sky').waitFor()
  await tap('#change-lyrics')
  await el('#lyric-picker input').fill(song.title)
  await tap('#lyric-picker .go')
  await el('#lyric-picker .song').filter({hasText:song.title}).tap()
  await el('#lines').getByText(note.translation).waitFor()
  await tap('#back')
  await recent.filter({hasText:video.videoId}).waitFor()
  assert.equal(await el('#results .song').filter({hasText:exact.title}).count(),0)
  await recent.filter({hasText:official.videoId}).tap()
  await playerReady(official)
  await el('#lines').getByText(note.translation).waitFor()
  await tap('#back')
  await tap('#clear')
  assert.equal(await page.evaluate(()=>localStorage.getItem('song:history')),'[]')
  assert.equal(await el('#favourites .song').count(),1)

  // History written before video IDs were saved can recover an exact favourite.
  await page.evaluate(({song,videoId})=>{
    localStorage.setItem('song:history',JSON.stringify([{song}]))
    localStorage.setItem('song:favourites',JSON.stringify([{song,videoId,offset:2,matched:true}]))
  },{song,videoId:video.videoId})
  await page.reload()
  await recent.filter({hasText:'YouTube'}).tap()
  await playerReady()
  await el('[data-line="1"] .jump-line:enabled').waitFor()
  assert.equal(await el('[data-line="1"] .jump-line span').textContent(),'0:13')
  await tap('[data-line="1"] .jump-line')
  assert.equal(await page.evaluate(()=>window.mockVideo.seconds),13)
  await tap('#back')
  await page.evaluate(({song})=>{
    localStorage.setItem('song:history',JSON.stringify([{song}]))
    localStorage.removeItem('song:favourites')
  },{song})
  await page.reload()
  const metadataCalls = lookups.length
  await recent.filter({hasText:'Choose video'}).tap()
  await el('#video-results .video-result').waitFor()
  assert.equal(searches.at(-1).body.q,'Demo Duo 夏の旅')
  await tap('#video-results .video-result')
  await playerReady()
  await el('[data-line="1"] .jump-line:enabled').waitFor()
  await tap('#back')
  await page.reload()
  await recent.first().waitFor()
  assert.equal(lookups.length,metadataCalls,'Selecting a video must preserve the existing lyric sheet without re-matching')
  assert.equal(await recent.count(),1,'Pairing an older entry should replace its orphan row')
  await recent.filter({hasText:'YouTube'}).tap()
  await playerReady()
  await el('[data-line="1"] .jump-line:enabled').waitFor()
  await tap('#back')
  await page.evaluate(({song})=>{
    localStorage.setItem('song:history',JSON.stringify([{song,videoId:null}]))
  },{song})
  await page.reload()
  await recent.first().tap()
  await el('#video-results .video-result').waitFor()
  await el('#video-query').fill('https://youtu.be/'+official.videoId)
  await tap('#video-search .go')
  await playerReady(official)
  await el('#lines').getByText(note.translation).waitFor()
  assert.equal(lookups.length,metadataCalls)
  await tap('#back')
  await page.reload()
  await recent.first().waitFor()
  assert.equal(await recent.count(),1)
  await page.route(origin+'/api/song?*',route=>route.fulfill({json:{
    ...song,lines:[{text:'風',time:5},{text:'♪',time:12},{text:'夜'.repeat(201),time:31}],
  }}))
  await recent.filter({hasText:'YouTube'}).tap()
  await playerReady(official)
  await el('#lines .jump-line:enabled').first().waitFor()
  assert.equal(await el('#lines .lyric-word').count(),0)
  for (const [index,seconds] of [5,12,31].entries()) {
    await tap('[data-line="'+index+'"] .jump-line')
    assert.equal(await page.evaluate(()=>window.mockVideo.seconds),seconds)
    assert.equal(await el('#sheet').isVisible(),false)
  }
  assert.deepEqual(errors, [])
})
