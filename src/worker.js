// Cloudflare serves the files in public/ directly, but not the videos.
// This worker gets the video requests and all requests that match no
// file.
//
// KV keys:
//   user:<name>      { salt, hash } of the password
//   session:<token>  the user name of a logged in browser
//   state:<name>     the learning state of that user
export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url)
    if (pathname.startsWith('/v/')) return video(req, env)
    if (pathname === '/api/login') return login(req, env)
    if (pathname === '/api/logout') return logout(req, env)
    if (pathname === '/api/state') return state(req, env)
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
    // The first account gets the state from before the app had
    // accounts.
    const old = await env.STATE.get('state')
    if (old) {
      await env.STATE.put(`state:${name}`, old)
      await env.STATE.delete('state')
    }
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

// Store the learning state of the logged in user so that all their
// devices share it.
const state = async (req, env) => {
  const session = token(req)
  const name = session && (await env.STATE.get(`session:${session}`))
  if (!name) return new Response(null, { status: 401 })
  if (req.method === 'PUT') {
    await env.STATE.put(`state:${name}`, await req.text())
    return new Response(null, { status: 204 })
  }
  return new Response((await env.STATE.get(`state:${name}`)) ?? '{}', {
    headers: { 'content-type': 'application/json' },
  })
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
