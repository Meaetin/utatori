import test from 'node:test'
import assert from 'node:assert/strict'
import { createPlayer, parseVideoId } from '../public/youtube.js'

const id = 'a1B2-c3D_4e'

test('extracts only a single video ID from supported URLs and plain IDs', () => {
  for (const input of [
    id, '  ' + id + '\n', 'www.youtube.com/watch?v=' + id,
    'https://youtube.com/watch?list=other&v=' + id + '&t=120',
    'https://music.youtube.com/watch?v=' + id + '&si=foo',
    'http://m.youtube.com/watch?v=' + id + '#now',
    'https://youtu.be/' + id + '?si=shared',
    'https://www.youtube.com/shorts/' + id + '/',
    'https://www.youtube.com/embed/' + id + '?autoplay=1',
  ]) assert.equal(parseVideoId(input), id, input)
})

test('rejects lookalikes, untrusted origins, malformed IDs and ambiguous videos', () => {
  for (const input of [
    null, {}, '', id.slice(1), id + 'x', id.slice(1) + '!', 'javascript:alert(1)',
    'https://www.youtube.com.evil.com/watch?v=' + id,
    'https://notyoutube.com/watch?v=' + id,
    'https://youtube.com@evil.com/watch?v=' + id,
    'https://evil.com@youtube.com/watch?v=' + id,
    'https://ｗｗｗ.youtube.com/watch?v=' + id,
    'https://youtu.be:8080/' + id, 'ftp://youtu.be/' + id, 'https://youtu.be/' + id + '/other',
    'https://youtube.com/watch?v=' + id + '&v=abcdefghijk',
    'https://youtube.com/redirect?v=' + id, 'https://youtube.com/watch?v=123',
    'https://youtu.be/' + id + '%2Fother',
  ]) assert.equal(parseVideoId(input), null, String(input))
})

function environment(t) {
  const scripts = []
  const container = {
    replaceChildren(child) { this.child = child },
    contains(child) { return child === this.child },
  }
  globalThis.window = { location: { origin: 'https://song.example' } }
  globalThis.document = {
    createElement: () => ({ remove() { this.removed = true } }),
    head: { append(script) { scripts.push(script) } },
  }
  t.after(() => {
    delete globalThis.window
    delete globalThis.document
  })
  return { container, scripts }
}

function installPlayer() {
  const instances = []
  window.YT = {
    Player: class {
      constructor(element, options) {
        this.options = options
        this.state = -1
        this.destroyCount = 0
        this.seeks = []
        instances.push(this)
      }
      getPlayerState() { return this.state }
      getCurrentTime() { return 17.75 }
      getDuration() { return 233 }
      getVideoUrl() { return this.url }
      getIframe() { return { title: 'Song title' } }
      seekTo(...args) { this.seeks.push(args) }
      destroy() { this.destroyCount++ }
    },
  }
  return instances
}

test('reads the active video after a suggestion changes it inside the same iframe', async t => {
  const { container } = environment(t)
  const instances = installPlayer()
  const handle = await createPlayer(container, id)
  const player = instances[0]
  player.url = 'https://www.youtube.com/watch?v=' + id + '&t=15s'
  assert.equal(handle.videoId(), null)
  player.options.events.onReady({ target: player })
  assert.equal(handle.videoId(), id)
  player.url = ''
  assert.equal(handle.videoId(), null)
  player.url = 'https://www.youtube.com/watch?v=abcdefghijk&list=related'
  assert.equal(handle.videoId(), 'abcdefghijk')
  handle.destroy()
  assert.equal(handle.videoId(), null)
})

test('missing, invalid or inaccessible video URLs never fall back to the initially requested ID', async t => {
  const { container } = environment(t)
  const instances = installPlayer()
  const handle = await createPlayer(container, id)
  const player = instances[0]
  player.options.events.onReady({ target: player })
  assert.equal(handle.videoId(), null)
  player.url = 'https://youtube.com.example/watch?v=' + id
  assert.equal(handle.videoId(), null)
  player.getVideoUrl = () => { throw new Error('Unavailable') }
  assert.equal(handle.videoId(), null)
  player.getVideoUrl = undefined
  assert.equal(handle.videoId(), null)
  handle.destroy()
})

