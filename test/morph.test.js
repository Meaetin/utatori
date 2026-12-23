import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import kuromoji from 'kuromoji'
import { createAnalyzer } from '../public/morph/engine.js'

const packed = await readFile(new URL('../public/morph/ipadic.bin', import.meta.url))
const analyze = await createAnalyzer(new Response(packed))

test('IPADIC segments adjoining kanji and preserves time compounds', () => {
  const readings = line => analyze(line).map(w => [w.text, w.reading])
  assert.deepEqual(readings('僕今でも').slice(0,2), [['僕','ぼく'], ['今','いま']])
  assert.deepEqual(readings('あの日今でも').find(([word]) => word === '今'), ['今','いま'])
  for (const [line, word, reading] of [
    ['今でも', '今', 'いま'], ['今週', '今週', 'こんしゅう'], ['今日', '今日', 'きょう'],
    ['今夜', '今夜', 'こんや'], ['昨今でも', '昨今', 'さっこん'], ['人気', '人気', 'にんき'],
  ]) assert.deepEqual(readings(line)[0], [word, reading])
})

test('surface reading and dictionary form are distinct for inflected verbs', () => {
  assert.deepEqual(analyze('歌っていた')[0], {
    text:'歌っ', start:0, end:2, reading:'うたっ', lemma:'歌う', pos:'動詞',
  })
  assert.equal(analyze('キラキラ')[0].reading, 'きらきら')
})

test('every UTF-16 code unit survives emoji, rare kanji, punctuation and unknown words', () => {
  for (const line of ['', '🌙🌕今日', '👍🏽すごい', '👨‍👩‍👧‍👧私', '𠮷𠮷今でも', 'ABC  猫、春。\tZ', 'ハ\u3099ラ']) {
    let offset = 0
    for (const token of analyze(line)) {
      assert.equal(token.start, offset)
      assert.ok(token.end > token.start)
      assert.equal(line.slice(token.start, token.end), token.text)
      assert.match(token.reading, /^[\p{Script=Hiragana}ー]*$/u)
      offset = token.end
    }
    assert.equal(offset, line.length)
  }
  assert.equal(analyze('🌙🌕今でも')[1].start, 4)
  assert.equal(analyze('XYZ')[0].reading, '')
})

test('compact build agrees with the unmodified Kuromoji tokenizer', async () => {
  const dicPath = fileURLToPath(new URL('../node_modules/kuromoji/dict/', import.meta.url))
  const upstream = await new Promise((resolve, reject) =>
    kuromoji.builder({dicPath}).build((error, t) => error ? reject(error) : resolve(t)))
  for (const line of [
    '彼女は今でもここで待っている。', '食べてしまったらどうしよう', '今夜は風が強くなった。',
    '昨日の人気商品を見よう', '今日も人気のない道を歩く。', '昨今でも', '僕今でも',
    '誰かが花に水をやる。夢を見る。', 'さっき東京駅で会った。', 'ABC 123 きらきら',
  ]) {
    const expected = upstream.tokenize(line).map(t => [
      t.surface_form, t.basic_form === '*' ? t.surface_form : t.basic_form, t.pos,
      (t.reading || '').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0)-96)).replace(/[^\p{Script=Hiragana}ー]/gu, ''),
    ])
    assert.deepEqual(analyze(line).map(t => [t.text,t.lemma,t.pos,t.reading]), expected, line)
  }
})

test('a missing dictionary is reported rather than guessed', async () => {
  await assert.rejects(createAnalyzer(new Response(null, {status:404})), /dictionary unavailable/)
})
