import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import worker from '../worker/index.js'

const host = '127.0.0.1'
const root = await realpath(new URL('../public/', import.meta.url))
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
}

async function serveAsset(request) {
  const missing = () => new Response('Not found', { status: 404 })
  if (request.method !== 'GET') return missing()
  try {
    const pathname = decodeURIComponent(new URL(request.url).pathname)
    const name = pathname === '/' ? 'index.html' : pathname === '/privacy' ? 'privacy.html' : pathname.slice(1)
    if (name.includes('\\') || name.split('/').some(part => !part || part.startsWith('.'))) return missing()
    const file = await realpath(resolve(root, name))
    if (!file.startsWith(root + sep) || !(await stat(file)).isFile()) return missing()
    return new Response(Readable.toWeb(createReadStream(file)), {
      headers: { 'Content-Type': types[extname(file)] || 'application/octet-stream' },
    })
  } catch {
    return missing()
  }
}

// All requests arrive from the same loopback address.
function localLimit(max) {
  let count = 0
  let reset = 0
  return {
    limit() {
      if (Date.now() >= reset) {
        reset = Date.now() + 60_000
        count = 0
      }
      return { success: ++count <= max }
    },
  }
}

const env = {
  PASSPHRASE: process.env.PASSPHRASE || randomBytes(18).toString('base64url'),
  ASSETS: { fetch: serveAsset },
  LOGIN_LIMIT: localLimit(8),
  AI_LIMIT: localLimit(35),
  VIDEO_LIMIT: localLimit(10),
  YOUTUBE_API_KEY: process.env.YOUTUBE_API_KEY,
}
if (env.PASSPHRASE.length < 16) throw new Error('PASSPHRASE must contain at least 16 characters.')

const server = createServer(async (req, res) => {
  try {
    const port = server.address().port
    const authority = req.headers.host
    if (![host + ':' + port, 'localhost:' + port].includes(authority) || !req.url.startsWith('/')) {
      res.writeHead(400).end()
      return
    }
    const headers = new Headers(req.headers)
    // HTTP loopback cannot use the production Secure cookie in WebKit.
    if (headers.has('cookie')) headers.set('cookie', headers.get('cookie').replace(/\blocal-song=/g, '__Host-song='))
    headers.set('CF-Connecting-IP', host)
    const request = new Request('http://' + authority + req.url, {
      method: req.method,
      headers,
      body: req.method === 'POST' ? Readable.toWeb(req) : undefined,
      duplex: 'half',
    })
    const response = await worker.fetch(request, env)
    const outgoing = Object.fromEntries(response.headers)
    if (outgoing['set-cookie']) outgoing['set-cookie'] = outgoing['set-cookie']
      .replace('__Host-song=', 'local-song=').replace('; Secure;', ';')
    res.writeHead(response.status, outgoing)
    if (response.body) await pipeline(Readable.fromWeb(response.body), res)
    else res.end()
  } catch {
    if (res.headersSent) res.destroy()
    else res.writeHead(500).end('Local request failed.')
  }
})

server.listen(Number(process.env.PORT || 8787), host, () => {
  console.log('UtaTori at http://' + host + ':' + server.address().port)
  if (!process.env.PASSPHRASE) console.log('Local passphrase:', env.PASSPHRASE)
})
