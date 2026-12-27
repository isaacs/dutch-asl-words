// For each written language, match its 10,000 most common words to
// ASL Signbank signs and write public/data/<lang>.json. Download each
// matched video to public/v/.
//
// Inputs, which the script downloads to .cache/ if they are missing:
//   <lang>_50k.txt  word frequency list (hermitdave/FrequencyWords)
//   <lang>-en.txt   word pairs to English (facebookresearch/MUSE)
//   yi-kaikki.jsonl Yiddish entries of Wiktionary (kaikki.org)
//   de-sentences.tsv.bz2  German sentences (tatoeba.org)
// Input from fetch-signbank.mjs:
//   signbank.json
//
// English is the link between a language and the signs. Only the
// English data file has English words in it.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const ROOT = new URL('..', import.meta.url).pathname
const CACHE = ROOT + '.cache/'
const LANGS = ['nl', 'ru', 'es', 'de', 'en', 'fr', 'it', 'he', 'yi', 'ar', 'fa']
const TOP = 10000
const FREQ =
  'https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/'
const PAIRS = 'https://dl.fbaipublicfiles.com/arrival/dictionaries/'
const YIDDISH =
  'https://kaikki.org/dictionary/Yiddish/kaikki.org-dictionary-Yiddish.jsonl'

const GERMAN_SENTENCES =
  'https://downloads.tatoeba.org/exports/per_language/deu/deu_sentences.tsv.bz2'

const download = async (file, url) => {
  if (existsSync(CACHE + file)) return
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  writeFileSync(CACHE + file, Buffer.from(await res.arrayBuffer()))
}

const lines = async (file, url) => {
  await download(file, url)
  return readFileSync(CACHE + file, 'utf8').split('\n').filter(Boolean)
}

// English keyword -> sign ids. A sign whose gloss is the keyword
// goes first.
const signbank = JSON.parse(readFileSync(CACHE + 'signbank.json', 'utf8'))
const byKeyword = new Map()
for (const [id, { gloss, keywords, video }] of Object.entries(signbank)) {
  if (!video) continue
  for (const k of new Set([...keywords, gloss.toLowerCase()])) {
    if (!byKeyword.has(k)) byKeyword.set(k, [])
    const list = byKeyword.get(k)
    if (gloss.toLowerCase() === k) list.unshift(+id)
    else list.push(+id)
  }
}

// Return [word, englishWords] for the most common words of a language.
const common = async lang => {
  const words = (await lines(`${lang}_50k.txt`, `${FREQ}${lang}/${lang}_50k.txt`))
    .slice(0, TOP)
    .map(l => l.split(' ')[0])
  if (lang === 'en') return words.map(w => [w, [w]])
  const english = new Map()
  for (const l of await lines(`${lang}-en.txt`, `${PAIRS}${lang}-en.txt`)) {
    const [w, en] = l.split(/\s+/)
    if (!english.has(w)) english.set(w, [])
    english.get(w).push(en)
  }
  return words.map(w => [w, english.get(w) ?? []])
}

// Yiddish has no frequency list and no word pair list. Use the
// English definitions from Wiktionary. Put the words in the order of
// the frequency of their English definition.
const yiddish = async () => {
  const rank = new Map((await common('en')).map(([w], i) => [w, i]))
  const english = new Map()
  for (const l of await lines('yi-kaikki.jsonl', YIDDISH)) {
    const { word, pos, senses } = JSON.parse(l)
    if (pos === 'name' || pos === 'character') continue
    for (const { glosses = [], tags = [], form_of, alt_of } of senses) {
      if (form_of || alt_of || tags.includes('nonstandard')) continue
      const en = glosses
        .at(-1)
        ?.toLowerCase()
        .replace(/\([^)]*\)/g, '')
        .split(/[,;]/)
        .map(g => g.replace(/^\s*(to|a|an|the)\s+/, '').replace(/\.$/, '').trim())
        .filter(g => rank.has(g))
      if (!en?.length) continue
      if (!english.has(word)) english.set(word, [])
      english.get(word).push(...en)
    }
  }
  const best = en => Math.min(...en.map(e => rank.get(e)))
  return [...english].sort((a, b) => best(a[1]) - best(b[1]))
}

// The German frequency list is all lower case. Return a function that
// gives a word a capital letter if German sentences write it that way
// more often than not. The first word of a sentence does not count.
const germanCase = async () => {
  await download('de-sentences.tsv.bz2', GERMAN_SENTENCES)
  const text = execFileSync('bunzip2', ['-c', CACHE + 'de-sentences.tsv.bz2'], {
    encoding: 'utf8',
    maxBuffer: 1 << 30,
  })
  // lower case word -> count with a capital minus count without
  const score = new Map()
  for (const line of text.split('\n')) {
    const words = (line.split('\t')[2] ?? '').match(/\p{L}+/gu) ?? []
    for (const w of words.slice(1)) {
      const lower = w.toLowerCase()
      const capital = w === lower[0].toUpperCase() + lower.slice(1)
      if (capital || w === lower) {
        score.set(lower, (score.get(lower) ?? 0) + (capital ? 1 : -1))
      }
    }
  }
  return w => (score.get(w) > 0 ? w[0].toUpperCase() + w.slice(1) : w)
}

// English words that are not a link to a sign: the articles, which
// ASL does not have, and words of one letter other than "i", which
// match only the sign for that letter of the alphabet.
const noSign = e => e === 'the' || e === 'an' || (e.length === 1 && e !== 'i')

mkdirSync(ROOT + 'public/v', { recursive: true })
mkdirSync(ROOT + 'public/data', { recursive: true })
const used = new Set()
const counts = {}
for (const lang of LANGS) {
  // Each card is [word, signIds]. The first sign id is the one the
  // app shows. The others are signs that could also be correct, so
  // the app does not use them as wrong answers.
  const toCase = lang === 'de' ? await germanCase() : w => w
  const cards = []
  for (const [w, en] of lang === 'yi' ? await yiddish() : await common(lang)) {
    const signs = [
      ...new Set(
        en.filter(e => !noSign(e)).flatMap(e => byKeyword.get(e) ?? []),
      ),
    ]
    if (!signs.length) continue
    cards.push([lang === 'de' ? toCase(w) : w, signs])
    used.add(signs[0])
  }
  writeFileSync(`${ROOT}public/data/${lang}.json`, JSON.stringify(cards))
  counts[lang] = cards.length
  console.log(`${lang}: ${cards.length} cards`)
}
// The progress page needs only the number of cards in each language.
writeFileSync(ROOT + 'public/data/index.json', JSON.stringify(counts))
console.log(`${used.size} videos`)

const todo = [...used].filter(id => !existsSync(`${ROOT}public/v/${id}.mp4`))
let failed = 0
const worker = async () => {
  for (let id; (id = todo.pop()) !== undefined; ) {
    const res = await fetch('https://aslsignbank.com' + signbank[id].video, {
      headers: { 'user-agent': 'personal-flashcard-build/1.0 (node fetch)' },
    }).catch(() => null)
    if (!res?.ok) {
      failed++
      console.error(`failed: ${id}`)
      continue
    }
    writeFileSync(
      `${ROOT}public/v/${id}.mp4`,
      Buffer.from(await res.arrayBuffer()),
    )
    if (todo.length % 100 === 0) console.log(`${todo.length} videos left`)
    await new Promise(r => setTimeout(r, 150))
  }
}
await Promise.all([worker(), worker()])
if (failed) {
  console.error(`${failed} videos failed. Run the script again.`)
  process.exitCode = 1
}
