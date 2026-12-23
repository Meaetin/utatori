import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import test from 'node:test'
import { devices, webkit } from 'playwright'

async function startSearch(t) {
  const passphrase = crypto.randomUUID()
  const server = spawn(process.execPath, ['scripts/local.js'], {
    cwd: new URL('../', import.meta.url), env: { ...process.env, PORT:'0', PASSPHRASE:passphrase },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => server.kill())
  const [ready] = await once(server.stdout,'data')
  const origin = ready.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
  assert.ok(origin)
  const browser = await webkit.launch()
  t.after(() => browser.close())
  return {browser,origin,passphrase}
}

const video = n => ({videoId:String(n).padStart(11,'0'), title:'Track '+n, channel:'Demo'})

test('desktop artwork stays fixed when a long list loads and scrolls', async t => {
  const {browser,origin,passphrase} = await startSearch(t)
  for (const viewport of [{width:1440,height:900},{width:1024,height:600}]) {
    const page = await browser.newPage({viewport,reducedMotion:'reduce'})
    page.setDefaultTimeout(6000)
    const videos = Array.from({length:40},(_,i)=>video(i+1))
    await page.route(origin+'/api/youtube',route=>route.fulfill({json:{videos}}))
    await page.goto(origin)
    await page.fill('#key',passphrase)
    await page.click('#enter')
    await page.fill('#query','artist')
    const artwork = page.locator('.finder .record')
    const initial = await artwork.boundingBox()
    assert.ok(initial && initial.y >= 0 && initial.y + initial.height <= viewport.height)
    await page.click('#search .go')
    const last = page.locator('#results .video-result').last()
    await last.waitFor()
    assert.deepEqual(await artwork.boundingBox(),initial)
    await last.scrollIntoViewIfNeeded()
    assert.ok(await page.locator('.collection').evaluate(el=>el.scrollTop > 0))
    assert.deepEqual(await artwork.boundingBox(),initial)
    await page.close()
  }
})

test('YouTube pages load on demand and stale responses cannot overwrite a new artist', {timeout:30000}, async t => {
  const {browser,origin,passphrase} = await startSearch(t)
  const page = await browser.newPage({...devices['iPhone 15'], reducedMotion:'reduce'})
  page.setDefaultTimeout(6000)
  const requests = [], errors = []
  const pending = Promise.withResolvers()
  t.after(()=>pending.resolve())
  page.on('pageerror',error=>errors.push(error.message))
  let retry = false
  await page.route(origin+'/api/youtube',async route=>{
    const {q,pageToken} = route.request().postDataJSON()
    requests.push({q,pageToken})
    if (q === 'new') return route.fulfill({json:{videos:[video(500)]}})
    if (pageToken === 'slow') {
      await pending.promise
      return route.fulfill({json:{videos:[video(900)]}})
    }
    if (pageToken === 'next') {
      if (!retry) {
        retry = true
        return route.fulfill({status:502,json:{error:'Try loading this page again.'}})
      }
      return route.fulfill({json:{videos:[video(10),video(11)],nextPageToken:'slow'}})
    }
    return route.fulfill({json:{videos:Array.from({length:10},(_,i)=>video(i+1)),nextPageToken:'next'}})
  })
  await page.goto(origin)
  assert.equal(await page.title(),'UtaTori')
  assert.equal(await page.locator('#unlock .brand img').evaluate(img=>img.naturalWidth),180)
  for (const [rel,size] of [['icon',32],['apple-touch-icon',180]]) {
    const path = await page.locator('link[rel="'+rel+'"]').getAttribute('href')
    assert.equal(path,'/utatori-'+size+'.png')
    assert.equal((await page.request.get(origin+path)).headers()['content-type'],'image/png')
  }
  await page.fill('#key',passphrase)
  await page.tap('#enter')
  await page.fill('#query','artist')
  assert.equal(await page.locator('.library .brand').textContent(),'UtaTori')
  assert.equal(await page.locator('.library .brand img').getAttribute('src'),'/utatori-180.png')
  await page.tap('#search .go')
  const rows = page.locator('#results .video-result')
  const more = page.locator('#results .more-videos')
  await more.waitFor()
  assert.equal(await page.locator('.finder .record').isVisible(),false)
  assert.equal(await rows.count(),10)
  assert.deepEqual(requests,[{q:'artist',pageToken:undefined}])
  await more.tap()
  await page.getByText('Try loading this page again.').waitFor()
  assert.equal(await rows.count(),10)
  await more.tap()
  await rows.getByText('Track 11').waitFor()
  assert.equal(await rows.count(),11)
  assert.deepEqual(requests.slice(1),Array(2).fill({q:'artist',pageToken:'next'}))
  await more.tap()
  await page.locator('.more-videos:disabled').waitFor()
  await page.fill('#query','new')
  await page.tap('#search .go')
  await rows.getByText('Track 500').waitFor()
  const response = page.waitForResponse(origin+'/api/youtube')
  pending.resolve()
  await (await response).finished()
  assert.equal(await more.count(),0)
  assert.deepEqual(await rows.locator('strong').allTextContents(),['Track 500'])
  assert.equal(requests.length,5)

  const brand = page.locator('.library .brand')
  await brand.locator('img').tap()
  assert.equal(await page.inputValue('#query'),'')
  assert.equal(await rows.count(),0)
  await page.locator('#results').getByText('Try a song').waitFor()
  await page.tap('#lyrics-only')
  await page.fill('#query','another artist')
  await brand.tap()
  assert.equal(await page.inputValue('#query'),'')
  assert.equal(await page.textContent('#source'),'YouTube')
  assert.equal(await page.textContent('#notice'),'')
  assert.match(await page.textContent('#results .song small'),/YouTube/)

  const song = {id:21024502,title:'Sample',artist:'Demo',duration:180,synced:false,lines:[{text:'♪',time:null}]}
  await page.route(origin+'/api/song?*',route=>route.fulfill({json:song}))
  await page.route(origin+'/api/cover?*',route=>route.fulfill({status:404,body:''}))
  await page.tap('#lyrics-only')
  await page.tap('#results .song')
  await page.tap('#youtube:enabled')
  await page.fill('#video-query','other')
  await page.tap('#video-search .go')
  await page.tap('#video-results .more-videos')
  await page.locator('#video-results').getByText('Track 11').waitFor()
  assert.deepEqual(requests.slice(5),[{q:'other',pageToken:undefined},{q:'other',pageToken:'next'}])
  await page.tap('#sheet button.round')
  await page.tap('#youtube')
  await page.locator('#video-results').getByText('Track 11').waitFor()
  assert.equal(requests.length,7)
  assert.deepEqual(errors,[])
})
