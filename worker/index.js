import { catalog } from './catalog.js'
import { learning } from './learning.js'
import { getVideo, searchVideos, YouTubeSearchError } from './youtube.js'

const lifetime = 60 * 60 * 24 * 30
const bytes = new TextEncoder()
const problem = (error, status) => Response.json({ error }, { status })

async function signingKey(secret) {
  return crypto.subtle.importKey('raw', bytes.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

async function validSession(request, key) {
  const cookie = request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-song=([0-9]+)\.([\w+/=]+)(?:;|$)/)
  if (!cookie || Number(cookie[1]) <= Date.now()) return false
  try {
    const signature = Uint8Array.from(atob(cookie[2]), char => char.charCodeAt(0))
    return await crypto.subtle.verify('HMAC', key, signature, bytes.encode('expires/' + cookie[1]))
  } catch { return false }
}

async function sessionCookie(key) {
  let value = ''
  if (key) {
    const expires = Date.now() + lifetime * 1000
    const mac = await crypto.subtle.sign('HMAC', key, bytes.encode('expires/' + expires))
    value = expires + '.' + btoa(String.fromCharCode(...new Uint8Array(mac)))
  }
  return '__Host-song=' + value + '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=' + (key ? lifetime : 0)
}

async function route(request, env) {
  const { pathname, origin } = new URL(request.url)
  const method = request.method
  const shared = ['/privacy', '/privacy.html', '/style.css', '/utatori-32.png', '/utatori-180.png']
  if (env.IOS_ONLY === 'true' && !pathname.startsWith('/api/')) {
    if (method !== 'GET') return problem('Use GET.',405)
    if (pathname === '/' || pathname === '/index.html') {
      // Cloudflare serves ios.html at the canonical /ios asset path.
      return env.ASSETS.fetch(new Request(new URL('/ios',origin)))
    }
    const credits = ['/dict/credits', '/dict/credits.html', '/morph/credits', '/morph/credits.html']
    if (!shared.includes(pathname) && !credits.includes(pathname)) return problem('Not found.',404)
    return env.ASSETS.fetch(request)
  }
  if (method === 'GET' && (shared.includes(pathname) || ['/', '/login.js', '/record.svg'].includes(pathname))) {
    return env.ASSETS.fetch(request)
  }
  const hasSessionKey = env.SESSION_KEY?.length >= 32
  if (!env.PASSPHRASE || env.PASSPHRASE.length < (hasSessionKey ? 8 : 16)) return problem('Private access is not configured yet.', 503)
  if (method !== 'GET') {
    if (method !== 'POST') return problem('Unsupported request.', 405)
    if (request.headers.get('Origin') !== origin) return problem('Open UtaTori directly and retry.', 403)
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) return problem('Expected JSON.', 415)
    if (Number(request.headers.get('Content-Length') ?? Infinity) > 16384) return problem('Request too large.', 413)
  }
  const key = await signingKey(hasSessionKey ? env.SESSION_KEY + '/' + env.PASSPHRASE : env.PASSPHRASE)
  const ip = request.headers.get('CF-Connecting-IP') || 'local'
  if (method === 'POST' && pathname === '/api/login') {
    if (!(await env.LOGIN_LIMIT.limit({key: ip})).success) return problem('Try again in a minute.', 429)
    const input = await request.json().catch(() => null)
    const proof = await crypto.subtle.sign('HMAC', key, bytes.encode(env.PASSPHRASE))
    if (typeof input?.passphrase !== 'string' || !input.passphrase ||
        !await crypto.subtle.verify('HMAC', key, proof, bytes.encode(input.passphrase))) {
      return problem('Incorrect passphrase. Try again.', 401)
    }
    return Response.json({ok:true}, {headers:{'Set-Cookie':await sessionCookie(key)}})
  }
  if (method === 'POST' && pathname === '/api/logout') {
    return Response.json({ok:true}, {headers:{'Set-Cookie':await sessionCookie(null)}})
  }
  const authorized = await validSession(request,key)
  if (pathname === '/api/session') return Response.json({ authorized })
  if (!authorized) return problem('Unlock UtaTori to continue.', 401)
  if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request)
  if (method === 'GET' && ['/api/search','/api/match','/api/aliases','/api/titles','/api/tunecore','/api/song','/api/cover'].includes(pathname)) return catalog(request)
  if (method === 'POST' && ['/api/youtube','/api/video'].includes(pathname)) {
    if (!(await env.VIDEO_LIMIT.limit({key:ip})).success) return problem('Wait a minute before searching YouTube again.',429)
    const input = await request.json().catch(() => null)
    try {
      if (pathname === '/api/video') return Response.json({video:await getVideo(input?.videoId,env.YOUTUBE_API_KEY)})
      return Response.json(await searchVideos(input?.q,env.YOUTUBE_API_KEY,input?.pageToken))
    } catch (error) {
      if (error instanceof YouTubeSearchError) return problem(error.message,error.status)
      throw error
    }
  }
  if (method === 'POST' && ['/api/translate','/api/study'].includes(pathname)) {
    if (!(await env.AI_LIMIT.limit({key:ip})).success) return problem('Study requests are paused for a minute.',429)
    return learning(request,env)
  }
  return problem('Unknown request.',404)
}

export default {
  async fetch(request,env) {
    let result
    try { result = await route(request,env) }
    catch { result = problem('Could not complete the request. Please retry.',502) }
    const res = new Response(result.body,result)
    const dictionary = /^\/(morph|dict)\//.test(new URL(request.url).pathname)
    res.headers.set('Cache-Control', dictionary && result.ok ? 'private, max-age=86400' : 'private, no-store')
    res.headers.set('X-Content-Type-Options','nosniff')
    res.headers.set('Referrer-Policy','strict-origin-when-cross-origin')
    res.headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self' https://www.youtube.com https://s.ytimg.com; frame-src https://www.youtube.com; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://i.ytimg.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    return res
  }
}
