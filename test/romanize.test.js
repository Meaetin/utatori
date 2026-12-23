import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {createAnalyzer} from '../public/morph/engine.js'
import {romanTitles,sameReading} from '../public/romanize.js'

const packed = await readFile(new URL('../public/morph/ipadic.bin',import.meta.url))
const analyze = await createAnalyzer(new Response(packed))
const titles = title => romanTitles(analyze(title))

test('title hints preserve verb endings, particles and kanji compounds',()=>{
  assert.deepEqual(titles('春ひさぎ'),['Haru Hisagi','HaruHisagi'])
  assert.deepEqual(titles('心に穴が空いた'),['Kokoro ni Ana ga Aita','KokoroniAnagaAita'])
  assert.deepEqual(titles('鳥にでもなりたい'),['Tori ni demo Naritai','TorinidemoNaritai'])
  assert.deepEqual(titles('浮遊物'),['Fuyuubutsu','Fuyubutsu'])
  assert.deepEqual(titles('海の幽霊'),['Umi no Yuurei','UminoYuurei','Umi no Yurei'])
})

test('romanizes kana and contractions even when the dictionary has no reading',()=>{
  assert.deepEqual(titles('千鳥'),['Chidori'])
  assert.deepEqual(titles('マルボロ'),['Maruboro'])
  assert.deepEqual(titles('マッチ'),['Matchi'])
  assert.ok(titles('東京フラッシュ').includes('Tokyo Furasshu'))
  assert.ok(titles('君はロックを聴かない').includes('Kimi wa Rokku wo Kikanai'))
  assert.ok(titles('あの夢をなぞって').includes('Ano Yume wo Nazotte'))
  assert.ok(titles('君へ').includes('Kimi e'))
  assert.ok(titles('猫とABC').includes('Neko to ABC'))
})

test('skips non-Japanese and incomplete readings, and limits query length',()=>{
  for (const title of ['', 'Lemon', 'ABC 123', '𠮷春', '！']) assert.deepEqual(titles(title),[])
  assert.deepEqual(romanTitles([{text:'し'.repeat(100),reading:''}]),[])
})

test('compares romanized aliases ignoring punctuation, accents and common long vowels',()=>{
  for (const [a,b] of [
    ['Umi no Yūrei','UMINO-YUUREI'],['Tōkyō','Toukyou'],['Fuyuubutsu','Fuyubutsu'],
    ['Kokoro ni ana ga aita','Kokoroni-AnagaAita'],['Ｈａｒｕ・Ｈｉｓａｇｉ','Haru Hisagi'],
  ]) assert.equal(sameReading(a,b),true,a)
  for (const [a,b] of [
    ['Haru Hisagi','Haru'],['Yoru','Yori'],['Yoru','Yoru (live)'],['冬Yoru','Yoru'],
    ['',''],[' - ','!'],['春','春'],
  ]) assert.equal(sameReading(a,b),false,a)
})
