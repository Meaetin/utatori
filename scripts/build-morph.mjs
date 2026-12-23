import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { gzipSync, gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import kuromoji from 'kuromoji'
import { build } from 'esbuild'

const upstream = new URL('../node_modules/kuromoji/', import.meta.url)
const out = new URL('../public/morph/', import.meta.url)
await mkdir(out, {recursive:true})
const dicPath = fileURLToPath(new URL('dict/', upstream))
const tokenizer = await new Promise((resolve, reject) =>
  kuromoji.builder({ dicPath }).build((error, t) => error ? reject(error) : resolve(t)))

// Preserve Kuromoji's homograph order, costs, lemmas and readings. The browser
// searches sorted surface forms in place instead of downloading an extra trie.
const info = tokenizer.token_info_dictionary
const forms = []
for (const ids of Object.values(info.target_map)) {
  for (const id of ids) {
    const row = info.getFeatures(id)
    const fields = row.split(',')
    if (fields.length !== 10 || /[\t\r\n]/.test(row)) throw Error('Unexpected IPADIC record')
    const [text, pos, , , , , , lemma, reading] = fields
    const costs = [0, 2, 4].map(offset => info.dictionary.getShort(id + offset))
    forms.push([text, pos, lemma === text ? '' : lemma, reading, ...costs])
  }
}
forms.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
const lexicon = Buffer.from(forms.map(row => row.join('\t')).join('\n'))

// IPADIC ships padded buffers. Keep the terminating NUL of the last string
// and a complete final 10-byte cost record or 4-byte map entry.
async function table(name, width) {
  const data = gunzipSync(await readFile(new URL('dict/' + name + '.dat.gz', upstream)))
  if (!width) return data
  let end = data.length
  while (end && !data[end - 1]) end--
  return data.subarray(0, width === 1 ? end + 1 : Math.ceil(end / width) * width)
}

const sections = [
  await table('cc'), await table('unk_compat'), await table('unk_char'),
  await table('unk', 10), await table('unk_pos', 1), await table('unk_map', 4),
  await table('unk_invoke', 1), lexicon,
]
const sizes = Buffer.alloc(sections.length * 4)
sections.forEach((section, i) => sizes.writeUInt32LE(section.length, i * 4))
const dictionary = gzipSync(Buffer.concat([sizes, ...sections]), {level:9})
await writeFile(new URL('ipadic.bin', out), dictionary)

await build({
  entryPoints: [fileURLToPath(new URL('build-morph-engine.js', import.meta.url))],
  outfile: fileURLToPath(new URL('engine.js', out)),
  target: 'es2022', platform: 'browser', format: 'esm', bundle: true, minify: true,
  banner: { js: '/*! Kuromoji.js, Takuya Asano and Atilika Inc. Bundled for UtaTori. See credits.html. */' },
})
const escape = text => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const notices = await Promise.all(['NOTICE.md', 'LICENSE-2.0.txt'].map(name => readFile(new URL(name,upstream), 'utf8')))
await writeFile(new URL('credits.html', out), `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Japanese dictionary credits · UtaTori</title>
<style>body{font:1rem/1.55 system-ui;max-width:48rem;margin:3rem auto;padding:0 1rem}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.9rem}</style>
<h1>Japanese dictionary credits</h1>
<p>UtaTori uses <a href="https://github.com/takuyaa/kuromoji.js">Kuromoji.js</a> 0.1.2
and MeCab IPADIC 2.7.0-20070801. UtaTori bundles the tokenizer with a compact
dictionary representation and a local lookup adapter.</p>
<p>Copyright 2014 Takuya Asano<br>Copyright 2010–2014 Atilika Inc. and contributors</p>
<pre>${escape(notices.join('\n\n'))}</pre></html>\n`)
console.log(`Packed ${forms.length} IPADIC entries into ${dictionary.length} bytes.`)
