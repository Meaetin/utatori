import test from 'node:test'
import assert from 'node:assert/strict'
import { catalog } from '../worker/catalog.js'

const request = path => catalog(new Request('https://example.test/api/' + path))
const song = {
  id: 21024502, trackName: 'マルボロ - Marlboro', artistName: 'tuki.', albumName: '15',
  duration: 233, hasSyncedLyrics: true, hasPlainLyrics: true,
}

test('search prioritizes the studio track and removes duplicate uploads and instrumentals', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([
    { ...song, id: 1, duration: 238, albumName: 'Live' },
    { ...song, id: 2, duration: 200, hasSyncedLyrics: false },
    { ...song, id: 3, instrumental: true, albumName: 'Instrumentals' },
    { ...song, id: 4, albumName: 'Compilation' },
    song,
  ]))
  const { results } = await (await request('search?q=Marlboro')).json()
  assert.deepEqual(results.map(s => s.id), [song.id, 1])
  assert.deepEqual(results[0], {
    id: song.id, title: song.trackName, artist: 'tuki.', album: '15', duration: 233, synced: true,
  })
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(new URL(url).searchParams.get('q'), 'マルボロ')
  assert.match(options.headers['User-Agent'], /example.test/)
})

test('search favors the native Japanese spelling when querying a romanized title', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([
    { ...song, id: 1, trackName: 'Hana' },
    { ...song, id: 2, trackName: '花 - Hana' },
  ]))
  const data = await (await request('search?q=Hana')).json()
  assert.equal(data.results[0].id, 2)
})

test('artist matching uses structured fields and duration tolerance preserves untimed tracks', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([
    { ...song, duration: 231, hasSyncedLyrics: false },
    { ...song, id: 1, duration: 235.01 },
  ]))
  const { results } = await (await request('search?q=マルボロ&artist=tuki.&duration=233')).json()
  const { searchParams } = new URL(fetch.mock.calls[0].arguments[0])
  assert.equal(searchParams.get('track_name'), 'マルボロ')
  assert.equal(searchParams.get('artist_name'), 'tuki.')
  assert.equal(results.length, 1)
  assert.equal(results[0].synced, false)
})

test('song uses sorted LRC seconds, repeated timestamps, offsets and text without inline timing', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    ...song,
    syncedLyrics: '[ar:Demo]\n[offset:+100]\n[00:03.4][01:05.005]Two\r\n[00:02.00]<00:02.001>One\n[00:08.00]',
  }))
  const result = await (await request('song?id=21024502')).json()
  assert.equal(result.synced, true)
  assert.deepEqual(result.lines, [
    { time: 1.9, text: 'One' }, { time: 3.3, text: 'Two' }, { time: 64.905, text: 'Two' },
  ])
})

test('a record without usable timestamps provides text for manual scrolling', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    ...song, syncedLyrics: '[00:00.00]\n', plainLyrics: '  One\n\nTwo\n',
  }))
  const data = await (await request('song?id=4')).json()
  assert.equal(data.synced, false)
  assert.deepEqual(data.lines, [{ time: null, text: 'One' }, { time: null, text: 'Two' }])
})

test('invalid requests are rejected before any remote lookup', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.error())
  for (const path of ['search?q=%20', 'song?id=3%2F4', 'song?id=-2', 'cover?artist=Test']) {
    const response = await request(path)
    assert.equal(response.status, 400)
    assert.ok((await response.json()).error)
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('service errors preserve retry instructions and empty records report missing lyrics', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, {
    status: 429, headers: { 'Retry-After': '27' },
  }))
  const busy = await request('search?q=Test')
  assert.equal(busy.status, 429)
  assert.equal(busy.headers.get('Retry-After'), '27')
  fetch.mock.mockImplementation(async () => Response.json({ ...song, instrumental: true }))
  assert.equal((await request('song?id=7')).status, 404)
})

test('cover uses the exact official digital release, never a URL from request parameters', async t => {
  const id = '00000000-0000-0000-0000-000000000001'
  const release = { title: 'Sample', status: 'Official', 'artist-credit': [{ name: 'Example' }] }
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('musicbrainz.org')) return Response.json({ releases: [
      { ...release, id: 'other', media: [{ format: 'CD' }] },
      { ...release, id, media: [{ format: 'Digital Media' }] },
    ] })
    return new Response(Uint8Array.of(1, 2, 3), { headers: { 'Content-Type': 'image/jpeg' } })
  })
  const image = await request('cover?artist=Example&album=Sample&title=https://example.com')
  assert.equal(fetch.mock.calls[1].arguments[0], 'https://coverartarchive.org/release/' + id + '/front-250')
  assert.equal(image.headers.get('Content-Type'), 'image/jpeg')
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), Uint8Array.of(1, 2, 3))
})

