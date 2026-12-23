const lexical = /[\p{L}\p{N}]/u

// Variations on a refrain can name the object omitted in another verse.
export function refrainContext(lines,start,end) {
  const normalize = text=>text.replace(/[\s\p{P}]/gu,'')
  const nearby = new Set(lines.slice(Math.max(0,start-1),end+2).map(line=>normalize(line.text)))
  const anchors = lines.slice(start,end+1).map(line=>normalize(line.text)).filter(text=>text.length>=7)
  const context = []
  for (const {text} of lines) {
    if (text.length>200) continue
    const other = normalize(text)
    if (other.length<7 || nearby.has(other)) continue
    if (anchors.some(line=>other.startsWith(line.slice(0,2)) && other.endsWith(line.slice(-4)))) {
      context.push(text)
      nearby.add(other)
      if (context.length===3) break
    }
  }
  return context
}

function fallback(line) {
  if (!lexical.test(line)) return []
  if (!globalThis.Intl?.Segmenter) return [{text:line, start:0, end:line.length}]
  const segments = new Intl.Segmenter('ja', {granularity:'word'}).segment(line)
  const groups = []
  for (const {segment:text, index:start} of segments) {
    if (lexical.test(text)) groups.push({text, start, end:start + text.length})
  }
  return groups
}

function teForm(word) {
  return word.pos === '助詞' && (word.text === 'て' || word.text === 'で')
}

function isEnding(previous, next) {
  if (!next || previous.end !== next.start) return false
  if (teForm(previous)) return next.pos === '動詞' && next.lemma === 'いる'
  if (next.pos === '助動詞' || teForm(next)) return true
  // IPADIC tags passive, causative and contracted progressive endings as verbs.
  return next.pos === '動詞' && /^(れる|られる|せる|させる|てる|でる)$/u.test(next.lemma)
}

export function studyGroups(line, words) {
  if (!words?.length) return fallback(line)
  const groups = []
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    if (!lexical.test(word.text)) continue
    // IPADIC can mistake the noun in おもてで for a prefix and the verb もてる.
    if (word.text === 'お' && words[i+1]?.text === 'もて' && line.startsWith('おもてで', word.start)) {
      i++
    } else if (['動詞','形容詞','助動詞'].includes(word.pos)) {
      while (isEnding(words[i], words[i+1])) i++
    }
    // Keep a separately tokenized combining dakuten with the kana it modifies.
    while (words[i+1]?.start === words[i].end && /^\p{M}+$/u.test(words[i+1].text)) i++
    const start = word.start, end = words[i].end
    groups.push({text:line.slice(start,end), start, end})
  }
  return groups
}
