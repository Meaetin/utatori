import test from 'node:test'
import assert from 'node:assert/strict'
import { tuneCoreTitles } from '../worker/tunecore.js'

const query = {release:'Abc123XY',q:'雪と風',artist:'歌手'}
const run = (params,get) => tuneCoreTitles(new URLSearchParams({...query,...params}),get)
const page = (artist,tracks) => '<head><meta property="og:title" content="Album by '+artist+'">'+
  tracks.map(([number,title])=>'<meta property="music:song" content="'+title+'">'+
    '<meta property="music:song:track" content="'+number+'">').join('')+'</head>'
const ja = page('歌手',[[1,'朝'],[2,'雪と風']])
const en = page('Singer',[[2,'Snow &amp; Wind'],[1,'Morning']])
const get = async url => new Response(url.endsWith('=ja') ? ja : en)

test('matches an exact localized artist and track, then pairs metadata by track number',async () => {
  const requests = []
  const response = await run({},async (...args)=>{
    requests.push(args)
    return get(...args)
  })
  assert.deepEqual(requests,[
    ['https://linkco.re/Abc123XY?lang=ja','manual',3500],
    ['https://linkco.re/Abc123XY?lang=en','manual',3500],
  ])
  const data = {titles:[{title:'雪と風',artist:'歌手'},{title:'Snow & Wind',artist:'Singer'}]}
  assert.deepEqual(await response.json(),data)
  assert.deepEqual(await (await run({artist:'ＳＩＮＧＥＲ',q:'Snow & Wind'},get)).json(),data)
})

test('rejects invalid codes and names before fetching release metadata',async () => {
  let calls = 0
  for (const params of [{release:'abcdefg'},{release:'../xxxxx'},{release:'a.com/?x'},
    {artist:'  '},{q:'?!!'},{q:'a'.repeat(201)}]) {
    assert.equal((await run(params,()=>calls++)).status,400)
  }
  assert.equal(calls,0)
})

test('rejects mixed locales, album titles, ambiguous songs and missing track numbers',async () => {
  for (const params of [{artist:'Singer'},{artist:'歌手2'},{q:'雪'},{q:'Album'}]) {
    assert.deepEqual(await (await run(params,get)).json(),{titles:[]})
  }
  for (const html of [page('歌手',[[1,'雪と風'],[2,'雪と風']]),
    page('歌手',[[1,'朝'],[1,'雪と風']]),page('歌手',[[3,'雪と風']]),'<head></head>'+ja]) {
    const result = await run({},async url=>new Response(url.endsWith('=ja') ? html : en))
    assert.deepEqual(await result.json(),{titles:[]})
  }
})

test('falls back cleanly on redirects, timeouts or oversized document heads',async () => {
  for (const fetch of [async()=>Response.redirect('https://example.org'),
    async()=>{throw new Error('Timeout')},async()=>new Response(' '.repeat(65536)+ja)]) {
    assert.deepEqual(await (await run({},fetch)).json(),{titles:[]})
  }
})
