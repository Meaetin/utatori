export function hiragana(s) {
  if (typeof s !== 'string' || s.length > 400) return ''
  const kana = s.trim().normalize('NFC').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96))
  return /^[\p{Script=Hiragana}ー]+$/u.test(kana) ? kana : ''
}

// Split the source locally so a model can never rewrite a lyric or shift its tap offsets.
function annotated(text, readings) {
  const chunks = text.split(/(\p{Script=Han}+)/u)
  const aligned = Array.isArray(readings) && readings.length === (chunks.length - 1) / 2
  return chunks.map((text, i) => ({
    text, reading: aligned && i % 2 ? hiragana(readings[(i - 1) / 2]) : '',
  })).filter(part => part.text)
}

// Use the kana already present in the source text as anchors. Omit ambiguous matches.
export function readingParts(text, kana) {
  const normalize = value => value.normalize('NFC')
    .replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96))
    .replace(/[\p{P}\s]/gu,'')
  const sounds = normalize(typeof kana === 'string' ? kana.slice(0,600) : '')
  const pieces = text.split(/(\p{Script=Han}+)/u)
  const memo = new Map()
  function match(i, pos) {
    if (i === pieces.length) return pos === sounds.length ? [[]] : []
    const key = i * 1000 + pos
    if (memo.has(key)) return memo.get(key)
    const found = []
    if (i % 2 === 0) {
      const anchor = normalize(pieces[i])
      if (sounds.startsWith(anchor,pos)) found.push(...match(i+1,pos+anchor.length))
    } else {
      for (let size=1; size<=pieces[i].length*5 && pos+size<=sounds.length; size++) {
        const reading = hiragana(sounds.slice(pos,pos+size))
        if (!reading) break
        for (const rest of match(i+1,pos+size)) found.push([reading,...rest])
        if (found.length > 1) break
      }
    }
    memo.set(key,found)
    return found
  }
  const solutions = text.length <= 100 && sounds.length <= 200 ? match(0,0) : []
  return annotated(text,solutions.length === 1 ? solutions[0] : [])
}
