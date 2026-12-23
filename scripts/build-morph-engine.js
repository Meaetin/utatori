import Tokenizer from 'kuromoji/src/Tokenizer.js'
import ConnectionCosts from 'kuromoji/src/dict/ConnectionCosts.js'
import UnknownDictionary from 'kuromoji/src/dict/UnknownDictionary.js'

// Store only offsets into one decoded string. Materialize dictionary records
// lazily for the word candidates encountered in the user's songs.
function vocabulary(rows) {
  const offsets = [0]
  for (let i = rows.indexOf('\n'); i >= 0; i = rows.indexOf('\n', i + 1)) offsets.push(i + 1)
  const key = i => rows.slice(offsets[i], rows.indexOf('\t', offsets[i]))
  const features = [], costs = [], ids = Object.create(null)

  function lookup(start, text) {
    if (ids[text]) return
    ids[text] = []
    for (let i = start; i < offsets.length && key(i) === text; i++) {
      const row = rows.slice(offsets[i], i + 1 < offsets.length ? offsets[i + 1] - 1 : rows.length)
      const [, pos, lemma, reading, left, right, cost] = row.split('\t')
      // ViterbiBuilder addresses left, right and word costs at byte offsets 0, 2 and 4.
      ids[text].push(costs.length * 2)
      costs.push(+left, +right, +cost)
      features.push([text, pos, '', '', '', '', '', lemma || text, reading].join(','))
    }
  }

  function commonPrefixSearch(tail) {
    const matches = []
    let low = 0
    for (let n = 1; n <= tail.length; n++) {
      const prefix = tail.slice(0,n)
      let high = offsets.length
      while (low < high) {
        const mid = (low + high) >>> 1
        if (key(mid) < prefix) low = mid + 1
        else high = mid
      }
      if (low >= offsets.length || !key(low).startsWith(prefix)) break
      if (key(low) !== prefix) continue
      lookup(low, prefix)
      matches.push({k:prefix, v:prefix})
    }
    return matches
  }

  return {
    trie: {commonPrefixSearch},
    token_info_dictionary: {
      target_map: ids,
      dictionary: {getShort: offset => costs[offset / 2]},
      getFeatures: id => features[id / 6],
    },
  }
}

export async function createAnalyzer(response) {
  if (!response.ok) throw Error('Japanese dictionary unavailable')
  const bytes = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const sizes = new Uint32Array(bytes, 0, 8)
  let offset = sizes.byteLength
  const [cc, compat, chars, dict, pos, map, invoke, rows] = Array.from(sizes, size => {
    const part = new Uint8Array(bytes, offset, size)
    offset += size
    return part
  })
  const costs = new ConnectionCosts(0, 0)
  costs.loadConnectionCosts(new Int16Array(cc.slice().buffer))
  const unknown = new UnknownDictionary()
  unknown.loadUnknownDictionaries(dict.slice(), pos.slice(), map.slice(), chars.slice(),
    new Uint32Array(compat.slice().buffer), invoke.slice())
  const analyzer = new Tokenizer({
    ...vocabulary(new TextDecoder().decode(rows)),
    connection_costs: costs, unknown_dictionary: unknown,
  })
  return text => {
    let cursor = 0
    // IPADIC covers the BMP. Kuromoji groups adjacent supplementary characters
    // by code unit when building unknown words, which can shift the next word.
    const raw = text.split(/([\uD800-\uDFFF]+)/).flatMap((piece, i) =>
      i % 2 ? [{surface_form:piece, basic_form:'*', pos:'未知語'}] : analyzer.tokenize(piece))
    const tokens = raw.map(token => {
      const start = cursor
      const surface = token.surface_form
      if (!surface || !text.startsWith(surface, start)) throw Error('Mismatched dictionary span')
      cursor += surface.length
      const kana = (token.reading || '').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96))
      return {
        text: surface, start, end: cursor, reading: /^[\p{Script=Hiragana}ー]+$/u.test(kana) ? kana : '',
        lemma: token.basic_form === '*' ? surface : token.basic_form, pos: token.pos,
      }
    })
    if (cursor !== text.length) throw Error('Incomplete dictionary spans')
    return tokens
  }
}
