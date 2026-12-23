const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const valid = text => text && text.length <= 200 && !/[\x00-\x1f\x7f]/.test(text) && normalize(text)
const entities = {amp:'&',quot:'"',apos:"'",lt:'<',gt:'>'}

function decode(text) {
  return text.replace(/&(amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, (_, key) => {
    if (key[0] !== '#') return entities[key.toLowerCase()]
    return String.fromCodePoint(Number(key.slice(1).replace(/^x/i,'0x')))
  }).trim()
}

async function releaseMetadata(url, get) {
  const response = await get(url,'manual',3500)
  if (!response.ok || !response.body) return
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let html = ''
  try {
    for (let remaining = 65536; remaining > 0;) {
      const {done,value} = await reader.read()
      if (done) break
      html += decoder.decode(value.subarray(0,remaining),{stream:true})
      remaining -= value.byteLength
      if (/<\/head>/i.test(html)) break
    }
  } finally {
    reader.cancel().catch(()=>{})
  }
  const end = html.search(/<\/head>/i)
  if (end < 0) return
  const tracks = new Map()
  let artist, title
  for (const [tag] of html.slice(0,end).matchAll(/<meta\s+[^>]*>/gi)) {
    const property = tag.match(/\sproperty=["']([^"']+)["']/i)?.[1]
    const content = tag.match(/\scontent=(["'])(.*?)\1/i)?.[2]
    if (!content) continue
    if (property === 'og:title') artist = decode(content).match(/^.+ by (.+)$/)?.[1]
    if (property === 'music:song') {
      if (title) return
      title = decode(content)
    }
    if (property === 'music:song:track') {
      if (!valid(title) || !/^[1-9]\d{0,3}$/.test(content) || tracks.has(content)) return
      tracks.set(content,title)
      title = null
    }
  }
  if (valid(artist) && !title && tracks.size) return {artist,tracks}
}

export async function tuneCoreTitles(params,get) {
  const release = params.get('release') || ''
  const q = params.get('q')?.trim()
  const artist = params.get('artist')?.trim()
  if (!/^[a-zA-Z0-9]{8}$/.test(release) || !valid(q) || !valid(artist)) {
    return Response.json({error:'Enter a TuneCore release code, title and artist.'},{status:400})
  }
  const pages = await Promise.all(['ja','en'].map(lang =>
    releaseMetadata('https://linkco.re/'+release+'?lang='+lang,get).catch(()=>null)))
  const empty = () => Response.json({titles:[]})
  if (pages.some(page=>!page)) return empty()
  // The same track number must identify the exact title and artist across localized releases.
  const numbers = new Set()
  for (const page of pages) {
    if (normalize(page.artist) !== normalize(artist)) continue
    for (const [number,title] of page.tracks) {
      if (normalize(title) === normalize(q)) numbers.add(number)
    }
  }
  const [number] = numbers
  if (numbers.size !== 1 || !pages.every(page=>page.tracks.has(number))) return empty()
  return Response.json({titles:pages.map(page=>({title:page.tracks.get(number),artist:page.artist}))})
}
