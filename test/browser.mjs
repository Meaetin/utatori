import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import test from 'node:test'
import { devices, webkit } from 'playwright'

const song = {
  id: 77, title: '夏の旅', artist: 'Demo Duo', album: 'Sample', duration: 90, synced: true,
  lines: [{ text: '夏が来た', time: 0 }, { text: '海に行こう', time: 15 }, { text: '波の音', time: 40 }],
}
const translated = [
  { english: 'Summer is here', parts: [{ text: '夏', reading: 'なつ' }, { text: 'が' }, { text: '来', reading: 'き' }, { text: 'た' }] },
  { english: 'Let’s go to the sea', parts: [{ text: '海', reading: 'うみ' }, { text: 'に' }, { text: '行', reading: 'い' }, { text: 'こう' }] },
  { english: 'The sound of waves', parts: [{ text: '波', reading: 'なみ' }, { text: 'の' }, { text: '音', reading: 'おと' }] },
]
const note = {
  phrase: '行こう', reading: 'いこう', meaning: 'Let’s go', literal: 'shall go',
  grammar: 'The volitional form invites someone to join you.',
  sentence: song.lines[1].text, translation: 'Shall we head to the beach?',
  words: [{ text: '行こう', reading: 'いこう', meaning: 'let’s go' }],
  example: { parts: [{ text: '駅', reading: 'えき' }, { text: 'に行こう' }], english: 'Let’s go to the station.' },
}
const units = ['海', 'に', '行こう']
const inflectedLine = '私は酔いに酔った振り'

function studyNote({ line, offset, scope }) {
  if (line === inflectedLine) {
    return {
      ...note, phrase: '酔った', reading: 'よった', meaning: 'got drunk', sentence: line,
      words: [{ text: '酔った', reading: 'よった', meaning: 'got drunk' }],
    }
  }
  if (scope === 'sentence') {
    return {
      ...note, phrase: line, reading: 'うみにいこう', meaning: note.translation,
      words: units.map((text, i) => ({ text, reading: '', meaning: ['sea', 'toward', 'let’s go'][i] })),
    }
  }
  if (offset === 1) {
    return {
      ...note, phrase: 'に', reading: 'に', meaning: 'toward',
      words: [{ text: 'に', reading: 'に', meaning: 'toward' }],
    }
  }
  return note
}

