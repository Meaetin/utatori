import test from 'node:test'
import assert from 'node:assert/strict'
import { learning } from '../worker/learning.js'

function request(action, data) {
  return new Request('https://example.test/api/' + action, {
    method: 'POST', body: JSON.stringify(data),
  })
}

const mock = response => ({ AI: { run: async () => ({ response }) } })
const line = '🌙ふと気がつく'
const word = { line, scope:'word', units:['ふと','気がつく'], offset:5 }
const whole = { ...word, scope:'sentence', offset:2 }
const study = {
  glosses: {u2:'to notice'}, literal: 'attention arrives',
  grammar: '気 marks awareness and が marks it as the subject.', translation: 'Suddenly I notice.',
  example: { japanese: '間違いに気がつく。', kana: 'まちがいにきがつく。', english: 'I notice a mistake.' },
}

test('translates in one bounded call and annotates only the original kanji groups', async () => {
  const lines = ['  忘れた日！', 'またね', 'またね']
  let calls = 0
  const res = await learning(request('translate', { before: '昨日', lines, after: '明日', related:['昨日の記憶'] }), {
    AI: { async run(model, options) {
      calls++
      assert.match(model, /^@cf\//)
      assert.ok(options.max_tokens <= 1500)
      assert.equal(options.response_format.type, 'json_schema')
      const input = JSON.parse(options.messages[1].content)
      assert.equal(input.before, '昨日')
      assert.equal(input.after, '明日')
      assert.deepEqual(input.related,['昨日の記憶'])
      assert.equal(input.lines.line1, lines[0])
      return { response: {
        line1: { english: 'The day I forgot!', kana: 'わすれたヒ' },
        line2: { english: 'See you', kana: 'またね' },
        line3: { english: 'Bye for now', kana: 'またね' },
      } }
    } },
  })
  assert.equal(calls, 1)
  assert.equal(res.status, 200)
  const output = await res.json()
  assert.deepEqual(output.lines.map(row => row.parts.map(p => p.text).join('')), lines)
  assert.deepEqual(output.lines[0].parts.map(p => p.reading), ['', 'わす', '', 'ひ', ''])
  assert.equal(output.lines[2].english, 'Bye for now')
})

test('misaligned or invalid readings never shift onto a different word', async () => {
  const res = await learning(request('translate', { lines: ['君と僕', '猫'] }), mock(JSON.stringify({
    line1:{ english: 'You and I', kana: 'ぼく' }, line2:{ english: 'Cat', kana: 'neko' },
  })))
  const { lines } = await res.json()
  assert.ok(lines.every(row => row.parts.every(p => p.reading === '')))
})

test('study anchors Japanese phrase to the tapped UTF-16 character and gives a new example', async () => {
  const res = await learning(request('study', word), {
    AI: { async run(_, options) {
      const { focus } = JSON.parse(options.messages[1].content)
      assert.deepEqual(focus, { id:'u2', text:'気がつく', left:'🌙ふと', right:'' })
      return { response: study }
    } },
  })
  assert.equal(res.status, 200)
  const result = await res.json()
  assert.equal(result.sentence, line)
  assert.deepEqual(result.words, [{text:'気がつく', reading:'', meaning:study.glosses.u2}])
  assert.equal(result.contextBefore, 0)
  assert.equal(result.example.parts.map(p => p.text).join(''), study.example.japanese)
  assert.equal(result.example.parts[0].reading, 'まちが')
})

test('invalid batches, context and offsets never reach AI', async () => {
  let calls = 0
  for (const [action, data] of [
    ['translate', { lines: [] }], ['translate', { lines: Array(9).fill('猫') }],
    ['translate', { lines: [''] }], ['translate', { lines: ['猫'.repeat(201)] }],
    ['translate', { lines: ['猫'], before: {} }], ['study', { ...word, offset: -1 }],
    ['translate', { lines:['猫'], related:['a','b','c','d'] }], ['study',{ ...word,related:[null] }],
    ['study', { ...word, offset: line.length }], ['study', { ...word, offset: '1' }],
  ]) {
    const res = await learning(request(action, data), { AI: { run() { calls++ } } })
    assert.equal(res.status, 400)
  }
  assert.equal(calls, 0)
})

test('rejects missing lines, invalid JSON, and incomplete explanations', async () => {
  for (const output of [null, '{', { lines: [] }]) {
    const res = await learning(request('translate', { lines: ['夜'] }), mock(output))
    assert.equal(res.status, 502)
  }
  for (const output of [null, '{', { ...study, glosses: {u2:''} }, { ...study, glosses: {u1:'wrong unit'} }, { ...study, example:null }]) {
    const res = await learning(request('study', word), mock(output))
    assert.equal(res.status, 502)
  }
})

test('maps missing binding, daily quota, busy and provider errors without leaking details', async () => {
  const input = () => request('translate', { lines: ['夏'] })
  assert.equal((await learning(input(), {})).status, 503)
  for (const [code, status, pattern] of [[3036, 429, /UTC/], [3040, 429, /busy/], [5035, 503, /free/], [500, 503, /temporarily/]]) {
    const res = await learning(input(), { AI: { run() { throw new Error(code + ': private details') } } })
    assert.equal(res.status, status)
    const { error } = await res.json()
    assert.match(error, pattern)
    assert.doesNotMatch(error, /private details/)
  }
})

test('sentence context uses adjacent original text only when needed', async () => {
  const after = 'そこにいたことに'
  const response = await learning(request('study', {...whole, before:'風の中', after}),
    mock({...study, glosses:{u1:'suddenly',u2:'notice'}, includeBefore:false, includeAfter:true}))
  assert.equal((await response.json()).sentence, line + '\n' + after)
})

test('example readings include adjacent compounds and exclude following okurigana', async () => {
  const result = {...study, example:{
    japanese:'彼は子供扱いを嫌がる。', kana:'かれはこどもあつかいをいやがる', english:'He dislikes being treated like a child.'
  }}
  const response = await learning(request('study', word),mock(result))
  assert.deepEqual((await response.json()).example.parts.filter(p=>p.reading), [
    {text:'彼',reading:'かれ'}, {text:'子供扱',reading:'こどもあつか'}, {text:'嫌',reading:'いや'}
  ])
})

const repeated = {
  line: '私は酔いに酔った振り', scope: 'word', offset: 5,
  units: ['私','は','酔い','に','酔った','振り'],
  dictionary: {word:'酔っ', lemma:'酔う', reading:'よう', gloss:'to get drunk'},
  english: 'I pretended to be drunk.',
}

test('an inflected stem anchors to the second occurrence without asking AI to copy Japanese', async () => {
  let calls = 0
  const res = await learning(request('study', {...repeated, offset:6}), {
    AI: { async run(_, options) {
      calls++
      const input = JSON.parse(options.messages[1].content)
      assert.deepEqual(input.focus, {id:'u5', text:'酔った', left:'私は酔いに', right:'振り'})
      assert.deepEqual(Object.values(input.units), repeated.units)
      assert.deepEqual(input.dictionary, repeated.dictionary)
      assert.equal(input.english, repeated.english)
      assert.deepEqual(options.response_format.json_schema.required, ['glosses','literal','grammar','example'])
      assert.deepEqual(options.response_format.json_schema.properties.glosses.required, ['u5'])
      return {response:{
        ...study, phrase:'酔い', words:[{text:'酔う'}], translation:'Different English.',
        glosses:{u5:'got drunk'}, includeBefore:true, includeAfter:true,
      }}
    } },
  })
  assert.equal(calls, 1)
  assert.equal(res.status, 200)
  const result = await res.json()
  assert.equal(result.phrase, '酔った')
  assert.equal(result.sentence, repeated.line)
  assert.equal(result.meaning, 'got drunk')
  assert.deepEqual(result.words, [{text:'酔った',reading:'',meaning:'got drunk'}])
  assert.equal(result.translation, repeated.english)
})

test('sentence uses exact source, occurrence-specific glosses and the shared line translation', async () => {
  const text = '「まだ、まだ 夢！」'
  const english = 'Still, still a dream!'
  const data = {scope:'sentence', line:text, before:text, after:'別の行', offset:1, units:['まだ','まだ','夢'], english}
  const res = await learning(request('study', data), {
    AI: { async run(_, options) {
      const schema = options.response_format.json_schema.properties
      assert.deepEqual(schema.glosses.required, ['u1','u2','u3'])
      assert.ok(!schema.meaning && !schema.translation && !schema.phrase && !schema.words)
      return {response: {
        ...study, includeBefore:true, includeAfter:false,
        glosses:{ u3:'dream', u2:'still (repeated)', u1:'still' },
      }}
    } },
  })
  const result = await res.json()
  assert.equal(result.phrase, text)
  assert.equal(result.sentence, text + '\n' + text)
  assert.equal(result.contextBefore, 1)
  assert.equal(result.translation, english)
  assert.equal(result.meaning, english)
  assert.deepEqual(result.words.map(w => w.text), data.units)
  assert.deepEqual(result.words.map(w => w.meaning), ['still','still (repeated)','dream'])
})

test('kana-only words and a previously untranslated sentence can be studied', async () => {
  const data = {scope:'word', line:' ここ？そこ。', offset:4, units:['ここ','そこ']}
  const response = await learning(request('study', data), mock(study))
  assert.equal((await response.json()).phrase, 'そこ')
  const res = await learning(request('study', {...data, scope:'sentence',offset:1}),
    mock({...study, glosses:{u1:'here',u2:'there'}, includeBefore:true, includeAfter:true}))
  const result = await res.json()
  assert.equal(result.contextBefore, 0)
  assert.equal(result.sentence, data.line)
  assert.equal(result.meaning, study.translation)
  assert.equal(result.translation, study.translation)
})

test('invalid source units, scope, offsets, English and dictionary hints fail before inference', async () => {
  let calls = 0
  const bad = [
    {scope:'fragment'}, {units:undefined}, {units:[]}, {units:[12]}, {units:['ふと','気がつく','気がつく']},
    {units:['気がつく']}, {units:['ふと','気','つく']}, {units:['ふと','気が']},
    {units:['気がつく','ふと']}, {units:['ふと','気が付く']}, {units:['🌙','ふと','気がつく']},
    {offset:0}, {scope:'sentence',offset:4}, {line:'ふと3気がつく'},
    {line:'ふと、気がつく',offset:2}, {english:42}, {english:'x'.repeat(601)},
    {dictionary:{...repeated.dictionary,word:'ふと'}},
    {dictionary:{...repeated.dictionary,word:'気',lemma:123}},
    {dictionary:{...repeated.dictionary,word:'気',reading:'latin'}},
  ]
  for (const fields of bad) {
    const result = await learning(request('study', {...word,...fields}), {AI:{run() { calls++ }}})
    assert.equal(result.status, 400, JSON.stringify(fields))
  }
  assert.equal(calls, 0)
})

test('a missing unit gloss never shifts the remaining meanings onto another word', async () => {
  const response = await learning(request('study', whole), mock({...study,glosses:{u2:'notice'}}))
  assert.equal(response.status, 502)
})
