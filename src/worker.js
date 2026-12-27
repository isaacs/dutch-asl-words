// Cloudflare serves the files in public/ directly, but not the videos.
// This worker gets the video requests and all requests that match no
// file.
//
// KV keys:
//   user:<name>      { salt, hash } of the password
//   session:<token>  the user name of a logged in browser
//   lang:<name>      the written language that user chose last
//   state:<name>:<lang>  the learning state of that user in a language
//   history:<name>:<lang>  { [date]: number of words seen } by day
import { HIDDEN } from '../public/srs.js'

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url)
    if (pathname.startsWith('/v/')) return video(req, env)
    if (pathname === '/api/login') return login(req, env)
    if (pathname === '/api/logout') return logout(req, env)
    if (pathname === '/api/me') return me(req, env)
    if (pathname === '/api/lang') return lang(req, env)
    if (pathname === '/api/state') return state(req, env)
    if (pathname === '/api/stats') return stats(req, env)
    if (pathname === '/api/unhide') return unhide(req, env)
    return new Response('not found', { status: 404 })
  },
}

const YEAR = 365 * 24 * 60 * 60

const hex = bytes =>
  [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('')

const hashPassword = async (password, salt) => {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  return hex(
    await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: new TextEncoder().encode(salt),
        iterations: 100_000,
      },
      key,
      256,
    ),
  )
}

const token = req =>
  /(?:^|; )session=([0-9a-f]+)/.exec(req.headers.get('cookie') ?? '')?.[1]

const cookie = (value, maxAge) =>
  `session=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`

// Log in. If the name is new, make an account with this password.
const login = async (req, env) => {
  if (req.method !== 'POST') return new Response(null, { status: 405 })
  const body = await req.json().catch(() => ({}))
  const name = String(body.username ?? '').trim().toLowerCase()
  const password = String(body.password ?? '')
  if (!/^[a-z0-9._-]{1,32}$/.test(name) || !password) {
    return new Response(null, { status: 400 })
  }
  const user = await env.STATE.get(`user:${name}`, 'json')
  if (user) {
    if ((await hashPassword(password, user.salt)) !== user.hash) {
      return new Response(null, { status: 401 })
    }
  } else {
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)))
    const hash = await hashPassword(password, salt)
    await env.STATE.put(`user:${name}`, JSON.stringify({ salt, hash }))
  }
  const session = hex(crypto.getRandomValues(new Uint8Array(32)))
  await env.STATE.put(`session:${session}`, name, { expirationTtl: YEAR })
  return Response.json(
    { username: name },
    { headers: { 'set-cookie': cookie(session, YEAR) } },
  )
}

const logout = async (req, env) => {
  const session = token(req)
  if (session) await env.STATE.delete(`session:${session}`)
  return new Response(null, {
    status: 204,
    headers: { 'set-cookie': cookie('', 0) },
  })
}

// Return the name of the logged in user, if there is one.
const whoami = async (req, env) => {
  const session = token(req)
  return session && (await env.STATE.get(`session:${session}`))
}

const me = async (req, env) => {
  const name = await whoami(req, env)
  if (!name) return new Response(null, { status: 401 })
  return Response.json({
    username: name,
    lang: (await env.STATE.get(`lang:${name}`)) ?? 'nl',
  })
}

// Store the written language that the user chose.
const lang = async (req, env) => {
  const name = await whoami(req, env)
  if (!name) return new Response(null, { status: 401 })
  const value = await req.text()
  if (req.method !== 'PUT' || !/^[a-z]{2}$/.test(value)) {
    return new Response(null, { status: 400 })
  }
  await env.STATE.put(`lang:${name}`, value)
  return new Response(null, { status: 204 })
}

// Store the learning state of the logged in user so that all their
// devices share it. Each written language has a separate state.
const state = async (req, env) => {
  const name = await whoami(req, env)
  if (!name) return new Response(null, { status: 401 })
  const language = new URL(req.url).searchParams.get('lang') ?? ''
  if (!/^[a-z]{2}$/.test(language)) return new Response(null, { status: 400 })
  const key = `state:${name}:${language}`
  if (req.method === 'PUT') {
    const records = await req.json().catch(() => null)
    if (!records) return new Response(null, { status: 400 })
    await env.STATE.put(key, JSON.stringify(records))
    await record(env, name, language, records)
    return new Response(null, { status: 204 })
  }
  return new Response((await env.STATE.get(key)) ?? '{}', {
    headers: { 'content-type': 'application/json' },
  })
}

// Count the words of a state by stage: in the first day, known, and
// well known (an interval of 16 days or more).
const stages = records => {
  const out = [0, 0, 0]
  for (const { s } of Object.values(records)) {
    if (s !== HIDDEN) out[s < 2 ? 0 : s < 5 ? 1 : 2]++
  }
  return out
}

// Save the number of words seen today (UTC) for the progress chart.
const record = async (env, name, language, records) => {
  const key = `history:${name}:${language}`
  const history = (await env.STATE.get(key, 'json')) ?? {}
  const [a, b, c] = stages(records)
  history[new Date().toISOString().slice(0, 10)] = a + b + c
  await env.STATE.put(key, JSON.stringify(history))
}

// Data for the progress page: the hidden words and history of the
// user, and the stage counts of all users in each language.
const stats = async (req, env) => {
  const name = await whoami(req, env)
  if (!name) return new Response(null, { status: 401 })
  const langs = {}
  const board = {}
  const { keys } = await env.STATE.list({ prefix: 'state:' })
  await Promise.all(
    keys.map(async ({ name: key }) => {
      const [, user, language] = key.split(':')
      if (!language) return
      const records = (await env.STATE.get(key, 'json')) ?? {}
      ;(board[language] ??= []).push({ name: user, stages: stages(records) })
      if (user !== name) return
      langs[language] = {
        hidden: Object.keys(records).filter(w => records[w].s === HIDDEN),
        history:
          (await env.STATE.get(`history:${name}:${language}`, 'json')) ?? {},
      }
    }),
  )
  return Response.json({
    username: name,
    lang: (await env.STATE.get(`lang:${name}`)) ?? 'nl',
    langs,
    board,
  })
}

// Make a hidden word a card again. The new record is due now. Its
// time is new, so it replaces the hidden record on each device.
const unhide = async (req, env) => {
  const name = await whoami(req, env)
  if (!name) return new Response(null, { status: 401 })
  const language = new URL(req.url).searchParams.get('lang') ?? ''
  const key = `state:${name}:${language}`
  const records = await env.STATE.get(key, 'json')
  const word = await req.text()
  if (req.method !== 'POST' || records?.[word]?.s !== HIDDEN) {
    return new Response(null, { status: 400 })
  }
  const now = Date.now()
  records[word] = { s: 0, d: now, t: now }
  await env.STATE.put(key, JSON.stringify(records))
  return new Response(null, { status: 204 })
}

// Safari plays a video only if the server answers byte range requests.
// The asset server does not, so cut the range out of the file here.
const video = async (req, env) => {
  const res = await env.ASSETS.fetch(new Request(req.url))
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') ?? '')
  if (!res.ok || !range) return res
  const body = await res.arrayBuffer()
  const size = body.byteLength
  const start = Number(range[1])
  const end = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1)
  if (start > end) {
    return new Response(null, {
      status: 416,
      headers: { 'content-range': `bytes */${size}` },
    })
  }
  return new Response(body.slice(start, end + 1), {
    status: 206,
    headers: {
      'content-type': 'video/mp4',
      'content-range': `bytes ${start}-${end}/${size}`,
      'accept-ranges': 'bytes',
    },
  })
}
