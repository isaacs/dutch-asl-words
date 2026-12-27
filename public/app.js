import { answer, pick, distractors, merge, HIDDEN } from './srs.js'
import { LANGS } from './i18n.js'

// localStorage keys. Each user has a separate state for each written
// language on this device.
const USER = 'dutch-asl-user'
const LANG = 'dutch-asl-lang'
const stateKey = () => `dutch-asl-state:${user}:${lang}`
const $card = document.getElementById('card')
const $stats = document.getElementById('stats')
const $sync = document.getElementById('sync')
const $user = document.getElementById('user')

let user = localStorage.getItem(USER)
let lang = localStorage.getItem(LANG) ?? 'nl'
let t = LANGS[lang]
let cards = []
let index = new Map()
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
  const url = `/api/state?lang=${lang}`
  try {
    const res = await fetch(url)
    if (res.status === 401) return showLogin()
    if (!res.ok) throw new Error(res.status)
    const remote = await res.json()
    // The user chose a different language during the request.
    if (!url.endsWith(lang)) return
    state = merge(state, remote)
    localStorage.setItem(stateKey(), JSON.stringify(state))
    if (dirty) {
      dirty = false
      const put = await fetch(url, {
        method: 'PUT',
        body: JSON.stringify(state),
      })
      if (!put.ok) throw new Error(put.status)
    }
    $sync.textContent = ''
  } catch {
    dirty = true
    $sync.textContent = t.unsynced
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
  $stats.textContent = `${seen.length} / ${cards.length} ${t.words}`
}

const nextKeys = { Enter: next, ' ': next }
const nextButton = () =>
  el('button', { className: 'next', onclick: next }, t.next)

// First time: show the word and the sign together.
const intro = i => {
  const [w, [sign]] = cards[i]
  answer(state, w, false, Date.now())
  changed()
  $card.replaceChildren(
    el('div', { className: 'label' }, t.newWord),
    el('div', { className: 'word' }, w),
    el('div', { className: 'prompt' }, video(sign)),
    nextButton(),
  )
  keys = nextKeys
}

// Show a word with 3 signs, or a sign with 3 words.
const quiz = i => {
  const [w, [sign]] = cards[i]
  const toSign = Math.random() < 0.5
  const usable = j => state[cards[j][0]]?.s !== HIDDEN
  const options = shuffle([i, ...distractors(cards, i, usable)])
  // This area is in the page from the start, but not visible, so
  // that an answer does not move the choices.
  const $after = el(
    'div',
    { className: 'after' },
    el(
      'a',
      {
        className: 'small',
        href: `https://aslsignbank.com/dictionary/gloss/${sign}.html`,
        target: '_blank',
        rel: 'noopener',
      },
      t.source,
    ),
    nextButton(),
    el(
      'button',
      {
        className: 'small',
        onclick: () => {
          state[w] = { s: HIDDEN, d: 0, t: Date.now() }
          changed()
          next()
        },
      },
      t.hide,
    ),
  )

  const choose = j => {
    buttons.forEach((b, n) => {
      b.disabled = true
      if (options[n] === i) b.classList.add('right')
      else if (options[n] === j) b.classList.add('wrong')
    })
    answer(state, w, j === i, Date.now())
    changed()
    $after.classList.add('shown')
    keys = nextKeys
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
  document.documentElement.lang = lang
  document.documentElement.dir = t.rtl ? 'rtl' : 'ltr'
  $user.replaceChildren()
  const $name = el('input', {
    placeholder: t.username,
    autocomplete: 'username',
    autocapitalize: 'none',
    required: true,
  })
  const $password = el('input', {
    type: 'password',
    placeholder: t.password,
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
      res?.status === 401 ? t.wrongPassword
      : res?.status === 400 ? t.badName
      : t.failed
  }
  $card.replaceChildren(
    el(
      'form',
      { onsubmit },
      $name,
      $password,
      el('button', { className: 'next' }, t.login),
      $error,
      el('div', { className: 'label' }, t.newAccount),
    ),
  )
}

const logout = async () => {
  await fetch('/api/logout', { method: 'POST' }).catch(() => {})
  showLogin()
}

// Use a written language: its interface text, its cards, and the
// state of the user in that language.
const setLang = async l => {
  lang = LANGS[l] ? l : 'nl'
  t = LANGS[lang]
  localStorage.setItem(LANG, lang)
  document.documentElement.lang = lang
  document.documentElement.dir = t.rtl ? 'rtl' : 'ltr'
  cards = await (await fetch(`data/${lang}.json`)).json()
  index = new Map(cards.map(([w], i) => [w, i]))
  state = JSON.parse(localStorage.getItem(stateKey()) ?? '{}')
  dirty = false
  last = undefined
  const $lang = el(
    'select',
    {
      onchange: async () => {
        // Send the changes in the old language before the switch.
        if (dirty) await sync()
        fetch('/api/lang', { method: 'PUT', body: $lang.value }).catch(() => {})
        setLang($lang.value)
      },
    },
    ...Object.entries(LANGS).map(([value, { name }]) =>
      el('option', { value, selected: value === lang }, name),
    ),
  )
  $user.replaceChildren(
    el(
      'a',
      {
        href: 'stats',
        onclick: async e => {
          // Send the last answers first, so the page shows them.
          e.preventDefault()
          if (dirty) await sync()
          location.href = 'stats'
        },
      },
      t.progress,
    ),
    ' ',
    $lang,
    ` ${user} · `,
    el('button', { className: 'hide', onclick: logout }, t.logout),
  )
  await sync()
  if (user) next()
}

// Get the language that the user chose last, on any device. With no
// network, use the last language of this device.
const start = async () => {
  const res = await fetch('/api/me').catch(() => null)
  if (res?.status === 401) return showLogin()
  await setLang(res?.ok ? (await res.json()).lang : lang)
}

if (user) await start()
else showLogin()
