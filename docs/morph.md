# Japanese word analysis

The browser imports `tokenize` from `/morph.js`. The first nonempty line starts one same-origin module worker. It downloads the compressed IPADIC data once, inflates it with `DecompressionStream`, and retains the analyzer for that page. Further calls work offline while the page and worker are alive. A new visit may need a download if the browser has evicted the cached data. The analyzer never sends lyrics to another service. Translation and study are separate network operations.

Each token has its original `text`, zero-based UTF-16 `start` and exclusive `end`, the surface form’s hiragana `reading`, its dictionary `lemma`, and Japanese part of speech `pos`. For example, 歌っ in 歌っていた has the reading うたっ and lemma 歌う. Unknown words retain their original text as the lemma and have an empty reading. Spaces, punctuation and supplementary characters still occupy their original spans.

Kuromoji chooses the lowest-cost sequence of dictionary entries. A word like 人気 can have several correct pronunciations. A dictionary reading alone cannot determine what a singer actually sang. The reader handles contextual alternatives and saved corrections separately.

## Rebuilding and checking

Run `npm ci`, `npm run build:morph`, then `node --test test/morph.test.js`. Keep the generated `public/morph/engine.js`, `ipadic.bin` and `credits.html` together. The source adapter is in `scripts/build-morph-engine.js`. The build script and adapter use Kuromoji 0.1.2 internals. Rerun the comparison tests and verify the credits if changing versions.

The build keeps all 392,126 entries and preserves order for homographs. It packs the surface, part of speech, lemma, reading and three costs into sorted rows. A binary search finds candidate prefixes without shipping a prebuilt trie. The connection matrix and unknown-word tables are stored alongside the rows. Eight little-endian 32-bit section lengths precede the data, and gzip compresses the file to about 5 MiB. The worker uses the original Kuromoji tokenizer and Viterbi search.

## Attribution

[Kuromoji.js](https://github.com/takuyaa/kuromoji.js) is distributed under the Apache License 2.0. [The upstream notice](https://github.com/takuyaa/kuromoji.js/blob/master/NOTICE.md) covers MeCab IPADIC 2.7.0-20070801, including NAIST and ICOT terms. The [bundled credits](../public/morph/credits.html) include the full notices and license from the installed package.
