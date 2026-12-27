// Fetch the public sign list from ASL Signbank (https://aslsignbank.com,
// CC BY-NC-SA 4.0) into .cache/signbank.json. Each entry has the sign id,
// the ID gloss, the English keywords, and the video path.
// The script saves progress, so a second run fetches only missing signs.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'

const ROOT = new URL('..', import.meta.url).pathname
const OUT = ROOT + '.cache/signbank.json'
const BASE = 'https://aslsignbank.com'
const headers = { 'user-agent': 'personal-flashcard-build/1.0 (node fetch)' }
const sleep = ms => new Promise(r => setTimeout(r, ms))

const get = async path => {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(BASE + path, { headers })
      if (res.ok) return await res.text()
      if (res.status === 404) return ''
      throw new Error(`${res.status} ${path}`)
    } catch (er) {
      if (attempt === 4) throw er
      await sleep(2000 * (attempt + 1))
    }
  }
}

const decode = s =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&')

const idsOnPage = html =>
  JSON.parse(html.match(/objects_on_this_page\s*=\s*(\[[^\]]*\])/)[1])

const text = (html, cls) => {
  const m = html.match(
    new RegExp(`<td class="${cls}">([\\s\\S]*?)</td>`),
  )
  return m ? m[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : ''
}

mkdirSync(ROOT + '.cache', { recursive: true })
const signs = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {}

const first = await get('/signs/show_all/')
const pages = Math.max(
  ...[...first.matchAll(/page=(\d+)/g)].map(m => +m[1]),
)
const ids = idsOnPage(first)
for (let p = 2; p <= pages; p++) {
  ids.push(...idsOnPage(await get(`/signs/show_all/?page=${p}`)))
  await sleep(200)
}
console.log(`${ids.length} signs on ${pages} pages`)

const todo = ids.filter(id => !(id in signs))
let done = 0
const worker = async () => {
  for (let id; (id = todo.pop()) !== undefined; ) {
    const row = await get(`/dictionary/ajax/glossrow/${id}/`)
    const video = row.match(/<video[^>]*src="([^"]+\.mp4)"/)
    signs[id] = {
      gloss: text(row, 'annotation_en_US'),
      keywords: text(row, 'translation_en_US')
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean),
      video: video ? encodeURI(decode(video[1])) : null,
    }
    if (++done % 100 === 0) {
      writeFileSync(OUT, JSON.stringify(signs))
      console.log(`${done}/${done + todo.length}`)
    }
    await sleep(150)
  }
}
await Promise.all([worker(), worker()])
writeFileSync(OUT, JSON.stringify(signs))
console.log(`wrote ${Object.keys(signs).length} signs`)
