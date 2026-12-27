import { answer, pick, distractors, merge, HIDDEN } from './srs.js'

// localStorage keys. Each user has a separate state on this device.
const USER = 'dutch-asl-user'
const stateKey = () => `dutch-asl-state:${user}`
const $card = document.getElementById('card')
const $stats = document.getElementById('stats')
const $sync = document.getElementById('sync')
const $user = document.getElementById('user')

const cards = await (await fetch('data.json')).json()
const index = new Map(cards.map(([w], i) => [w, i]))
let user = localStorage.getItem(USER)
let state = {}
let last
let keys = {}

// Sync with the server: get the remote state, join it with the local
// state, and send the result back if this device has changes.
let dirty = false
let syncTimer
const sync = async () => {
  clearTimeout(syncTimer)
  syncTimer = undefined
  if (!user) return
  try {
    const res = await fetch('/api/state')
    if (res.status === 401) return showLogin()
    if (!res.ok) throw new Error(res.status)
    state = merge(state, await res.json())
    localStorage.setItem(stateKey(), JSON.stringify(state))
    if (dirty) {
      dirty = false
      const put = await fetch('/api/state', {
        method: 'PUT',
        body: JSON.stringify(state),
      })
      if (!put.ok) throw new Error(put.status)
    }
    $sync.textContent = ''
  } catch {
    dirty = true
    $sync.textContent = 'niet gesynchroniseerd'
  }
}
const changed = () => {
  localStorage.setItem(stateKey(), JSON.stringify(state))
  dirty = true
  syncTimer ??= setTimeout(sync, 15_000)
}
document.addEventListener('visibilitychange', sync)

const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props)
  e.append(...children)
  return e
}
const video = id => {
  const v = el('video', { muted: true, loop: true, autoplay: true })
  v.setAttribute('playsinline', '')
  v.src = `v/${id}.mp4`
  return v
}
const shuffle = a => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

const next = () => {
  const w = pick(cards, state, Date.now(), last)
  last = w
  const i = index.get(w)
  if (state[w]) quiz(i)
  else intro(i)
  const seen = cards.filter(([w]) => state[w] && state[w].s !== HIDDEN)
  $stats.textContent = `${seen.length} / ${cards.length} woorden`
}

const nextButton = () => {
  keys = { Enter: next, ' ': next }
  return el('button', { className: 'next', onclick: next }, 'Verder')
}

// First time: show the word and the sign together.
const intro = i => {
  const [w, [sign]] = cards[i]
  answer(state, w, false, Date.now())
  changed()
  $card.replaceChildren(
    el('div', { className: 'label' }, 'Nieuw woord'),
    el('div', { className: 'word' }, w),
    el('div', { className: 'prompt' }, video(sign)),
    nextButton(),
  )
}

// Show a word with 3 signs, or a sign with 3 words.
const quiz = i => {
  const [w, [sign]] = cards[i]
  const toSign = Math.random() < 0.5
  const usable = j => state[cards[j][0]]?.s !== HIDDEN
  const options = shuffle([i, ...distractors(cards, i, usable)])
  const $after = el('div', { className: 'after' })

  const choose = j => {
    keys = {}
    buttons.forEach((b, n) => {
      b.disabled = true
      if (options[n] === i) b.classList.add('right')
      else if (options[n] === j) b.classList.add('wrong')
    })
    answer(state, w, j === i, Date.now())
    changed()
    $after.append(
      nextButton(),
      el(
        'a',
        {
          href: `https://aslsignbank.com/dictionary/gloss/${sign}.html`,
          target: '_blank',
          rel: 'noopener',
        },
        'Bron: ASL Signbank',
      ),
      el(
        'button',
        {
          className: 'hide',
          onclick: () => {
            state[w] = { s: HIDDEN, d: 0, t: Date.now() }
            changed()
            next()
          },
        },
        'Dit paar klopt niet, verberg het',
      ),
    )
  }

  const buttons = options.map(j =>
    toSign
      ? el(
          'button',
          { className: 'video', onclick: () => choose(j) },
          video(cards[j][1][0]),
        )
      : el('button', { onclick: () => choose(j) }, cards[j][0]),
  )
  keys = Object.fromEntries(options.map((j, n) => [n + 1, () => choose(j)]))

  $card.replaceChildren(
    toSign
      ? el('div', { className: 'word' }, w)
      : el('div', { className: 'prompt' }, video(sign)),
    el('div', { className: 'choices' }, ...buttons),
    $after,
  )
}

document.addEventListener('keydown', e => {
  const fn = keys[e.key]
  if (!fn) return
  e.preventDefault()
  fn()
})

// Show the login form. A new name makes a new account.
const showLogin = () => {
  user = null
  localStorage.removeItem(USER)
  clearTimeout(syncTimer)
  syncTimer = undefined
  keys = {}
  $stats.textContent = $sync.textContent = ''
  $user.replaceChildren()
  const $name = el('input', {
    placeholder: 'Naam',
    autocomplete: 'username',
    autocapitalize: 'none',
    required: true,
  })
  const $password = el('input', {
    type: 'password',
    placeholder: 'Wachtwoord',
    autocomplete: 'current-password',
    required: true,
  })
  const $error = el('div', { className: 'error' })
  const onsubmit = async e => {
    e.preventDefault()
    const res = await fetch('/api/login', {
      method: 'POST',
      body: JSON.stringify({
        username: $name.value,
        password: $password.value,
      }),
    }).catch(() => null)
    if (res?.ok) {
      user = (await res.json()).username
      localStorage.setItem(USER, user)
      return start()
    }
    $error.textContent =
      res?.status === 401 ? 'Dit wachtwoord klopt niet.'
      : res?.status === 400 ?
        'Gebruik in de naam alleen letters, cijfers, punt of streepje.'
      : 'Er ging iets mis. Probeer het opnieuw.'
  }
  $card.replaceChildren(
    el(
      'form',
      { onsubmit },
      $name,
      $password,
      el('button', { className: 'next' }, 'Inloggen'),
      $error,
      el('div', { className: 'label' }, 'Nieuwe naam? Dan maak je een account.'),
    ),
  )
}

const logout = async () => {
  await fetch('/api/logout', { method: 'POST' }).catch(() => {})
  showLogin()
}

const start = async () => {
  state = JSON.parse(localStorage.getItem(stateKey()) ?? '{}')
  dirty = false
  last = undefined
  $user.replaceChildren(
    `${user} · `,
    el('button', { className: 'hide', onclick: logout }, 'uitloggen'),
  )
  await sync()
  if (user) next()
}

if (user) await start()
else showLogin()
