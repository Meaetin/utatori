# Japanese readings and meanings

UtaTori uses the Japanese and English components of [JMdict](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project), © James William Breen and the Electronic Dictionary Research and Development Group (EDRDG). [JMdict Simplified](https://github.com/scriptin/jmdict-simplified) converts the dictionary to JSON. UtaTori extracts spellings, ranks readings, condenses glosses and assembles compound examples. This adapted dictionary data is available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Keep the [dictionary credits](../public/dict/credits.html) linked in the reader and acknowledge the source in related documentation. The [EDRDG licence](https://www.edrdg.org/edrdg/licence.html) covers the dictionary and derived data. EDRDG allows applications that use the dictionary to choose their own software licence.

## Monthly refresh

EDRDG requires regular updates. At least once a month, the site maintainer should run the following command from the project root with Python 3.10 or newer, review the resulting data and source date, and include the updated assets in the next deployment that month.

```sh
python3 scripts/build-dictionary.py
```

The script downloads the latest full English archive from GitHub, checks its published SHA-256 digest, checks sample readings and file sizes, and updates the data and the credits page under `public/dict/`. No third-party Python packages are needed. An optional release tag argument reproduces a particular build. The credits page links to the exact release used. Keep the previous working assets if source verification fails and investigate before deploying.

## Browser lookups

The browser requests files from the app’s own origin. No dictionary query goes to a third-party dictionary service.

- `/dict/0.json` through `/dict/31.json` map spellings to arrays of `[hiragana, English gloss]`. Select a file with `spelling.codePointAt(0) % 32`. Forms containing kana such as 今でも and 子供扱い are exact keys. The UI can try a token’s lemma for an inflected word.
- `/dict/variants.json` maps ambiguous spellings to candidate readings. It excludes readings marked rare, obsolete or irregular in kana, and filters out uncommon alternatives where at least two common ones remain. For example, 今日 has きょう and こんにち here. The numbered file also includes こんち and こんじつ.
- `/dict/related.json` maps a single kanji to up to three common two-kanji compounds. Each entry is a `[word, hiragana, English gloss]` triple. Selection favors varied sounds and short definitions. Each reading applies to the full compound.

The build applies spelling and reading restrictions to each sense before selecting its English gloss. It prioritizes contemporary forms, then common readings and spellings, with dictionary order breaking ties. For example, ひとげ is listed for ひと気 but excluded for 人け. A short gloss gives a starting point. The phrase’s meaning depends on its context, and a performance can use a different pronunciation.
