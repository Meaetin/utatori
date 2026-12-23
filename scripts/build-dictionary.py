"""Build the on-demand Japanese dictionary with Python 3.10+ and no third-party packages."""

from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import sys
from urllib.parse import quote
from urllib.request import urlopen
from zipfile import ZipFile

OUT = Path(__file__).resolve().parents[1] / "public" / "dict"
REPO = "scriptin/jmdict-simplified"
BUCKETS = 32
KANJI = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U000323af]")
KANA = str.maketrans({c: c - 96 for c in range(ord("ァ"), ord("ヶ") + 1)})


def source():
    release = "tags/" + quote(sys.argv[1], safe="") if len(sys.argv) > 1 else "latest"
    with urlopen(f"https://api.github.com/repos/{REPO}/releases/{release}", timeout=30) as response:
        meta = json.load(response)
    tag = meta["tag_name"]
    asset = next(a for a in meta["assets"] if a["name"] == f"jmdict-eng-{tag}.json.zip")
    with urlopen(asset["browser_download_url"], timeout=90) as response:
        data = response.read()
    if "sha256:" + sha256(data).hexdigest() != asset["digest"]:
        raise ValueError("Unexpected dictionary checksum")
    with ZipFile(BytesIO(data)) as archive:
        name, = archive.namelist()
        with archive.open(name) as stream:
            return tag, json.load(stream)


def applies(restrictions, spelling):
    return "*" in restrictions or spelling in restrictions


def collect(words):
    entries = {}
    for word in words:
        for kanji in word["kanji"]:
            spelling = kanji["text"]
            if not KANJI.search(spelling):
                continue
            for kana in word["kana"]:
                original = kana["text"]
                reading = original.translate(KANA)
                if not applies(kana["appliesToKanji"], spelling) or not re.fullmatch(r"[ぁ-ゖゝゞー]+", reading):
                    continue
                for sense in word["sense"]:
                    if not (applies(sense["appliesToKanji"], spelling) and applies(sense["appliesToKana"], original)):
                        continue
                    gloss = next((g["text"] for g in sense["gloss"] if g["lang"] == "eng"), None)
                    if not gloss:
                        continue
                    modern = not ({"ok", "rk", "ik"} & set(kana["tags"])
                                  or {"oK", "rK"} & set(kanji["tags"])
                                  or {"obs", "arch", "hist", "rare"} & set(sense["misc"]))
                    rank = (modern, kana["common"], kanji["common"])
                    readings = entries.setdefault(spelling, {})
                    if reading not in readings or rank > readings[reading][0]:
                        readings[reading] = (rank, [gloss])
                    else:
                        best, meanings = readings[reading]
                        restricted = "*" not in sense["appliesToKana"] or "*" not in sense["appliesToKanji"]
                        if restricted and rank == best and gloss not in meanings and len(meanings) < 2:
                            meanings.append(gloss)
    return entries


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"


def examples(entries):
    choices = {}
    for word, readings in entries.items():
        if len(word) != 2 or not all(KANJI.fullmatch(c) for c in word):
            continue
        reading = max(readings, key=lambda r: readings[r][0])
        rank, glosses = readings[reading]
        if not all(rank):
            continue
        for kanji in set(word):
            choices.setdefault(kanji, []).append([word, reading, glosses[0]])
    related = {}
    for kanji, options in choices.items():
        preferred = {"今週": 0, "今日": 1, "今年": 2} if kanji == "今" else {}
        options.sort(key=lambda row: (preferred.get(row[0], 3), not row[0].startswith(kanji),
                                      len(row[2]), len(row[1])))
        selected = []
        for diverse in (True, False):
            for word, reading, gloss in options:
                if len(selected) == 3:
                    break
                sound = reading[0] if word.startswith(kanji) else reading[-1]
                vary_sound = diverse and word not in preferred
                if any(r == reading or g == gloss or (vary_sound and sound == (r[0] if w.startswith(kanji) else r[-1]))
                       for w, r, g in selected):
                    continue
                selected.append([word, reading, gloss])
        related[kanji] = selected
    return related


def build(entries):
    buckets = [{} for _ in range(BUCKETS)]
    variants = {}
    for spelling, candidates in entries.items():
        ordered = sorted(candidates, key=lambda k: candidates[k][0], reverse=True)
        buckets[ord(spelling[0]) % BUCKETS][spelling] = [
            [r, " · ".join(candidates[r][1])] for r in ordered
        ]
        modern = [r for r in ordered if candidates[r][0][0]]
        common = [r for r in modern if candidates[r][0][1]]
        if len(modern) > 1:
            variants[spelling] = common if len(common) > 1 else modern
    return buckets, variants, examples(entries)


def main():
    tag, data = source()
    buckets, variants, related = build(collect(data["words"]))
    for word, reading in [("今でも", "いまでも"), ("今", "いま"), ("今週", "こんしゅう"),
                          ("今日", "きょう"), ("人気", "にんき"), ("明日", "あした"),
                          ("昨今", "さっこん"), ("子供扱い", "こどもあつかい")]:
        assert buckets[ord(word[0]) % BUCKETS][word][0][0] == reading, word
    assert "こん" in variants["今"] and "ひとけ" in variants["人気"]
    assert [row[0] for row in related["今"]] == ["今週", "今日", "今年"]
    files = {f"{i}.json": encode(bucket) for i, bucket in enumerate(buckets)}
    files["variants.json"] = encode(variants)
    files["related.json"] = encode(related)
    if any(len(text.encode()) >= 5_000_000 for text in files.values()):
        raise ValueError("A dictionary shard exceeds the mobile size limit")
    OUT.mkdir(parents=True, exist_ok=True)
    for name, text in files.items():
        (OUT / name).write_text(text, encoding="utf-8")
    date = data["dictDate"]
    credits = OUT / "credits.html"
    page = credits.read_text(encoding="utf-8")
    page = re.sub(r"<time>[^<]*</time>", f"<time>{date}</time>", page)
    page = re.sub(r"releases/tag/[^\"]+", "releases/tag/" + quote(tag, safe=""), page)
    credits.write_text(page, encoding="utf-8")
    print(f"JMdict {date} ({tag}), {sum(map(len, buckets)):,} spellings, {len(variants):,} variant sets")


if __name__ == "__main__":
    main()
