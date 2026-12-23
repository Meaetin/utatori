import test from 'node:test'
import assert from 'node:assert/strict'
import {alternateTitles,chooseRecording,recordingHint,cleanTitle,findRecordings} from '../public/recording.js'

const video = {title:'マルボロ - Marlboro',channel:'tuki. - Topic',duration:234}
const song = {title:video.title,artist:'tuki.',album:'15',duration:233,synced:true}

test('keeps bilingual titles on Topic uploads and uses artist, full title and duration',()=>{
  assert.deepEqual(recordingHint(video),{artist:song.artist,q:song.title})
  for (const change of [{title:'マルボロ'},{artist:'tuki cover'},{duration:245},{album:'Live at Tokyo'}]) {
    const other = {...song,...change}
    assert.equal(chooseRecording(video,[other]),null)
    assert.equal(chooseRecording(video,[other,song]),song)
  }
  assert.equal(chooseRecording({...video,duration:0},[song]),null)
  assert.equal(chooseRecording(video,[song,{...song,duration:235}]),null)
  assert.equal(chooseRecording(video,[{...song,synced:false},song]),song)
})
test('matches quoted and artist-prefixed uploads, withholding alternative performances',()=>{
  const single = {...song,title:'夜に駆ける',artist:'YOASOBI'}
  for (const title of ['YOASOBI「夜に駆ける」Official Music Video','YOASOBI – 夜に駆ける (Official MV)','夜に駆ける - YOASOBI']) {
    assert.equal(chooseRecording({...video,title,channel:'YOASOBI Official'},[single]),single)
  }
  for (const label of ['Live','cover','歌ってみた']) {
    assert.equal(chooseRecording({...video,title:'YOASOBI「夜に駆ける」'+label},[single]),null)
  }
})

const upload = {title:'ヨルシカ - 千鳥（OFFICIAL VIDEO）',channel:'ヨルシカ / n-buna Official',duration:251}
const timed = {id:3,title:'千鳥',artist:'ヨルシカ',album:'千鳥',duration:251,synced:true}

test('strips whole video labels in Japanese and Latin punctuation, preserving editions',()=>{
  for (const text of ['千鳥（OFFICIAL VIDEO）','千鳥 (Official Audio)','千鳥【MV】','【MV】千鳥',
    '千鳥 [OFFICIAL MUSIC VIDEO]', '千鳥 - Official Video','千鳥 Lyric Video','千鳥(MV) [Official Audio]']) {
    assert.equal(cleanTitle(text),'千鳥',text)
  }
  for (const text of ['Official Video','千鳥 - Live','千鳥 (Plover)','Video Games','Lemon (Acoustic)']) {
    assert.equal(cleanTitle(text),text)
  }
  assert.deepEqual(recordingHint(upload),{q:'千鳥',artist:'ヨルシカ'})
  assert.deepEqual(recordingHint({title:'米津玄師 Kenshi Yonezu - Lemon [MV]',channel:'米津玄師'}),{q:'Lemon',artist:'米津玄師'})
})

test('an exact runtime outranks near duplicates without accepting a different artist',()=>{
  const short = {...timed,id:1,duration:250}, long = {...timed,id:2,duration:252}
  assert.equal(chooseRecording(upload,[short,long]),null)
  assert.equal(chooseRecording(upload,[long,short,timed]),timed)
  assert.equal(chooseRecording(upload,[long,short,{...timed,artist:'Other'}]),null)
  assert.equal(chooseRecording({...upload,title:'ヨルシカ - 千鳥 (Live) [MV]'},[timed]),null)
})

test('recovers a romanized artist through a structured retry after a misleading first result',async()=>{
  const calls = []
  const other = {...timed,id:4,artist:'Other'}
  const en = {...timed,artist:'Yorushika'}
  const request = async (path,args)=>{
    calls.push([path,args])
    if (path === 'aliases') return {aliases:['Yorushika']}
    return {results:args.artist === en.artist ? [en] : [other]}
  }
  const found = await findRecordings(upload,request,new AbortController().signal)
  assert.equal(found.song,en)
  assert.deepEqual(found.options,[en,other])
  assert.ok(calls.some(([path,args])=>path==='match' && args.duration===251 && args.artist==='ヨルシカ'))
  assert.ok(calls.some(([path,args])=>path==='search' && args.artist==='Yorushika' && args.q==='千鳥'))
})

