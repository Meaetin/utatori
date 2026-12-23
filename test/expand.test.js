import test from 'node:test'
import assert from 'node:assert/strict'
import {expandTitles} from '../public/recording.js'
import {catalog} from '../worker/catalog.js'

const video = {title:'Grey Sky',duration:220,description:'Release\nhttps://linkco.re/aBcD1234?lang=ja'}
const args = {q:video.title,artists:['Singer'],video}
const localized = {artist:'歌手',title:'灰色の空'}
const candidate = {...localized,id:123,duration:220,synced:true}
const signal = new AbortController().signal

test('matches a linked release in-app, exposing only a code, title and artist to the lookup',async()=>{
  const calls = []
  const found = await expandTitles(args,async(path,params)=>{
    calls.push([path,params])
    if (path==='tunecore') return {titles:[localized,{artist:'Singer',title:video.title}]}
    return {results:[{...candidate,id:456,duration:285},candidate,{...candidate,id:111,artist:'Cover act'},
      {...candidate,id:444,album:'Live'}, {...candidate,id:22,title:'別の歌'}]}
  },signal)
  assert.deepEqual(calls,[['tunecore',{release:'aBcD1234',q:'Grey Sky',artist:'Singer'}],
    ['search',{q:localized.title,artist:localized.artist}]])
  assert.deepEqual(found.results.map(song=>song.id),[123,456])
  assert.equal(found.releaseTitle,'灰色の空 · 歌手')
})

test('artist-scoped keyword matches require the full title, preserve editions and stop on a hit',async()=>{
  const match = {...candidate,title:'GreySky',artist:'Singer'}
  for (const description of ['https://linkco.re.evil/aBcD1234','https://fake.com/?https://linkco.re/aBcD1234','https://linkco.re/123456789']) {
    const params = {...args,q:'Grey BlueSky',video:{...video,description}}
    const result = await expandTitles(params,async(path,query)=>{
      assert.equal(path,'search')
      assert.deepEqual(query,{q:'BlueSky',artist:'Singer'})
      return {results:[match,{...match,id:12,title:'Grey Blue Sky'},{...match,id:13,title:'Grey Blue Sky - Live'}]}
    },signal)
    assert.deepEqual(result.results.map(s=>s.id),[12])
  }
  const skip = await expandTitles({...args,q:'Grey Sky (Cover)'},()=>assert.fail(),signal)
  assert.deepEqual(skip.results,[])
})

test('romanized search verifies the reading against same-duration artist recordings',async()=>{
  const found = await expandTitles({...args,q:'Sora',video:{duration:220}},async(path,query)=>{
    if (path==='titles') return {titles:['猫','空']}
    assert.deepEqual(query,{q:'空',artist:'Singer'})
    return {results:[{...candidate,title:'空',artist:'Singer'}]}
  },signal,text=>[{text,reading:text==='猫'?'ねこ':'そら'}])
  assert.deepEqual(found.results.map(song=>song.title),['空'])
})

test('Japanese expansion handles dictionary failure, rate limits and cancellation',async()=>{
  const query = {q:'春ひさぎ'}
  const tokens = [{text:'春',reading:'はる'},{text:'ひさぎ',reading:'ひさぎ',pos:'動詞'}]
  const empty = await expandTitles(query,()=>assert.fail(),signal,async()=>{throw Error()})
  assert.deepEqual(empty.results,[])
  let calls = 0
  const req = async()=>{ calls++; throw Object.assign(Error('busy'),{status:429}) }
  await assert.rejects(expandTitles(query,req,signal,()=>tokens),/busy/)
  assert.equal(calls,1)
  const abort = new AbortController()
  await assert.rejects(expandTitles(query,req,abort.signal,()=>{abort.abort();return tokens}),{name:'AbortError'})
  assert.equal(calls,1)
})

test('recording lookup checks the artist and duration and returns only Japanese title metadata',async t=>{
  const row = {title:'空',length:220000,'artist-credit':[{name:'Singer'}]}
  const stub = t.mock.method(globalThis,'fetch',async()=>Response.json({recordings:[
    row,row,{...row,title:'Sky'},{...row,title:'猫',length:223000},
    {...row,title:'雨','artist-credit':[{name:'Another Singer'}]},
  ]}))
  const get = duration=>catalog(new Request('https://test.example/api/titles?artist=Singer&duration='+duration))
  assert.equal((await get(0)).status,400)
  assert.deepEqual(await (await get(220)).json(),{titles:['空']})
  assert.deepEqual(await (await get(220)).json(),{titles:[]})
  assert.equal(stub.mock.callCount(),1)
  assert.equal(new URL(stub.mock.calls[0].arguments[0]).searchParams.get('query'),'artist:"Singer" AND dur:[217500 TO 222500]')
})
