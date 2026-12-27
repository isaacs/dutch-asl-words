// The progress page: the progress of the user in each language, a
// leaderboard of all users, and the words that the user hid.
import { LANGS } from './i18n.js'

const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props)
  e.append(...children)
  return e
}
const sum = a => a.reduce((x, y) => x + y, 0)

// A thin bar, split by stage. `scale` is the count that fills the
// full width.
const stageBar = (t, stages, scale) =>
  el(
    'div',
    { className: 'bar' },
    ...stages.map((n, i) =>
      el('div', {
        className: `stage-${i}`,
        style: `width: ${(100 * n) / scale}%`,
        title: `${[t.learning, t.known, t.mature][i]}: ${n}`,
        hidden: n === 0,
      }),
    ),
  )

// The names of the stages, each with its color. With `stages`, each
// name also has its count.
const legend = (t, stages) =>
  el(
    'div',
    { className: 'legend' },
    ...[t.learning, t.known, t.mature].map((label, i) =>
      el(
        'span',
        {},
        el('i', { className: `stage-${i}` }),
        stages ? `${label} ${stages[i]}` : label,
      ),
    ),
  )

// A line chart of the number of words seen, by day. The result is a
// list with the chart, or an empty list.
const historyChart = history => {
  const points = Object.entries(history)
    .sort()
    .map(([day, n]) => [Date.parse(day), n, day])
  // One day of data makes no line.
  if (points.length < 2) return []
  const W = 320
  const H = 96
  const left = 6
  const right = W - 40
  const top = 12
  const bottom = H - 22
  const t0 = points[0][0]
  const span = points.at(-1)[0] - t0
  const max = Math.max(...points.map(p => p[1]), 1)
  const x = time => left + ((time - t0) / span) * (right - left)
  const y = n => bottom - (n / max) * (bottom - top)
  const [, lastN, lastDay] = points.at(-1)
  const svg = el('div', { className: 'chart' })
  // Only numbers and dates go into this markup.
  svg.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img">
      <line class="axis" x1="${left}" x2="${right}" y1="${bottom}" y2="${bottom}" />
      <polyline class="line" points="${points.map(p => `${x(p[0])},${y(p[1])}`).join(' ')}" />
      ${points
        .map(
          p => `<circle class="dot" cx="${x(p[0])}" cy="${y(p[1])}" r="4">
            <title>${p[2]}: ${p[1]}</title></circle>`,
        )
        .join('')}
      <text class="value" x="${right + 8}" y="${y(lastN) + 4}">${lastN}</text>
      <text class="tick" x="${left}" y="${H - 6}">${points[0][2]}</text>
      <text class="tick" x="${right}" y="${H - 6}" text-anchor="end">${lastDay}</text>
    </svg>`
  return [svg]
}

const render = (stats, totals) => {
  const t = LANGS[stats.lang] ?? LANGS.nl
  document.documentElement.lang = stats.lang
  document.documentElement.dir = t.rtl ? 'rtl' : 'ltr'
  document.getElementById('back').textContent = t.practice
  document.getElementById('user').textContent = stats.username
  const today = new Date().toISOString().slice(0, 10)
  const langs = Object.keys(LANGS).filter(l => stats.board[l])

  const mine = langs
    .filter(l => stats.langs[l])
    .map(l => {
      const { stages } = stats.board[l].find(u => u.name === stats.username)
      const seen = sum(stages)
      return el(
        'section',
        {},
        el(
          'h2',
          {},
          el('span', { dir: 'auto' }, LANGS[l].name),
          el('span', { className: 'count' }, `${seen} / ${totals[l]} ${t.words}`),
        ),
        stageBar(t, stages, seen || 1),
        legend(t, stages),
        ...historyChart({ ...stats.langs[l].history, [today]: seen }),
      )
    })

  const board = langs.map(l => {
    const users = stats.board[l]
      .map(u => ({ ...u, seen: sum(u.stages) }))
      .sort((a, b) => b.seen - a.seen)
    return el(
      'section',
      {},
      el('h2', {}, el('span', { dir: 'auto' }, LANGS[l].name)),
      ...users.map(u =>
        el(
          'div',
          { className: u.name === stats.username ? 'row me' : 'row' },
          el('span', { className: 'name' }, u.name),
          stageBar(t, u.stages, users[0].seen || 1),
          el('span', { className: 'count' }, String(u.seen)),
        ),
      ),
    )
  })

  const hidden = langs
    .filter(l => stats.langs[l]?.hidden.length)
    .map(l =>
      el(
        'section',
        {},
        el('h2', {}, el('span', { dir: 'auto' }, LANGS[l].name)),
        el(
          'div',
          { className: 'chips' },
          ...stats.langs[l].hidden.sort().map(word =>
            el(
              'span',
              { className: 'chip' },
              el('span', { dir: 'auto' }, word),
              el(
                'button',
                {
                  className: 'small',
                  onclick: async () => {
                    await fetch(`/api/unhide?lang=${l}`, {
                      method: 'POST',
                      body: word,
                    })
                    load()
                  },
                },
                t.unhide,
              ),
            ),
          ),
        ),
      ),
    )

  document.getElementById('page').replaceChildren(
    el('h1', {}, t.progress),
    ...mine,
    el('h1', {}, t.leaderboard),
    legend(t),
    ...board,
    ...(hidden.length ? [el('h1', {}, t.hiddenWords), ...hidden] : []),
  )
}

const load = async () => {
  const res = await fetch('/api/stats')
  if (res.status === 401) return location.replace('./')
  render(await res.json(), await (await fetch('data/index.json')).json())
}
load()
