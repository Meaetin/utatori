import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { refrainContext, studyGroups } from '../public/groups.js'
import { createAnalyzer } from '../public/morph/engine.js'
import { resolveReadings } from '../public/readings.js'

const packed = await readFile(new URL('../public/morph/ipadic.bin', import.meta.url))
const analyze = await createAnalyzer(new Response(packed))

test('variations on a refrain add context without repeating the batch or adjacent lines',()=>{
  const lines = ['君が遠くで待っている','君が外で待っている','海を見る','君が僕を待っている。',
    '君が僕を待っている','君が遠くで待っている','花が僕を待っている'].map(text=>({text}))
  assert.deepEqual(refrainContext(lines,0,0),['君が僕を待っている。'])
})

function groups(line) {
  const {words} = resolveReadings(line, analyze(line))
  return studyGroups(line, words)
}

function expectGroups(expected) {
  const line = expected.join('')
  let offset = 0
  const ranges = expected.map(text => {
    const start = offset
    offset += text.length
    return {text, start, end:offset}
  })
  assert.deepEqual(groups(line), ranges, line)
}

test('study selections keep particles separate and join inflected forms', () => {
  expectGroups(['風','が','おもて','で','呼んでいる'])
  expectGroups(['私','は','酔い','に','酔った','振り'])
  expectGroups(['今日','も','行こう','よ'])
  expectGroups(['歌っていた'])
  expectGroups(['食べさせられなかった'])
  expectGroups(['悲しかった'])
})

test('independent verbs and case particles do not become verb endings', () => {
  expectGroups(['飲み','行こう'])
  expectGroups(['食べて','寝る'])
  expectGroups(['家','で','いる'])
  assert.deepEqual(groups('食べて、いる').map(g => g.text), ['食べて','いる'])
})

test('UTF-16 ranges preserve source text and skip standalone punctuation and spaces', () => {
  const line = '🌙 𠮷、ハ\u3099ラ！ABC １２3…'
  const result = groups(line)
  assert.deepEqual(result[0], {text:'𠮷',start:3,end:5})
  assert.equal(result.map(g => g.text).join(''), '𠮷ハ\u3099ラABC１２3')
  for (const group of result) assert.equal(line.slice(group.start,group.end), group.text)
  assert.deepEqual(groups('！　、🌙'), [])
})

test('without the analyzer the browser supplies word boundaries', () => {
  assert.deepEqual(studyGroups('🌙 Hello, 123!', []), [
    {text:'Hello',start:3,end:8},
    {text:'123',start:10,end:13},
  ])
})

test('without either tokenizer a lexical line remains selectable in full', () => {
  const original = Intl.Segmenter
  try {
    Intl.Segmenter = undefined
    const line = '🌙 風が、吹く'
    assert.deepEqual(studyGroups(line), [{text:line,start:0,end:line.length}])
    assert.deepEqual(studyGroups('…！？'), [])
    assert.deepEqual(studyGroups(''), [])
  } finally {
    Intl.Segmenter = original
  }
})
