// Cloudflare serves the files in public/ directly, but not the videos.
// This worker gets the video requests and all requests that match no
// file.
export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url)
    if (pathname.startsWith('/v/')) return video(req, env)
    if (pathname === '/api/state') return state(req, env)
    return new Response('not found', { status: 404 })
  },
}

// Store the learning state so that all devices share it.
const state = async (req, env) => {
  if (req.method === 'PUT') {
    await env.STATE.put('state', await req.text())
    return new Response(null, { status: 204 })
  }
  return new Response((await env.STATE.get('state')) ?? '{}', {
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
