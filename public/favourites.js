const key = 'song:favourites'

// The reader can supply a live song object containing lyrics and study notes.
// Project it onto the small set of fields needed to reopen this pairing.
function favourite(entry) {
  const { videoId, song, offset } = entry ?? {}
  if (typeof videoId !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(videoId) || !Number.isFinite(offset)) return
  const { id, title, artist, album, duration, synced } = song ?? {}
  if (!Number.isSafeInteger(id) || id <= 0 || id >= 1e15 ||
      typeof title !== 'string' || !title.trim() || typeof artist !== 'string' || !artist.trim() ||
      typeof album !== 'string' || !Number.isFinite(duration) || duration < 0 || typeof synced !== 'boolean') return
  return { videoId, song: { id, title, artist, album, duration, synced }, offset, ...(entry.matched === true && {matched:true}) }
}

function load(storage) {
  const raw = storage.getItem(key)
  let saved
  try { saved = JSON.parse(raw) } catch { return [] }
  if (!Array.isArray(saved)) return []
  const entries = []
  const seen = new Set()
  for (const record of saved) {
    const item = favourite(record)
    if (!item || seen.has(item.videoId)) continue
    seen.add(item.videoId)
    entries.push(item)
  }
  return entries
}

export function readFavourites(storage) {
  try { return load(storage ?? localStorage) } catch { return [] }
}

// An absent ID is an old visit with unknown playback. Null means an explicit lyrics-only visit.
export function restoreHistory(entries, favourites) {
  const paired = entries.filter(entry=>entry.videoId)
  return entries.flatMap(entry=>{
    if (entry.videoId !== undefined) return [entry]
    const id = entry.song.id
    if (paired.some(item=>item.song?.id === id)) return []
    const matches = favourites.filter(item=>item.matched && item.song.id === id)
    if (matches.length !== 1 || paired.some(item=>item.videoId === matches[0].videoId)) return [entry]
    const {videoId,offset} = matches[0]
    return [{...entry,videoId,offset}]
  })
}

function update(storage, videoId, item) {
  const entries = load(storage).filter(entry => entry.videoId !== videoId)
  if (item) entries.unshift(item)
  storage.setItem(key, JSON.stringify(entries))
  return entries
}

export function saveFavourite(entry, storage = localStorage) {
  const item = favourite(entry)
  if (!item) throw new TypeError('Invalid favourite.')
  return update(storage, item.videoId, item)
}

export function removeFavourite(videoId, storage = localStorage) {
  return update(storage, videoId)
}
