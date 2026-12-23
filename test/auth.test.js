import assert from 'node:assert/strict'
import test from 'node:test'
import worker from '../worker/index.js'

const origin = 'https://song.test'
const ip = '192.0.2.9'

function setup() {
  const assets = []
  const env = {
    PASSPHRASE: crypto.randomUUID(),
    LOGIN_LIMIT: { limit: async () => ({ success: true }) },
    AI_LIMIT: { limit: async () => ({ success: true }) },
    ASSETS: { fetch(request) {
      assets.push(new URL(request.url).pathname)
      return new Response('mock asset')
    } },
  }
  const get = (path, cookie = '') => worker.fetch(new Request(origin + path, {
    headers: { Cookie: cookie },
  }), env)
  const post = (path, input, cookie = '', headers = {}) => {
    const body = JSON.stringify(input)
    return worker.fetch(new Request(origin + path, {
      method: 'POST', body,
      headers: {
        'CF-Connecting-IP': ip, 'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(body)), Origin: origin, Cookie: cookie, ...headers,
      },
    }), env)
  }
  const login = async () => {
    const response = await post('/api/login', { passphrase: env.PASSPHRASE })
    assert.equal(response.status, 200)
    const header = response.headers.get('Set-Cookie')
    assert.ok(header)
    return { header, cookie: header.split(';')[0] }
  }
  return { env, assets, get, post, login }
}

test('unconfigured or short passphrases fail closed while the login page remains public', async () => {
  const { env, get, post, assets } = setup()
  for (const passphrase of [undefined, '', 'too short']) {
    env.PASSPHRASE = passphrase
    assert.equal((await get('/app.js')).status, 503)
    assert.equal((await post('/api/login', { passphrase })).status, 503)
  }
  assert.equal((await get('/')).status, 200)
  assert.deepEqual(assets, ['/'])
})

test('the web reader stays available until iPhone-only mode is explicitly enabled', async () => {
  const {env, assets, get, login} = setup()
  const {cookie} = await login()
  for (const setting of [undefined, 'false']) {
    env.IOS_ONLY = setting
    for (const path of ['/', '/login.js', '/record.svg']) assert.equal((await get(path)).status,200)
    assert.equal((await get('/app.js')).status,401)
    assert.equal((await get('/app.js',cookie)).status,200)
    assert.deepEqual(assets.splice(0),['/', '/login.js', '/record.svg', '/app.js'])
  }
})

test('iPhone-only mode serves a notice and credits without clearing data or exposing web assets', async () => {
  const {env, assets, get, login} = setup()
  const {cookie} = await login()
  env.IOS_ONLY = 'true'
  for (const client of ['', cookie]) {
    for (const path of ['/', '/index.html']) {
      const response = await get(path,client)
      assert.equal(response.status,200)
      assert.equal(response.headers.has('Clear-Site-Data'),false)
      assert.equal(response.headers.has('Set-Cookie'),false)
    }
    assert.deepEqual(assets.splice(0),['/ios','/ios'])
    for (const path of ['/login.js','/app.js','/record.svg','/dict/variants.json','/morph/ipadic.bin','/morph/engine.js','/ios.html']) {
      assert.equal((await get(path,client)).status,404,path)
    }
    assert.deepEqual(assets,[])
  }
  const allowed = ['/privacy','/privacy.html','/style.css','/utatori-32.png','/utatori-180.png',
    '/dict/credits','/dict/credits.html','/morph/credits','/morph/credits.html']
  for (const path of allowed) assert.equal((await get(path)).status,200,path)
  assert.deepEqual(assets,allowed)
  assert.deepEqual(await (await get('/api/session',cookie)).json(),{authorized:true})
})

test('iPhone-only mode preserves session checks, catalog, player and learning APIs', async () => {
  const {env, get, post, login, assets} = setup()
  env.IOS_ONLY = 'true'
  env.VIDEO_LIMIT = {limit:async()=>({success:true})}
  assert.deepEqual(await (await get('/api/session')).json(),{authorized:false})
  assert.equal((await get('/api/search')).status,401)
  assert.equal((await post('/api/login',{passphrase:'wrong'})).status,401)
  const {cookie} = await login()
  assert.deepEqual(await (await get('/api/session',cookie)).json(),{authorized:true})
  for (const name of ['search','match','aliases','titles','tunecore','song','cover']) {
    assert.equal((await get('/api/'+name,cookie)).status,400,name)
  }
  for (const name of ['youtube','video','translate','study']) {
    assert.equal((await post('/api/'+name,{})).status,401,name)
    assert.equal((await post('/api/'+name,{},cookie)).status,400,name)
  }
  const logout = await post('/api/logout',{},cookie)
  assert.match(logout.headers.get('Set-Cookie'),/Max-Age=0/)
  assert.deepEqual(assets,[])
})

