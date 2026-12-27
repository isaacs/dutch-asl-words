// Match the 10,000 most common Dutch words to ASL Signbank signs and
// write public/data.json. Download each matched video to public/v/.
//
// Inputs (in .cache/):
//   nl_50k.txt     Dutch word frequency list (hermitdave/FrequencyWords)
//   nl-en.txt      Dutch to English word pairs (facebookresearch/MUSE)
//   signbank.json  output of fetch-signbank.mjs
//
// English is only the link between the two. It is not in the output.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'

const ROOT = new URL('..', import.meta.url).pathname
const CACHE = ROOT + '.cache/'
const TOP = 10000
const lines = f => readFileSync(CACHE + f, 'utf8').split('\n').filter(Boolean)

const words = lines('nl_50k.txt')
  .slice(0, TOP)
  .map(l => l.split(' ')[0])

// Dutch word -> English words, in file order
const english = new Map()
for (const l of lines('nl-en.txt')) {
  const [nl, en] = l.split(/\s+/)
  if (!english.has(nl)) english.set(nl, [])
  english.get(nl).push(en)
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

// Each card is [dutchWord, signIds]. The first sign id is the one the
// app shows. The others are signs that could also be correct, so the
// app does not use them as wrong answers.
const cards = []
const used = new Set()
for (const w of words) {
  const signs = [
    ...new Set((english.get(w) ?? []).flatMap(en => byKeyword.get(en) ?? [])),
  ]
  if (!signs.length) continue
  cards.push([w, signs])
  used.add(signs[0])
}

mkdirSync(ROOT + 'public/v', { recursive: true })
writeFileSync(ROOT + 'public/data.json', JSON.stringify(cards))
console.log(`${cards.length} cards, ${used.size} videos`)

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