test('no extra requests after a match, no stale work after a video change',async()=>{
  let calls = 0
  const abort = new AbortController()
  const hit = await findRecordings(upload,async()=>{calls++;return {results:[timed]}},abort.signal)
  assert.equal(hit.song,timed)
  assert.equal(calls,1)
  await assert.rejects(findRecordings(upload,async()=>{
    calls++
    abort.abort()
    return {results:[]}
  },abort.signal),{name:'AbortError'})
  assert.equal(calls,2)
})

test('retains manual choices if artist lookup or exact metadata fails',async()=>{
  const wrongRuntime = {...timed,duration:305}
  const found = await findRecordings(upload,async path=>{
    if (path !== 'search') throw Error('unavailable')
    return {results:[wrongRuntime]}
  },new AbortController().signal)
  assert.equal(found.song,null)
  assert.deepEqual(found.options,[wrongRuntime])
})

test('alternate titles split bilingual labels and leave version names intact',()=>{
  assert.deepEqual(alternateTitles('千鳥 / Chidori (Official MV)'),['千鳥','Chidori'])
  assert.deepEqual(alternateTitles('Chidori（千鳥）'),['Chidori','千鳥'])
  assert.deepEqual(alternateTitles('マルボロ - Marlboro'),['マルボロ','Marlboro'])
  assert.deepEqual(alternateTitles('Kenshi Yonezu Lemon',['Kenshi Yonezu']),['Lemon'])
  for (const title of ['Lemon','Lemon Kenshi Yonezu','Dream / Part II','千鳥 - Live','千鳥 - カバー','千鳥（Remix）']) {
    assert.deepEqual(alternateTitles(title),[],title)
  }
})

test('bilingual upload metadata recovers missing candidates without guessing a recording',async()=>{
  for (const [title,channel,artist,alias,track,duration] of [
    ['米津玄師 - Lemon  Kenshi Yonezu','米津玄師 Kenshi Yonezu','米津玄師','Kenshi Yonezu','Lemon',256],
    ['ヨルシカ - 晴る / Yorushika - Sunny（OFFICIAL VIDEO）','ヨルシカ / n-buna Official','ヨルシカ','Yorushika','晴る',271],
  ]) {
    const clip = {title,channel,duration}
    const candidate = {...timed,title:track,artist,duration}
    const calls = []
    const found = await findRecordings(clip,async (path,args)=>{
      calls.push([path,args])
      if (path==='aliases') return {aliases:[alias]}
      return {results:args.q===track && args.artist===artist ? [candidate] : []}
    },new AbortController().signal)
    assert.deepEqual(found.options,[candidate])
    assert.equal(found.song,null)
    assert.ok(calls.filter(([,args])=>args.q && args.q!==recordingHint(clip).q).length<=2)
    assert.equal(new Set(calls.map(call=>JSON.stringify(call))).size,calls.length)
  }
})

test('retries respect throttling, equivalent aliases and early exact matches',async()=>{
  const calls = []
  const request = async (path,args)=>{
    calls.push([path,args])
    if (path==='aliases') return {aliases:['TUKI']}
    return {results:[]}
  }
  await findRecordings(video,request,new AbortController().signal)
  assert.ok(!calls.some(([,args])=>args.artist==='TUKI'))
  assert.equal(calls.filter(([path,args])=>path==='search' && args.q===video.title).length,2)
  calls.length = 0
  await assert.rejects(findRecordings(video,async (...args)=>{
    calls.push(args)
    throw Object.assign(Error('busy'),{status:429})
  },new AbortController().signal),/busy/)
  assert.equal(calls.length,1)
  calls.length = 0
  const hit = await findRecordings(video,async (...args)=>{
    calls.push(args)
    return {results:[song]}
  },new AbortController().signal)
  assert.equal(hit.song,song)
  assert.equal(calls.length,1)
})