test('invalid credentials cannot unlock assets or API calls', async () => {
  const { post, get, assets } = setup()
  for (const passphrase of [undefined, '', 42, crypto.randomUUID()]) {
    const response = await post('/api/login', { passphrase })
    assert.equal(response.status, 401)
    assert.equal(response.headers.has('Set-Cookie'), false)
  }
  assert.deepEqual(await (await get('/api/session')).json(), { authorized: false })
  assert.equal((await get('/app.js')).status, 401)
  assert.equal((await post('/api/study', { line: '夏', offset: 0 })).status, 401)
  assert.deepEqual(assets, [])
})

test('login issues a protected cookie and grants access to private assets', async () => {
  const { get, login, assets } = setup()
  const { cookie, header } = await login()
  assert.match(cookie, /^__Host-song=.+/)
  const attributes = header.split('; ').slice(1)
  for (const flag of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/']) assert.ok(attributes.includes(flag))
  assert.deepEqual(await (await get('/api/session', 'other=1; ' + cookie)).json(), { authorized: true })
  const asset = await get('/app.js', cookie)
  assert.equal(asset.status, 200)
  assert.equal(asset.headers.get('Cache-Control'), 'private, no-store')
  assert.match(asset.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/)
  assert.deepEqual(assets, ['/app.js'])
})

test('malformed, modified and stale session cookies are rejected', async () => {
  const { env, get, login, assets } = setup()
  const { cookie } = await login()
  const [expiry, signature] = cookie.split('.')
  const changed = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1)
  for (const invalid of ['__Host-song=invalid', '__Host-song=1.' + signature, expiry + '.' + changed, expiry + '0.' + signature]) {
    assert.equal((await get('/app.js', invalid)).status, 401)
  }
  env.PASSPHRASE = crypto.randomUUID()
  assert.equal((await get('/app.js', cookie)).status, 401)
  assert.deepEqual(assets, [])
})

test('cross-origin login and logout fail without issuing or clearing cookies', async () => {
  const { env, post, login } = setup()
  const { cookie } = await login()
  for (const Origin of ['', 'https://other.test', 'http://song.test']) {
    for (const action of ['login', 'logout']) {
      const response = await post('/api/' + action, { passphrase: env.PASSPHRASE }, cookie, { Origin })
      assert.equal(response.status, 403)
      assert.equal(response.headers.has('Set-Cookie'), false)
    }
  }
})

test('login and AI limits apply separately per client before work begins', async () => {
  const { env, post, login } = setup()
  const { cookie } = await login()
  const keys = []
  const deny = async ({ key }) => { keys.push(key); return { success: false } }
  env.LOGIN_LIMIT.limit = deny
  const blocked = await post('/api/login', { passphrase: env.PASSPHRASE })
  assert.equal(blocked.status, 429)
  assert.equal(blocked.headers.has('Set-Cookie'), false)
  assert.equal((await post('/api/translate', { lines: ['夏'] })).status, 401)
  env.AI_LIMIT.limit = deny
  assert.equal((await post('/api/translate', { lines: ['夏'] }, cookie)).status, 429)
  assert.equal((await post('/api/study', { line: '夏', offset: 0 }, cookie)).status, 429)
  assert.deepEqual(keys, [ip, ip, ip])
})

test('logout instructs the browser to clear the session and closes private access', async () => {
  const { post, get, login } = setup()
  const { cookie } = await login()
  const result = await post('/api/logout', {}, cookie)
  assert.equal(result.status, 200)
  const removed = result.headers.get('Set-Cookie')
  assert.match(removed, /^__Host-song=;/)
  assert.match(removed, /Max-Age=0/)
  assert.equal((await get('/app.js', removed.split(';')[0])).status, 401)
})

test('independent signing key supports a private password and can revoke sessions', async () => {
  const { env, login, get } = setup()
  env.PASSPHRASE = crypto.randomUUID().slice(0,12)
  env.SESSION_KEY = crypto.randomUUID()
  const { cookie } = await login()
  assert.equal((await get('/app.js', cookie)).status, 200)
  env.SESSION_KEY = crypto.randomUUID()
  assert.equal((await get('/app.js', cookie)).status, 401)
})

test('video searches need a same-origin session and a separate quota', async () => {
  const {env,get,post,login} = setup()
  const {cookie} = await login()
  const seen = []
  env.VIDEO_LIMIT = {limit:({key})=>{ seen.push(key); return {success:seen.length <= 1} }}
  assert.equal((await get('/privacy')).status,200)
  assert.equal((await post('/api/youtube',{q:'夏'})).status,401)
  assert.equal((await post('/api/youtube',{q:'夏'},cookie,{Origin:'https://other.test'})).status,403)
  assert.deepEqual(seen,[])
  assert.equal((await post('/api/youtube',{q:'夏'},cookie)).status,503)
  assert.equal((await post('/api/youtube',{q:'夏'},cookie)).status,429)
  assert.deepEqual(seen,[ip,ip])
})
