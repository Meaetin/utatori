import test from 'node:test'
import assert from 'node:assert/strict'
import { readFavourites, removeFavourite, restoreHistory, saveFavourite } from '../public/favourites.js'

const song = { id: 42, title: '夜の道', artist: '海', album: '', duration: 211, synced: true }
const first = { videoId: 'AB-123_4567', song, offset: -1.25 }
const second = { ...first, videoId: 'XY-123_4567', offset: 0 }

function memory(raw = null) {
  const data = new Map([['song:favourites', raw]])
  return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }
}

test('only video ID, paired LRCLIB metadata and signed sync offset survive storage', () => {
  const storage = memory()
  const entry = { ...first, player: { title: 'private' }, song: { ...song, lines: ['private'], cache: { notes: ['private'] } } }
  entry.song.cache.parent = entry
  assert.deepEqual(readFavourites(storage), [])
  assert.deepEqual(saveFavourite(entry, storage), [first])
  assert.deepEqual(JSON.parse(storage.getItem('song:favourites')), [first])
  assert.deepEqual(readFavourites(storage), [first])
})

test('saving moves one pairing to the front and removal leaves other videos intact', () => {
  const storage = memory()
  saveFavourite(first, storage)
  assert.deepEqual(saveFavourite(second, storage), [second, first])
  const replacement = { ...first, song: { ...song, id: 57, synced: false }, offset: 2.75 }
  assert.deepEqual(saveFavourite(replacement, storage), [replacement, second])
  assert.deepEqual(removeFavourite(first.videoId, storage), [second])
  assert.deepEqual(readFavourites(storage), [second])
  assert.deepEqual(removeFavourite(second.videoId, storage), [])
})

test('invalid stored records are ignored and valid records are sanitized and deduplicated', () => {
  for (const raw of ['{', 'null', '{}', '42']) assert.deepEqual(readFavourites(memory(raw)), [])
  const invalid = [
    null, {}, { ...first, offset: null }, { ...first, videoId: 'https://example.org/123' },
    ...[{ id: -2 }, { duration: '211' }, { artist: '' }, { title: ' ' }, { album: [] }, { synced: 1 }]
      .map(fields => ({ ...first, song: { ...song, ...fields } })),
  ]
  const storage = memory(JSON.stringify([...invalid, { ...first, player: {} }, { ...first, offset: 100 }, second]))
  assert.deepEqual(readFavourites(storage), [first, second])
  for (const entry of [...invalid, { ...first, offset: Infinity }]) {
    assert.throws(() => saveFavourite(entry, storage), TypeError)
  }
})

test('a failed read cannot overwrite favourites and a failed write never reports success', () => {
  const blocked = memory()
  blocked.getItem = () => { throw Error('blocked') }
  assert.deepEqual(readFavourites(blocked), [])
  assert.throws(() => saveFavourite(first, blocked), /blocked/)
  const full = memory(JSON.stringify([first]))
  full.setItem = () => { throw Error('full') }
  assert.throws(() => saveFavourite(second, full), /full/)
  assert.throws(() => removeFavourite(first.videoId, full), /full/)
  assert.deepEqual(readFavourites(full), [first])
})

test('the recent song limit does not apply to favourites', () => {
  const storage = memory()
  for (let i = 0; i < 75; i++) saveFavourite({ ...first, videoId: String(i).padStart(11, '0') }, storage)
  assert.equal(readFavourites(storage).length, 75)
})

test('old visits recover one verified video and its timing without guessing or overriding explicit choices',()=>{
  const legacy = {song,notes:{kept:true}}
  const matched = {...first,matched:true}
  const manual = {...legacy,videoId:null}
  assert.deepEqual(restoreHistory([legacy],[matched]),[{...legacy,videoId:first.videoId,offset:first.offset}])
  assert.deepEqual(restoreHistory([legacy],[first]),[legacy])
  assert.deepEqual(restoreHistory([legacy],[matched,{...second,matched:true}]),[legacy])
  assert.deepEqual(restoreHistory([manual,second],[matched]),[manual,second])
  assert.deepEqual(restoreHistory([legacy,second],[matched]),[second])
  const corrected = {...first,song:{...song,id:92}}
  assert.deepEqual(restoreHistory([legacy,corrected],[matched]),[legacy,corrected])
})
