import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {runInNewContext} from 'node:vm'

const asset = path => readFile(new URL('../../public/'+path,import.meta.url))
const source = await readFile(new URL('LanguageRuntime.txt',import.meta.url),'utf8')
function runtime(catalog) {
  async function postMessage(body) {
    if (body.morphology) return (await asset('morph/ipadic.bin')).toString('base64')
    if (body.dictionary) return (await asset(body.dictionary)).toString()
    return {json:JSON.stringify(catalog(body.path,body.query))}
  }
  return runInNewContext(source+'\nUtaToriLanguage', {
    webkit:{messageHandlers:{language:{postMessage}}},
    Response,TextDecoder,DecompressionStream,AbortController,atob,
  })
}

test('iOS bundle preserves punctuation, UTF-16 offsets, grouped readings and dictionary entries',async()=>{
  const engine = runtime()
  const lines = ['🌙あのね、私は酔った','今でも','今でも']
  const rows = await engine.analyze({lines,translations:[],corrections:[{},{0:'コン'}]})
  for (const [index,row] of rows.entries()) {
    assert.equal(row.map(unit=>unit.text).join(''),lines[index])
    for (const unit of row) {
      assert.equal(lines[index].slice(unit.start,unit.start+unit.text.length),unit.text)
      assert.equal(unit.parts.map(part=>part.text).join(''),unit.text)
    }
  }
  const verb = rows[0].at(-1)
  assert.equal(verb.text,'酔った')
  assert.equal(verb.reading,'よった')
  assert.equal(verb.parts[0].reading,'よ')
  assert.equal(rows[1][0].reading,'こん')
  assert.equal(rows[1][0].corrected,true)
  assert.equal(rows[2][0].reading,'いま')
  assert.ok((await engine.dictionary(verb)).some(item=>item.spelling==='酔う' && item.reading==='よう'))
})

test('the bundled catalog bridge distinguishes a localized suggestion from an exact recording',async()=>{
  const song = {id:1,title:'夏',artist:'歌手',duration:180,synced:true}
  const engine = runtime((path,query)=>{
    if (path==='aliases') return {aliases:[]}
    if (path==='tunecore') {
      assert.equal(query.release,'abcd1234')
      return {titles:[{title:'Summer',artist:'Singer'},song]}
    }
    return {results:query.q===song.title ? [song] : []}
  })
  const video = {title:'Summer',channel:'Singer - Topic',duration:180,description:'🔗https://linkco.re/abcd1234'}
  const matched = await engine.match({video})
  assert.equal(matched.song,null)
  assert.equal(matched.options[0].id,song.id)
  assert.equal((await engine.match({video:{...video,title:song.title,channel:song.artist}})).song.id,song.id)
  assert.equal((await engine.search({query:song.title,artists:[]}))[0].id,song.id)
})
