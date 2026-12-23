import { hiragana, readingParts } from './kana.js'

const hasHan = /[\p{Script=Han}々]/u
export const readingVersion = 2

// Local edits are anchored to one recording, one occurrence and its exact source.
export function correctionKey(song,i,word) {
  const {text,time} = song.lines[i]
  return JSON.stringify([song.id,i,time,text,word.start,word.text])
}

// A ruby spanning several characters cannot be split between two unrelated words.
export function readingAt(parts,start,end) {
  let pos = 0, sounds = ''
  for (const part of parts || []) {
    const left = pos
    pos += part.text.length
    if (pos <= start || left >= end) continue
    if (part.reading) {
      if (left < start || pos > end) return ''
      sounds += part.reading
    } else {
      sounds += part.text.slice(Math.max(0,start-left),end-left)
    }
  }
  return hiragana(sounds.replace(/\s/g,''))
}

export function wordAt(words,offset) {
  return words?.find(w => w.start <= offset && offset < w.end && hasHan.test(w.text))
}

export function resolveReadings(text,tokens,aiParts,variants={},edits=()=>null) {
  if (!tokens?.length) return {words:[],parts:[{text}]}
  const units = []
  for (const token of tokens) {
    const last = units.at(-1)
    const pair = last?.text + token.text
    // IPADIC can split the irregular counters 一人 and 二人 into two nouns.
    if ((pair === '一人' || pair === '二人') && !/[〇一二三四五六七八九十百千万億\d]/u.test(text[last.start-1] || '')) {
      units[units.length-1] = {...last,text:pair,lemma:pair,end:token.end,reading:pair==='一人'?'ひとり':'ふたり'}
    } else units.push(token)
  }
  const words = units.map(token => {
    const {start,end,text:word} = token
    if (!hasHan.test(word)) return {...token, reading:''}
    const ai = readingAt(aiParts,start,end)
    const choices = variants[word] || []
    let standard = hiragana(token.reading)
    // Context may select a different attested reading, but cannot invent one.
    if (ai && choices.includes(ai) && word.length > 1 && token.pos !== '接頭詞') standard = ai
    if (!standard) standard = choices[0] || ''
    if (word === '今') standard = token.pos === '接頭詞' && !text.startsWith('でも',end) ? 'こん' : 'いま'
    if (word === '今でも') standard = 'いまでも'
    if (word === '人気' && /^のない(?:道|通り|路地|夜道|公園|場所|駅)/u.test(text.slice(end))) standard = 'ひとけ'
    const correction = hiragana(edits(token))
    return {...token,standard,correction,reading:correction || standard}
  })
  const parts = words.flatMap(w => {
    if (!w.reading) return [{text:w.text,reading:''}]
    const aligned = readingParts(w.text,w.reading)
    // A sung substitute can differ entirely from the spelling, including kana.
    if (w.correction && !aligned.some(part=>part.reading)) return [{text:w.text,reading:w.reading}]
    return aligned
  })
  return {words,parts}
}

export function studyReadings(note,line,offset,parts) {
  const start = line.lastIndexOf(note.phrase,offset)
  if (start < 0) return note
  const reading = readingAt(parts,start,start+note.phrase.length) || note.reading
  let cursor = start
  const words = note.words.map(w => {
    const at = line.indexOf(w.text,cursor)
    if (at < 0 || at+w.text.length > start+note.phrase.length) return w
    cursor = at+w.text.length
    return {...w,reading:readingAt(parts,at,cursor) || w.reading}
  })
  return {...note,reading,words}
}

const files = new Map()
export async function dictionaryFile(name) {
  if (!files.has(name)) {
    const pending = fetch('/dict/'+name+'.json').then(response => {
      if (!response.ok) throw new Error('Dictionary unavailable')
      return response.json()
    }).catch(() => {
      files.delete(name)
      return {}
    })
    files.set(name,pending)
  }
  return files.get(name)
}

export async function lookup(word,line='') {
  if (!word) return {entries:[],examples:[]}
  async function find(spelling) {
    const data = await dictionaryFile(spelling.codePointAt(0)%32)
    return data[spelling] || []
  }
  const inflected = /動詞|形容詞/.test(word.pos) && word.lemma && word.lemma !== '*'
  let spelling = inflected ? word.lemma : word.text
  let entries = await find(spelling)
  if (!entries.length && word.lemma && word.lemma !== '*' && word.lemma !== spelling) {
    spelling = word.lemma
    entries = await find(spelling)
  }
  if (word.text === '振り' && /[ただ]$/u.test(line.slice(0,word.start))) {
    const expression = (await find('振りをする')).find(([kana])=>kana === 'ふりをする')
    if (expression) entries = [['ふり',expression[1]], ...entries.filter(([kana])=>kana !== 'ふり')]
  }
  const examples = Array.from(word.text).length === 1 ?
    (await dictionaryFile('related'))[word.text] || [] : []
  return {spelling,entries,examples}
}