test('shares a single script load and abandons a superseded player', async t => {
  const { container, scripts } = environment(t)
  const first = createPlayer(container, id)
  const second = createPlayer(container, 'abcdefghijk')
  assert.equal(scripts.length, 1)
  assert.equal(scripts[0].src, 'https://www.youtube.com/iframe_api')
  const instances = installPlayer()
  window.onYouTubeIframeAPIReady()
  assert.equal(await first, null)
  const handle = await second
  assert.equal(instances.length, 1)
  assert.equal(instances[0].options.videoId, 'abcdefghijk')
  handle.destroy()
})

test('reports blocked scripts and permits a retry, with a timeout for unresponsive embeds', async t => {
  const { container, scripts } = environment(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const errors = []
  const callbacks = { onError: message => errors.push(message) }
  const first = createPlayer(container, id, callbacks)
  scripts[0].onerror()
  assert.equal(await first, null)
  assert.ok(scripts[0].removed)
  const second = createPlayer(container, id, callbacks)
  t.mock.timers.tick(15000)
  assert.equal(await second, null)
  assert.ok(scripts[1].removed)
  const instances = installPlayer()
  await createPlayer(container, id, callbacks)
  t.mock.timers.tick(15000)
  assert.equal(instances[0].destroyCount, 1)
  assert.equal(errors.length, 3)
  assert.match(errors[2], /too long/)
})

test('uses inline controls, preserves paused seeks and ignores stale callbacks after destroy', async t => {
  const { container } = environment(t)
  const instances = installPlayer()
  const states = []
  let ready
  const handle = await createPlayer(container, id, {
    onReady: player => { ready = player },
    onState: state => states.push(state),
    onError: assert.fail,
  })
  const player = instances[0]
  const { playerVars, events } = player.options
  assert.deepEqual(playerVars, { controls: 1, playsinline: 1, autoplay: 0, origin: window.location.origin })
  assert.equal(handle.seek(20), false)
  events.onReady({ target: player })
  assert.equal(ready, handle)
  assert.equal(handle.title(), 'Song title')
  assert.equal(handle.currentTime(), 17.75)
  assert.equal(handle.duration(), 233)
  for (const code of [-1, 5, 1, 3, 2, 0]) {
    player.state = code
    events.onStateChange({ data: code })
    assert.equal(handle.state(), states.at(-1))
    handle.seek(code === 1 ? 240 : 17.5)
  }
  assert.equal(handle.seek(NaN), false)
  assert.deepEqual(player.seeks, [17.5,17.5,233,17.5,17.5,17.5].map(seconds=>[seconds,true]))
  handle.destroy()
  handle.destroy()
  events.onStateChange({ data: 1 })
  events.onError({ data: 100 })
  assert.equal(player.destroyCount, 1)
  assert.equal(handle.currentTime(), 0)
  assert.deepEqual(states, ['unstarted', 'cued', 'playing', 'buffering', 'paused', 'ended'])
})

test('rejects bad IDs without loading scripts and reports embed errors once', async t => {
  const { container, scripts } = environment(t)
  const errors = []
  const callbacks = { onError: message => errors.push(message) }
  assert.equal(await createPlayer(container, 'not valid', callbacks), null)
  assert.equal(scripts.length, 0)
  const instances = installPlayer()
  await createPlayer(container, id, callbacks)
  const { events } = instances[0].options
  events.onError({ data: 150 })
  events.onError({ data: 150 })
  assert.equal(errors.length, 2)
  assert.match(errors[1], /disabled embedded playback/)
  assert.equal(instances[0].destroyCount, 1)
})