test('iPhone WebKit follows and studies a song in a private session', { timeout: 60000 }, async t => {
  const passphrase = crypto.randomUUID()
  const server = spawn(process.execPath, ['scripts/local.js'], {
    cwd: new URL('../', import.meta.url), env: { ...process.env, PORT: '0', PASSPHRASE: passphrase },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => server.kill())
  const [ready] = await once(server.stdout, 'data')
  const origin = ready.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
  assert.ok(origin, 'Local server did not announce a loopback address')
  const browser = await webkit.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ ...devices['iPhone 15'], reducedMotion: 'reduce' })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => {
    if (!response.ok()) errors.push(new URL(response.url()).pathname + ' ' + response.status())
  })
  const query = []
  const studies = []
  const batches = []
  await page.route(origin + '/api/search?*', route => {
    query.push(new URL(route.request().url()).searchParams.get('q'))
    return route.fulfill({ json: { results: [song] } })
  })
  await page.route(origin + '/api/song?*', route => route.fulfill({ json: song }))
  await page.route(origin + '/api/cover?*', route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#645"/></svg>',
  }))
  await page.route(origin + '/api/translate', route => {
    batches.push(route.request().postDataJSON().lines)
    return route.fulfill({ json: { lines: translated } })
  })
  await page.route(origin + '/api/study', route => {
    const request = route.request().postDataJSON()
    studies.push(request)
    return route.fulfill({ json: studyNote(request) })
  })

  const el = selector => page.locator(selector)
  const tap = selector => el(selector).tap()
  const fitsScreen = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.goto(origin)
  await el('#key').fill(passphrase)
  await tap('#enter')
  await el('#query, #message:not(:empty)').first().waitFor()
  assert.deepEqual(errors, [])
  assert.equal(await el('#message').count(), 0, 'Login did not open the library')
  await fitsScreen()
  await tap('#lyrics-only')
  await el('#query').fill(song.title)
  await tap('#search .go')
  await page.getByRole('button', { name: /Demo Duo/ }).tap()
  assert.ok(query.includes(song.title))
  await el('#lines').getByText(translated[1].english).waitFor()
  assert.deepEqual(batches, [song.lines.map(row => row.text)])
  const lyricGroup = el('.line[role="group"][data-line="1"]')
  await lyricGroup.locator('button.lyric-word[data-start="2"] span[data-char="2"]').waitFor()
  assert.deepEqual(await lyricGroup.locator('button.lyric-word').evaluateAll(buttons =>
    buttons.map(button => Array.from(button.querySelectorAll('span[data-char]'), c => c.textContent).join(''))), units)
  assert.equal(await lyricGroup.locator('button.english').textContent(), translated[1].english)
  await fitsScreen()
  const reading = el('[data-line="1"] rt').first()
  await reading.waitFor()
  assert.equal(await reading.textContent(), 'うみ')
  await tap('#reading')
  await reading.waitFor({ state: 'hidden' })
  await tap('#reading')
  await reading.waitFor()

  await tap('#sync')
  await tap('#plus')
  assert.equal(await el('#adjusted').textContent(), '0:01')
  await tap('#picks [data-id="1"]')
  await el('[data-line="1"][aria-current="true"]').waitFor()
  await page.waitForFunction(() => Number(document.querySelector('#bar').value) > 15)
  await page.getByRole('button', { name: 'Pause lyrics' }).tap()
  assert.ok(Number(await el('#bar').inputValue()) > 15)
  const dictionaryReady = Promise.withResolvers()
  const explanation = Promise.withResolvers()
  await page.route(/\/dict\/\d+\.json$/, async route => {
    await dictionaryReady.promise
    await route.continue()
  }, { times: 1 })
  await page.route(origin + '/api/study', async route => {
    await explanation.promise
    await route.fulfill({status:503, json:{error:'AI is busy.'}})
  }, { times: 1 })
  await tap('[data-line="1"] span[data-char="2"]')
  const loading = el('#summary [role="status"]')
  await loading.waitFor()
  assert.match(await loading.textContent(), /AI explanation/)
  await el('#study-picker button[data-start="2"][aria-pressed="true"]').waitFor()
  assert.equal(await loading.evaluate(e=>getComputedStyle(e,'::before').animationName),'none')
  assert.equal(await el('#lesson').getAttribute('aria-busy'),'true')
  dictionaryReady.resolve()
  await el('#edit-reading').waitFor()
  assert.ok(await loading.isVisible(), 'Keep the AI status after dictionary lookup')
  explanation.resolve()
  await el('#summary [role="alert"]').waitFor()
  assert.equal(await loading.count(),0)
  assert.equal(await el('#lesson').getAttribute('aria-busy'),'false')
  assert.equal(errors.pop(),'/api/study 503')
  const slowRequest = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route(origin+'/api/study', async route => {
    slowRequest.resolve()
    await release.promise
    await route.fulfill({json:{...note,phrase:'stale'}})
  }, {times:1})
  await tap('#summary button')
  await slowRequest.promise
  await loading.waitFor()
  await tap('#sheet button.round')
  await tap('[data-line="1"] span[data-char="2"]')
  await el('#sheet .phrase').waitFor()
  const staleResponse = page.waitForResponse(origin+'/api/study')
  release.resolve()
  await (await staleResponse).finished()
  assert.equal(await loading.count(),0)
  assert.equal(await el('#lesson').getAttribute('aria-busy'),'false')
  assert.equal(studies.length, 1)
  const { dictionary: hint, ...firstRequest } = studies[0]
  assert.deepEqual(firstRequest, {
    line: song.lines[1].text, offset: 2, units, scope: 'word', english: translated[1].english,
    before: song.lines[0].text, after: song.lines[2].text,
  })
  if (hint) assert.ok(note.phrase.includes(hint.word))
  assert.equal(await el('#sheet .phrase').textContent(), note.phrase)
  assert.equal(await el('#sheet .meaning').textContent(), note.meaning)
  assert.equal(await el('#summary .pronunciation').textContent(), note.reading)
  await el('#sheet').getByText(translated[1].english, { exact: true }).first().waitFor()
  assert.equal(await el('#sheet').getByText(note.translation).count(), 0)
  await page.getByText(note.grammar).waitFor()
  await page.getByText(note.example.english).waitFor()
  await fitsScreen()
  await tap('#study-picker button[data-start="1"]')
  await el('#summary .phrase').filter({ hasText: /^に$/ }).waitFor()
  assert.equal(await el('#study-picker button[data-start="1"]').getAttribute('aria-pressed'), 'true')
  assert.equal(studies.at(-1).offset, 1)
  assert.equal(studies.at(-1).scope, 'word')
  assert.deepEqual(studies.at(-1).units, units)
  assert.equal(await el('#summary .meaning').textContent(), 'toward')
  await tap('#whole-sentence')
  await el('#summary .phrase').filter({ hasText: song.lines[1].text }).waitFor()
  assert.equal(studies.at(-1).scope, 'sentence')
  assert.equal(studies.at(-1).offset, 0)
  assert.equal(studies.at(-1).english, translated[1].english)
  assert.deepEqual(studies.at(-1).units, units)
  assert.equal(await el('#summary .meaning').textContent(), translated[1].english)
  assert.deepEqual(await el('#lesson .words b').allTextContents(), units)
  assert.equal(await el('#lesson .words div:last-child span:last-child').textContent(), note.meaning)
  assert.equal(await el('#sheet').getByText(note.translation).count(), 0)
  assert.equal(studies.length, 3)
  await fitsScreen()
  await page.getByRole('button', { name: 'Close' }).tap()
  await el('#sheet').waitFor({ state: 'hidden' })
  await lyricGroup.locator('button.english').tap()
  await el('#summary .phrase').filter({ hasText: song.lines[1].text }).waitFor()
  assert.equal(await el('#summary .meaning').textContent(), translated[1].english)
  assert.equal(studies.length, 3, 'The English button reopens the cached sentence explanation')
  await tap('#sheet button.round')
  await tap('#run')
  await tap('[data-line="1"] span[data-char="2"]')
  await el('#sheet .phrase').waitFor()
  await page.evaluate(() => {
    const actual = Date.now
    Date.now = () => actual() + 26000
  })
  await el('[data-line="2"][aria-current="true"]').waitFor()
  assert.equal(await el('#sheet .phrase').textContent(), note.phrase)
  await page.getByRole('button', { name: 'Close' }).tap()
  await el('#follow:disabled').waitFor()
  await tap('#sync')
  await page.waitForFunction(() => document.querySelector('#adjusted').textContent === document.querySelector('#elapsed').textContent)
  await el('#picks .on[data-id="2"]').waitFor()
  await page.getByRole('button', { name: 'Close' }).tap()
  await tap('#back')
  await el('#query').fill('')
  await page.getByText('Recently opened').waitFor()
  await tap('#results .read-only')
  await el('#lines').getByText(translated[1].english).waitFor()
  await tap('[data-line="1"] span[data-char="2"]')
  await el('#sheet .phrase').waitFor()
  assert.equal(studies.length, 3, 'Reopening a saved explanation should not use more AI')
  assert.equal(batches.length, 1, 'Reopening a saved translation should not use more AI')
  await page.getByRole('button', { name: 'Close' }).tap()
  await tap('#back')
  await tap('#clear')
  await el('#clear').waitFor({ state: 'hidden' })
  await page.reload()
  await el('#query').waitFor()
  assert.equal(await el('#clear').count(), 0)
  assert.equal(await page.getByText(song.title).count(), 0)
  await page.route(origin + '/api/search?*', route => route.fulfill({json:{results:[]}}))
  await tap('#lyrics-only')
  await el('#query').fill('未収録 & B-side')
  await tap('#search .go')
  await page.getByText(/No lyrics found/).waitFor()
  const external = el('#results .lyric-links a')
  assert.equal(await external.count(),2)
  assert.equal(await external.first().getAttribute('target'),'_blank')
  assert.equal(new URL(await external.first().getAttribute('href')).searchParams.get('q'),'site:petitlyrics.com/lyrics/ 未収録 & B-side')
  await el('#query').fill('')
  assert.equal(await external.count(),0)
  const retries = []
  await page.route(origin+'/api/search?*',route=>{
    const q = new URL(route.request().url()).searchParams.get('q')
    retries.push(q)
    return route.fulfill({json:{results:q==='晴る' ? [song] : []}})
  },{times:3})
  await el('#query').fill('晴る / Sunny')
  await tap('#search .go')
  await el('#results .song').filter({hasText:song.title}).waitFor()
  assert.deepEqual(retries,['晴る / Sunny','晴る','Sunny'])
  await el('#query').fill('')
  const plainSong = {...song, id:21024502, synced:false, lines:song.lines.map(l => ({...l,time:null}))}
  plainSong.lines.push({text:'♪', time:null})
  await page.route(origin + '/api/song?*', route => route.fulfill({json:plainSong}))
  await tap('.song')
  await page.getByText(/Untimed lyrics/).waitFor()
  await page.getByText('Instrumental').waitFor()
  assert.deepEqual(batches.at(-1),song.lines.map(row => row.text))
  assert.equal(await el('[data-line="3"] button:enabled').count(), 0)
  assert.equal(await el('#clock').isVisible(), false)
  await tap('[data-line="1"] span[data-char="2"]')
  await el('#sheet .phrase').waitFor()
  await page.getByRole('button', { name: 'Close' }).tap()
  await tap('#back')

  // A tap on the past-tense ending selects the second occurrence of the verb.
  const inflected = { ...plainSong, lines: [{ text: inflectedLine, time: null }] }
  const english = 'I pretended to be completely drunk'
  await page.route(origin + '/api/song?*', route => route.fulfill({ json: inflected }), { times: 1 })
  await page.route(origin + '/api/translate', route => route.fulfill({
    json: { lines: [{ english, parts: [{ text: inflectedLine }] }] },
  }), { times: 1 })
  await tap('#results .read-only')
  await el('#lines').getByText(english).waitFor()
  await tap('[data-line="0"] span[data-char="7"]')
  await el('#summary .phrase').waitFor()
  assert.equal(await el('#summary .phrase').textContent(), '酔った')
  await el('#study-picker button[data-start="5"][aria-pressed="true"]').waitFor()
  const selected = studies.at(-1)
  assert.equal(selected.line, inflectedLine)
  assert.equal(selected.scope, 'word')
  assert.ok(selected.offset >= 5 && selected.offset < 8)
  assert.ok(selected.units.includes('酔った'))
  assert.equal(selected.dictionary?.lemma, '酔う')
  const completed = studies.length
  await tap('#sheet button.round')
  await tap('[data-line="0"] span[data-char="5"]')
  await el('#summary .phrase').waitFor()
  assert.equal(await el('#summary .phrase').textContent(), '酔った')
  assert.equal(studies.length, completed, 'The stem and ending must use the same cached explanation')
  await tap('#sheet button.round')
  await tap('#back')

  // A prior session cached the wrong prefix reading both in the lyric and in study.
  const nowSong = {...song, lines:[{text:'今でも',time:0},{text:'今でも',time:10}]}
  const wrong = {english:'even now',parts:[{text:'今',reading:'こん'},{text:'でも'}]}
  const wrongNote = {...note, phrase:'今', reading:'こん', sentence:'今でも', meaning:'now',
    words:[{text:'今',reading:'こん',meaning:'now'}]}
  await page.evaluate(({song,wrong,note}) => {
    localStorage.setItem('song:history',JSON.stringify([{
      song, text:'今でも\n今でも', translations:{0:wrong,1:wrong}, notes:{'0-0':note}
    }]))
  }, {song:nowSong,wrong,note:wrongNote})
  await page.route(origin+'/api/song?*',route=>route.fulfill({json:nowSong}))
  let retranslated = 0
  await page.route(origin+'/api/translate', route => {
    retranslated++
    return route.fulfill({json:{lines:[wrong,wrong]}})
  })
  let dictionary
  await page.route(origin+'/api/study',route=>{
    dictionary = route.request().postDataJSON().dictionary
    return route.fulfill({json:wrongNote})
  })
  await page.reload()
  await tap('#results .read-only')
  const first = el('[data-line="0"] rt')
  await first.waitFor()
  assert.equal(retranslated,1)
  assert.equal(await first.textContent(),'いま')
  await tap('[data-line="0"] span[data-char="0"]')
  await el('#summary .phrase').waitFor()
  assert.equal(dictionary.reading,'いま')
  assert.equal(await el('#summary .phrase').textContent(),'今')
  assert.equal(await el('.pronunciation').textContent(),'いま')
  await tap('.variants summary')
  await el('.variants').getByText('こんしゅう').waitFor()
  await fitsScreen()
  await tap('#edit-reading')
  await el('#kana').fill('bad123')
  await tap('#change-reading .primary')
  await el('.edit-error:not(:empty)').waitFor()
  await el('#kana').fill('イマァ')
  await tap('#change-reading .primary')
  assert.equal(await first.textContent(),'いまぁ')
  assert.equal(await el('.pronunciation').textContent(),'いまぁ')
  assert.equal(await el('[data-line="1"] rt').textContent(),'いま')
  await page.reload()
  await tap('#results .read-only')
  await first.waitFor()
  assert.equal(await first.textContent(),'いまぁ')
  assert.equal(retranslated,1)
  await tap('[data-line="0"] span[data-char="0"]')
  await tap('#edit-reading')
  await tap('#reset-reading')
  assert.equal(await first.textContent(),'いま')
  await page.getByRole('button',{name:'Close'}).tap()
  await tap('#back')
  await tap('#lock')
  await el('#enter:enabled').waitFor()
  assert.equal(await el('#query').count(), 0)
  assert.deepEqual(errors, [])
})