test('an unavailable image never proxies an HTML response', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('no image'))
  const response = await request('cover?artist=tuki.&album=15')
  assert.equal(response.status, 404)
  assert.ok((await response.json()).error)
})

test('cover retries a transient connection failure once', async t => {
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    if (++requests === 1) throw new TypeError('fetch failed')
    return new Response(Uint8Array.of(1), { headers: { 'Content-Type': 'image/jpeg' } })
  })
  const response = await request('cover?artist=tuki.&album=15')
  assert.equal(response.status, 200)
  assert.equal(requests, 2)
})

const matchPath = 'match?q=マルボロ&artist=tuki.&duration=233'

test('metadata match uses LRCLIB /get with duration and returns only searchable fields', async t => {
  const lookup = t.mock.method(globalThis, 'fetch', async () => Response.json({
    ...song, hasSyncedLyrics: false, syncedLyrics: '[00:04.0]First line', duration: 231.25,
  }))
  const response = await request('match?q=%20A%26B%20&artist=歌手%2BOne&duration=233.25&url=https://example.org')
  assert.deepEqual(await response.json(), { results: [{
    id: song.id, title: song.trackName, artist: song.artistName, album: song.albumName, duration: 231, synced: true,
  }] })
  const [address, init] = lookup.mock.calls[0].arguments
  const url = new URL(address)
  assert.equal(url.origin + url.pathname, 'https://lrclib.net/api/get')
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    track_name: 'A&B', artist_name: '歌手+One', duration: '233.25',
  })
  assert.equal(init.redirect, 'manual')
  assert.match(init.headers['User-Agent'], /UtaTori/)
})

test('metadata match recognizes plain text when LRC has no timed words', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    ...song, albumName: null, syncedLyrics: '[00:00.00]', plainLyrics: 'Plain text',
  }))
  const { results } = await (await request(matchPath)).json()
  assert.equal(results.length, 1)
  assert.equal(results[0].synced, false)
  assert.equal(results[0].album, '')
})

test('metadata match returns no candidates for missing, malformed or unsuitable records', async t => {
  let response
  t.mock.method(globalThis, 'fetch', async () => response)
  const good = { ...song, plainLyrics: 'A line' }
  for (response of [
    new Response(null, {status:404}), new Response('bad JSON'), Response.json(null),
    ...[{id:0}, {id:'42'}, {id:1.5}, {id:1e15}, {instrumental:true}, {trackName:''},
      {artistName:null}, {duration:230.99}, {duration:'233'}, {plainLyrics:' '}, {syncedLyrics:[]},
    ].map(fields => Response.json({...good,...fields})),
  ]) {
    const result = await request(matchPath)
    assert.equal(result.status, 200)
    assert.deepEqual(await result.json(), {results:[]})
  }
})

test('metadata match validates title, artist and duration without calling the service', async t => {
  const lookup = t.mock.method(globalThis, 'fetch', async () => Response.error())
  for (const query of [
    'q=a&duration=3', 'artist=b&duration=3', 'q=%20&artist=b&duration=3', 'q=a&artist=b',
    'q=' + 'x'.repeat(201) + '&artist=b&duration=3', 'q=a&artist=' + 'x'.repeat(201) + '&duration=3',
    ...['0', '3600.1', '-1', 'NaN', 'Infinity', '0x10', '3:53'].map(d => 'q=a&artist=b&duration=' + d),
  ]) assert.equal((await request('match?' + query)).status, 400)
  assert.equal(lookup.mock.callCount(), 0)
})

test('metadata match does not follow redirects and preserves rate limit status', async t => {
  const lookup = t.mock.method(globalThis, 'fetch', async () => Response.redirect('https://example.org'))
  assert.equal((await request(matchPath)).status, 502)
  assert.equal(lookup.mock.callCount(), 1)
  lookup.mock.mockImplementation(async () => new Response(null, {status:429, headers:{'Retry-After':'15'}}))
  const busy = await request(matchPath)
  assert.equal(busy.status, 429)
  assert.equal(busy.headers.get('Retry-After'), '15')
})
