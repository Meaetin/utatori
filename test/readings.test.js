import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createAnalyzer} from '../public/morph/engine.js'
import {lookup,resolveReadings,correctionKey,readingAt,studyReadings,wordAt} from '../public/readings.js'
import {readingParts} from '../public/kana.js'

const analyze = await createAnalyzer(new Response(readFileSync('public/morph/ipadic.bin')))
const variants = JSON.parse(readFileSync('public/dict/variants.json'))
const resolve = (text,ai,edits) => resolveReadings(text,analyze(text),readingParts(text,ai),variants,edits)

test('rejects an attested but wrong prefix in 今でも without changing other compounds', () => {
  for (const [text,wrong,expected] of [
    ['今でも','こんでも','いまでも'],['今週','いましゅう','こんしゅう'],['今大会','いまたいかい','こんたいかい'],
    ['昨今でも','さくいまでも','さっこんでも'],['今日','きょお','きょう'],['今月','いまつき','こんげつ'],
    ['あの人','あのにん','あのひと'],['一人','いちにんん','ひとり'],['二人','ににんん','ふたり'],
  ]) {
    const {parts} = resolve(text,wrong)
    assert.equal(readingAt(parts,0,text.length),expected,text)
  }
})

test('uses contextual alternatives attested in JMdict and protects okurigana', () => {
  assert.equal(resolve('人気','ひとけ').words[0].reading,'ひとけ')
  assert.equal(resolve('人気','ひとけけ').words[0].reading,'にんき')
  assert.equal(resolve('人気のない道','にんきのないみち').words[0].reading,'ひとけ')
  assert.equal(resolve('明日','あす').words[0].reading,'あす')
  const result = resolve('絡まって','からままって')
  assert.equal(result.parts.find(x=>x.text==='絡').reading,'から')
  assert.equal(result.parts.map(p=>p.text).join(''),'絡まって')
})

test('only the corrected occurrence inherits a sung reading, including phrase and words', () => {
  const text = '今でも今でも'
  const song = {id:15,lines:[{text,time:5},{text,time:9}]}
  const choices = {}
  const original = resolve(text,'こんでもこんでも')
  const first = wordAt(original.words,0)
  choices[correctionKey(song,0,first)] = 'イマァ'
  const corrected = resolve(text,'こんでもこんでも', w=>choices[correctionKey(song,0,w)])
  assert.equal(readingAt(corrected.parts,0,6),'いまぁでもいまでも')
  assert.equal(choices[correctionKey(song,1,first)],undefined)
  assert.equal(choices[correctionKey({...song,id:16},0,first)],undefined)
  const note = {phrase:'今でも',reading:'こんでも',words:[{text:'今',reading:'こん'},{text:'でも'}]}
  const shown = studyReadings(note,text,0,corrected.parts)
  assert.equal(shown.reading,'いまぁでも')
  assert.equal(shown.words[0].reading,'いまぁ')
  assert.equal(studyReadings(note,text,4,corrected.parts).reading,'いまでも')
})

test('compound examples provide readings and senses, with restricted forms separated', () => {
  const lookup = w => JSON.parse(readFileSync('public/dict/'+(w.codePointAt(0)%32)+'.json'))[w]
  assert.deepEqual(lookup('今でも')[0],['いまでも','even now'])
  assert.ok(lookup('人気').some(([r,s])=>r==='にんき' && s.includes('popularity')))
  assert.ok(lookup('人気').some(([r,s])=>r==='ひとけ' && s.includes('sign of life')))
  assert.ok(JSON.parse(readFileSync('public/dict/related.json'))['今'].some(([w,r])=>w==='今週' && r==='こんしゅう'))
})

test('the dictionary hint distinguishes pretending from a physical swing', async t => {
  t.mock.method(globalThis,'fetch',async url => new Response(readFileSync('public'+url)))
  const line = '私は酔いに酔った振り'
  const word = wordAt(resolve(line).words,8)
  assert.deepEqual((await lookup(word,line)).entries[0],['ふり','to pretend'])
  assert.deepEqual((await lookup({...word,start:0},'振り')).entries[0],['ふり','swing'])
})