test('desktop sentence hover, corrected lyrics and readable word controls', async t => {
  const passphrase = crypto.randomUUID()
  const server = spawn(process.execPath, ['scripts/local.js'], {
    cwd: new URL('../', import.meta.url), env: { ...process.env, PORT: '0', PASSPHRASE: passphrase },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => server.kill())
  const [ready] = await once(server.stdout, 'data')
  const origin = ready.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
  const browser = await webkit.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport:{width:1440,height:900}, reducedMotion:'reduce' })
  page.setDefaultTimeout(7000)
  const el = selector=>page.locator(selector)
  const lines = ['風がおもてで呼んでいる','千鳥足の、私不確かに']
  const recording = {...song, title:'千鳥', artist:'ヨルシカ', lines:lines.map((text,i)=>({text,time:i*10}))}
  const english = 'Outside, the wind calls'
  const requests = []
  await page.route(origin+'/api/translate',route=>{
    requests.push(route.request().postDataJSON().lines)
    return route.fulfill({json:{lines:[{english,parts:[{text:lines[0],reading:''}]}]}})
  })
  const studies = []
  await page.route(origin+'/api/song?*', route=>route.fulfill({json:recording}))
  await page.route(origin+'/api/cover?*',route=>route.fulfill({json:{}}))
  await page.route(origin+'/api/study',route=>{
    const {scope,line,units,offset,english} = route.request().postDataJSON()
    studies.push({scope,line,english})
    const phrase = scope==='sentence' ? line : units.find(word=>line.startsWith(word,offset))
    const words = (scope==='sentence' ? units : [phrase]).map(text=>({text,reading:'',meaning:'example'}))
    return route.fulfill({json:{...note,phrase,words,sentence:line}})
  })
  await page.goto(origin)
  await el('#key').fill(passphrase)
  await el('#enter').click()
  await el('#query').waitFor()
  await page.evaluate(({recording,lines})=>{
    localStorage.setItem('song:history',JSON.stringify([{
      song:recording,text:lines.join('\n'),version:2,notes:{'0-sentence-1.2.5.6.11':{}},
      translations:[{parts:[{text:lines[0]}],english:'The wind is calling me'},{parts:[{text:lines[1],reading:''}],english:'Unsteady on my feet'}],
    }]))
  },{recording,lines})
  await page.reload()
  await el('#results .read-only').click()
  const row = el('[data-line="0"]')
  await row.locator('.lyric-word').first().waitFor()
  await row.getByText(english).waitFor()
  assert.deepEqual(requests,[[lines[0]]])
  assert.equal(await row.locator('.english').textContent(),english)
  assert.equal(await el('.jump-line').count(),2)
  const jumpCenter = await row.evaluate(node=>{
    const center = element=>{
      const {top,height} = element.getBoundingClientRect()
      return top+height/2
    }
    return center(node)-center(node.querySelector('.jump-line'))
  })
  assert.ok(Math.abs(jumpCenter)<1)
  await el('[data-line="1"] .jump-line').click()
  assert.equal(await el('#bar').inputValue(),'10')
  assert.equal(await el('#sheet').isVisible(),false)
  await el('[data-line="0"] .jump-line').click()
  const japanese = row.locator('.japanese')
  const {width,height} = await japanese.boundingBox()
  const position = {x:width-5,y:height/2}
  const background = () => row.evaluate(node=>getComputedStyle(node).backgroundColor)
  await japanese.hover({position})
  assert.equal(await japanese.evaluate(node=>getComputedStyle(node).cursor),'pointer')
  const highlight = await background()
  await row.locator('.lyric-word').first().hover()
  assert.notEqual(await background(),highlight)
  await japanese.click({position})
  await el('#summary .meaning').waitFor()
  assert.deepEqual(studies[0],{scope:'sentence',line:lines[0],english})
  assert.equal(await el('#summary .meaning').textContent(),english)
  assert.equal(await el('#lesson p').first().textContent(),note.literal)
  await el('#sheet .round').click()
  await el('[data-line="1"] .lyric-word').first().click()
  await el('#summary .meaning').waitFor()
  const chips = el('.study-units button')
  assert.deepEqual(await chips.evaluateAll(buttons=>buttons.map(b=>b.ariaLabel)),['千鳥足','の','私','不確か','に'])
  for (const width of [1440,393,320]) {
    await page.setViewportSize({width,height:800})
    const boxes = await chips.evaluateAll(buttons=>buttons.map(b=>{
      const box = b.getBoundingClientRect()
      const rt = b.querySelector('rt')?.getBoundingClientRect()
      return {width:box.width,height:box.height,inside:box.right<=innerWidth,room:!rt||rt.top>=box.top+4}
    }))
    assert.ok(boxes.every(b=>b.width>=44 && b.height===48 && b.inside && b.room),JSON.stringify(boxes))
    assert.equal(new Set(boxes.map(b=>b.height)).size,1)
    const commaOffset = await el('.study-units').evaluate(units=>{
      const comma = [...units.childNodes].find(node=>node.textContent==='、')
      const range = document.createRange()
      range.selectNodeContents(comma)
      const box = comma.previousElementSibling.getBoundingClientRect()
      const mark = range.getBoundingClientRect()
      return mark.top+mark.height/2-box.top-box.height/2
    })
    assert.ok(Math.abs(commaOffset)<2,'Comma center offset in pixels '+commaOffset)
  }
  await el('#sheet .round').click()
  await el('#reading').click()
  await el('[data-line="1"] .lyric-word').first().click()
  await chips.first().waitFor()
  assert.equal(await el('.study-units rt').first().isVisible(),false)
  assert.ok(await chips.evaluateAll(buttons=>buttons.every(b=>b.offsetHeight===44)))
})
