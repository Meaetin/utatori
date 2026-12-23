import test from 'node:test'
import assert from 'node:assert/strict'
import { getVideo, searchVideos, YouTubeSearchError } from '../worker/youtube.js'
import worker from '../worker/index.js'

const key = crypto.randomUUID()
const videoId = 'TEST_01-xyz'
const url = 'https://i.ytimg.com/vi/' + videoId + '/mqdefault.jpg'
const item = {
  id: { videoId },
  snippet: {
    title: '雪 &amp; 星 &#39;Live&#39;', channelTitle: 'A &quot;Band&quot;',
    thumbnails: { medium: { url } }, description: 'Ignored',
  },
}

function expectedError(status) {
  return error => {
    assert.ok(error instanceof YouTubeSearchError)
    assert.equal(error.status, status)
    assert.ok(!error.message.includes(key))
    assert.ok(!error.message.includes('upstream details'))
    return true
  }
}

test('search requests embeddable videos once and returns only display fields', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({items:[item]}))
  const q = '雪 & 星 + Band'
  assert.deepEqual(await searchVideos('  ' + q + '  ', key), { videos: [
    { videoId, title: "雪 & 星 'Live'", channel: 'A "Band"', thumbnail: url },
  ] })
  assert.equal(request.mock.callCount(), 1)
  const [address, init] = request.mock.calls[0].arguments
  const target = new URL(address)
  assert.equal(target.origin + target.pathname, 'https://youtube.googleapis.com/youtube/v3/search')
  assert.deepEqual(Object.fromEntries(target.searchParams), {
    part: 'snippet', q, type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', maxResults: '50',
    fields: 'nextPageToken,items(id/videoId,snippet(title,channelTitle,thumbnails/medium/url))',
  })
  assert.equal(new Headers(init.headers).get('X-Goog-Api-Key'), key)
  assert.ok(!address.includes(key))
  assert.equal(init.redirect, 'manual')
  assert.ok(init.signal instanceof AbortSignal)
})

test('rejects invalid queries and missing credentials before spending quota', async t => {
  const request = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected request') })
  for (const q of [null, {}, '   ', 'a\nb', 'x'.repeat(201)]) {
    await assert.rejects(searchVideos(q, key), expectedError(400))
  }
  for (const secret of [undefined, ' ']) {
    await assert.rejects(searchVideos('夏', secret), expectedError(503))
  }
  for (const pageToken of [null, [], 'bad token', '', 'a\nb', 'x'.repeat(1025)]) {
    await assert.rejects(searchVideos('夏', key, pageToken), expectedError(400))
  }
  assert.equal(request.mock.callCount(), 0)
})

test('returns a full result page and waits for a second request before following the opaque token', async t => {
  const token = 'CAoQAA==+/&'
  const items = Array.from({length:51}, (_,i)=>({...item,id:{videoId:String(i).padStart(11,'0')}}))
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({items,nextPageToken:token}))
  const page = await searchVideos('夏', key)
  assert.equal(request.mock.callCount(), 1)
  assert.equal(page.videos.length, 50)
  assert.equal(page.videos.at(-1).videoId, '00000000049')
  assert.equal(page.nextPageToken, token)
  const next = await searchVideos('夏', key, page.nextPageToken)
  assert.equal(request.mock.callCount(), 2)
  const params = new URL(request.mock.calls[1].arguments[0]).searchParams
  assert.equal(params.get('q'), '夏')
  assert.equal(params.get('pageToken'), token)
  assert.equal(next.nextPageToken, undefined, 'do not offer a repeated page token')
})

test('drops malformed videos, blocks third-party thumbnails, and accepts empty results', async t => {
  const unsafe = { ...item, snippet: { ...item.snippet, thumbnails: { medium: { url: 'https://i.ytimg.com.example.test/1' } } } }
  const batches = [[null, {}, { ...item, id: { videoId: '../bad' } }, unsafe], []]
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: batches.shift() }))
  const { videos } = await searchVideos('夏', key)
  assert.equal(videos.length, 1)
  assert.equal(videos[0].thumbnail, '')
  assert.deepEqual(await searchVideos('冬', key), { videos: [] })
})

test('sanitizes upstream errors without retries or echoing keys', async t => {
  const cases = [
    [403, 'quotaExceeded', 429], [403, 'rateLimitExceeded', 429], [429, null, 429],
    [403, 'accessNotConfigured', 503], [400, 'keyInvalid', 503], [400, 'invalidPageToken', 400],
    [302, null, 502], [500, null, 502], [200, null, 502],
  ]
  let response
  const request = t.mock.method(globalThis, 'fetch', async () => {
    if (!response) throw Error('upstream details ' + key)
    return response
  })
  for (const [status, reason, expected] of cases) {
    response = Response.json({ error: { errors:[{ reason }], message:'upstream details ' + key } }, {status})
    await assert.rejects(searchVideos('雪', key), expectedError(expected))
  }
  response = new Response('upstream details ' + key)
  await assert.rejects(searchVideos('雪', key), expectedError(502))
  response = undefined
  await assert.rejects(searchVideos('雪', key), expectedError(502))
  assert.equal(request.mock.callCount(), cases.length + 2)
})

