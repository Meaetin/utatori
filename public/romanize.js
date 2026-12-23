import {hiragana} from './kana.js'

const sounds = new Map()
for (const [letters, values] of [
  ['あいうえおぁぃぅぇぉ', 'a i u e o a i u e o'],
  ['かきくけこがぎぐげご', 'ka ki ku ke ko ga gi gu ge go'],
  ['さしすせそざじずぜぞ', 'sa shi su se so za ji zu ze zo'],
  ['たちつてとだぢづでど', 'ta chi tsu te to da ji zu de do'],
  ['なにぬねのまみむめも', 'na ni nu ne no ma mi mu me mo'],
  ['はひふへほばびぶべぼ', 'ha hi fu he ho ba bi bu be bo'],
  ['ぱぴぷぺぽらりるれろ', 'pa pi pu pe po ra ri ru re ro'],
  ['やゆよゃゅょわをんゔ', 'ya yu yo ya yu yo wa wo n vu'],
]) {
  const row = values.split(' ')
  for (let i=0;i<letters.length;i++) sounds.set(letters[i],row[i])
}
const pairs = {
  ふぁ:'fa',ふぃ:'fi',ふぇ:'fe',ふぉ:'fo',てぃ:'ti',でぃ:'di',とぅ:'tu',どぅ:'du',
  うぃ:'wi',うぇ:'we',うぉ:'wo',しぇ:'she',ちぇ:'che',じぇ:'je',
  ゔぁ:'va',ゔぃ:'vi',ゔぇ:'ve',ゔぉ:'vo',
}

function romanize(kana) {
  let word = '', double = false
  for (let i=0;i<kana.length;i++) {
    const ch = kana[i]
    if (ch === 'っ') { double = true; continue }
    if (ch === 'ー') continue
    const pair = pairs[kana.slice(i,i+2)]
    let sound = pair || sounds.get(ch)
    if (!sound) return ''
    if (pair) i++
    else if (sound.endsWith('i') && /[ゃゅょ]/.test(kana[i+1])) {
      const glide = sounds.get(kana[++i])
      sound = sound.slice(0,-1) + (/^(shi|chi|ji)$/.test(sound) ? glide[1] : glide)
    }
    if (double) word += sound.startsWith('ch') ? 't' : sound[0]
    word += sound
    double = false
  }
  return word
}

const shorten = text => text.replace(/([ou])u/gi,'$1')
function readingKey(value) {
  const letters = value.normalize('NFKD').toLowerCase().replace(/[\p{M}\p{P}\p{S}\s]/gu,'')
  return /^[a-z0-9]+$/.test(letters) ? shorten(letters) : ''
}

export function sameReading(a,b) {
  const key = readingKey(a)
  return Boolean(key) && key === readingKey(b)
}

// These spellings are search hints. A dictionary reading can differ from the artist's.
export function romanTitles(tokens) {
  const words = []
  let previous, japanese = false
  for (const token of tokens) {
    const {text,pos} = token
    if (!/[\p{L}\p{N}]/u.test(text)) { previous = null; continue }
    const kana = hiragana(token.reading || text)
    if (!kana) {
      if (!/^[a-z0-9]+$/i.test(text)) return []
      words.push({literal:text})
      previous = null
      continue
    }
    japanese = true
    const particle = pos === '助詞'
    const sound = (particle && ({は:'わ',へ:'え'})[text]) || kana
    const ending = ['動詞','形容詞','助動詞'].includes(previous?.pos) &&
      (pos === '助動詞' || (particle && /^[てで]$/.test(text)))
    const compound = previous?.pos === '名詞' && pos === '名詞' &&
      /\p{Script=Han}$/u.test(previous.text) && /^\p{Script=Han}/u.test(text)
    if (ending || compound) words.at(-1).kana += sound
    else words.push({kana:sound,particle})
    previous = token
  }
  if (!japanese) return []
  const parts = words.map(({literal,kana,particle})=>{
    if (literal) return literal
    const word = romanize(kana)
    return particle ? word : word.replace(/^./,letter=>letter.toUpperCase())
  })
  if (parts.some(word=>!word)) return []
  const spaced = parts.join(' ')
  return [...new Set([spaced,parts.join(''),shorten(spaced)])].filter(title=>title.length<=200)
}
