import { findRecordings, expandTitles, recordingHint, alternateTitles, cleanTitle } from '../../public/recording.js'
import { dictionaryFile, resolveReadings, readingAt, lookup } from '../../public/readings.js'
import { studyGroups } from '../../public/groups.js'
import { hiragana, readingParts } from '../../public/kana.js'
import { createAnalyzer } from '../../public/morph/engine.js'

const native = message => globalThis.webkit.messageHandlers.language.postMessage(message)

// Only the dedicated language web view uses this adapter. The reader's dictionary loader
// expects response objects, and the app ships all of the files in its bundle.
globalThis.fetch = async path => new Response(await native({dictionary: path}))

let tokenizer
async function tokenize(text) {
  tokenizer ??= native({morphology:true}).then(base64 => {
    const raw = atob(base64)
    const bytes = new Uint8Array(raw.length)
    for (let i=0;i<raw.length;i++) bytes[i] = raw.charCodeAt(i)
    return createAnalyzer(new Response(bytes))
  }).catch(error => {
    tokenizer = null
    throw error
  })
  return (await tokenizer)(text)
}

function groupsFor(text,tokens,translation,edits,variants) {
  const {words,parts} = resolveReadings(text,tokens,translation?.parts,variants)
  const groups = []
  let cursor = 0
  function gap(end) {
    if (cursor < end) {
      const word = text.slice(cursor,end)
      groups.push({text:word,start:cursor,parts:[{text:word}]})
    }
  }
  for (const {text:word,start,end} of studyGroups(text,words)) {
    gap(start)
    const token = words.find(t=>t.start===start)
    const correction = hiragana(edits?.[start])
    const reading = correction || readingAt(parts,start,end)
    const spans = tokens.length ? words.filter(t=>t.start>=start && t.end<=end) : []
    let ruby
    if (correction) {
      ruby = readingParts(word,correction)
      if (!ruby.some(part=>part.reading)) ruby = [{text:word,reading:correction}]
    } else {
      ruby = spans.flatMap(t=>t.reading ? readingParts(t.text,t.reading) : [{text:t.text}])
      if (ruby.map(p=>p.text).join('') !== word) ruby = [{text:word}]
    }
    groups.push({text:word,start,parts:ruby,lemma:token?.lemma,pos:token?.pos,
      reading:reading || undefined,corrected:Boolean(correction)})
    cursor = end
  }
  gap(text.length)
  return groups
}

export async function analyze({lines,translations,corrections}) {
  const variants = await dictionaryFile('variants')
  return Promise.all(lines.map(async(text,i)=>{
    const tokens = text.length<=200 ? await tokenize(text).catch(()=>[]) : []
    return groupsFor(text,tokens,translations[i],corrections[i],variants)
  }))
}

export async function dictionary(unit) {
  const {entries,spelling} = await lookup(unit)
  return entries.map(([reading,meaning])=>({reading,meaning,spelling}))
}

async function request(path,params) {
  const query = Object.fromEntries(Object.entries(params).map(([k,v])=>[k,String(v)]))
  const reply = await native({path,query})
  if (reply.error) throw Object.assign(new Error(reply.error),{status:reply.status})
  return JSON.parse(reply.json)
}

export async function match({video,expandPlain}) {
  const signal = new AbortController().signal
  const result = await findRecordings(video,request,signal)
  if (result.song?.synced || (result.song && !expandPlain) || result.throttled) return result
  const {q,artist} = recordingHint(video)
  const artists = [artist,...result.aliases].filter(Boolean)
  try {
    const extra = await expandTitles({q,artists,video},request,signal,tokenize)
    const unique = new Map([...extra.results,...result.options].map(song=>[song.id,song]))
    result.options = [...unique.values()].sort((a,b)=>Number(b.synced)-Number(a.synced))
    result.releaseTitle = extra.releaseTitle || null
  } catch (error) {
    if (!result.options.length) throw error
  }
  return result
}

export async function search({query,artists}) {
  const q = cleanTitle(query)
  if (!q) return []
  const {results} = await request('search',{q})
  if (results.length) return results
  const found = new Map()
  for (const title of alternateTitles(q,artists)) {
    for (const row of (await request('search',{q:title})).results) found.set(row.id,row)
  }
  if (found.size) return [...found.values()]
  return (await expandTitles({q,artists},request,new AbortController().signal,tokenize)).results
}
