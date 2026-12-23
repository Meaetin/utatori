import test from 'node:test'
import assert from 'node:assert/strict'
import {alternateNames,catalog} from '../worker/catalog.js'

const ja = {primary:true,locale:'ja',type:'Artist name',name:'歌手'}
const en = {...ja,locale:'en',name:'Kashu'}
const row = {country:'JP',name:ja.name,aliases:[ja,en]}

test('uses exact, unambiguous artist identities and primary names in the opposite script',()=>{
  assert.deepEqual(alternateNames([row],'KASHU'),[ja.name])
  assert.deepEqual(alternateNames([row],ja.name),[en.name])
  for (const rows of [[row,row],[{...row,country:'US'}],[{...row,aliases:[{...en,type:'Search hint'}]}],
    [{...row,aliases:[{...en,primary:false}]}]]) {
    assert.deepEqual(alternateNames(rows,ja.name),[])
  }
})

test('queries MusicBrainz once for an unlisted artist and uses verified pairs offline',async t=>{
  const fetch = t.mock.method(globalThis,'fetch',async()=>Response.json({artists:[row]}))
  const lookup = async artist=>(await catalog(new Request('https://example.test/api/aliases?'+new URLSearchParams({artist})))).json()
  assert.deepEqual(await lookup('ヨルシカ'),{aliases:['Yorushika']})
  assert.deepEqual(await lookup('Kenshi Yonezu'),{aliases:['米津玄師']})
  assert.equal(fetch.mock.callCount(),0)
  assert.deepEqual(await lookup(ja.name),{aliases:['Kashu']})
  assert.equal(fetch.mock.callCount(),1)
  const url = new URL(fetch.mock.calls[0].arguments[0])
  assert.equal(url.hostname,'musicbrainz.org')
  assert.equal(url.searchParams.get('query'),'"歌手" AND country:JP')
})