const details = {
  id: videoId, snippet: { title: '雪の夜 (Live at the sea) – Official Music Video', channelTitle: 'Test Band', description:'Credits\n\n雪 & 風' },
  contentDetails: { duration: 'PT3M53S' },
}
const selected = { videoId, title: details.snippet.title, channel: details.snippet.channelTitle, duration: 233, description:details.snippet.description }

test('selected video returns the unmodified description with the recording metadata', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [details] }))
  assert.deepEqual(await getVideo(videoId, key), selected)
  assert.equal(request.mock.callCount(), 1)
  const [address, init] = request.mock.calls[0].arguments
  const target = new URL(address)
  assert.equal(target.origin + target.pathname, 'https://youtube.googleapis.com/youtube/v3/videos')
  assert.deepEqual(Object.fromEntries(target.searchParams), {
    id: videoId, part: 'snippet,contentDetails',
    fields: 'items(id,snippet(title,channelTitle,description),contentDetails/duration)',
  })
  assert.equal(new Headers(init.headers).get('X-Goog-Api-Key'), key)
  assert.equal(init.redirect, 'manual')
  assert.ok(!address.includes(key))
})

test('selected video duration handles hours, days, omitted units and zero', async t => {
  let duration
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [{ ...details, contentDetails:{duration} }] }))
  for (const [source, seconds] of [['PT8S', 8], ['PT5M', 300], ['PT1H3S', 3603], ['P2DT1H2M3S', 176523], ['P1D', 86400], ['P0D', 0]]) {
    duration = source
    assert.equal((await getVideo(videoId, key)).duration, seconds)
  }
  for (duration of [undefined, 'PT', 'P', 'P1DT', 'PT-3S', '03:53', 'PT99999999999999999999S']) {
    await assert.rejects(getVideo(videoId, key), expectedError(502))
  }
})

test('video lookup rejects invalid requests before fetching and handles missing or mismatched results', async t => {
  let response
  const request = t.mock.method(globalThis, 'fetch', async () => response)
  for (const id of [null, 'short', [videoId], videoId + ',' + videoId]) {
    await assert.rejects(getVideo(id, key), expectedError(400))
  }
  await assert.rejects(getVideo(videoId, ''), expectedError(503))
  assert.equal(request.mock.callCount(), 0)
  response = Response.json({ items: [] })
  await assert.rejects(getVideo(videoId, key), expectedError(404))
  response = Response.json({ items: [{ ...details, id: 'DIFFERENT12' }] })
  await assert.rejects(getVideo(videoId, key), expectedError(502))
  response = Response.json({ error: { message: key, status: 'RESOURCE_EXHAUSTED' } }, { status:403 })
  await assert.rejects(getVideo(videoId, key), expectedError(429))
  assert.equal(request.mock.callCount(), 3)
})

test('the video route checks the session and client limit before looking up a selection', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [details] }))
  const ips = []
  const env = {
    PASSPHRASE: crypto.randomUUID(), YOUTUBE_API_KEY: key,
    LOGIN_LIMIT: { limit: () => ({ success:true }) },
    VIDEO_LIMIT: { limit: ({key}) => ({success:ips.push(key) === 1}) },
  }
  const origin = 'https://song.test'
  function post(path, input, cookie = '') {
    const body = JSON.stringify(input)
    return worker.fetch(new Request(origin + path, {
      body, method: 'POST', headers: {
        Origin:origin, Cookie:cookie, 'CF-Connecting-IP':'192.0.2.9',
        'Content-Type':'application/json', 'Content-Length':String(Buffer.byteLength(body)),
      },
    }), env)
  }
  assert.equal((await post('/api/video', {videoId})).status, 401)
  assert.equal(ips.length, 0)
  const login = await post('/api/login', {passphrase:env.PASSPHRASE})
  const cookie = login.headers.get('Set-Cookie').split(';')[0]
  const result = await post('/api/video', {videoId}, cookie)
  assert.equal(result.status, 200)
  assert.deepEqual(await result.json(), {video:selected})
  assert.equal((await post('/api/video', {videoId}, cookie)).status, 429)
  assert.deepEqual(ips, ['192.0.2.9','192.0.2.9'])
  assert.equal(request.mock.callCount(), 1)
})
