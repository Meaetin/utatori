// Times are in seconds. Keep original indices even when a lyric has no timestamp.
export function activeLine(lines, seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return -1
  let index = -1
  let latest = 0
  for (let i = 0; i < lines.length; i++) {
    const time = lines[i].time
    if (Number.isFinite(time) && time >= latest && time <= seconds) {
      index = i
      latest = time
    }
  }
  return index
}
