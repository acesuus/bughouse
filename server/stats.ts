/** Counts visitors and games per day, for the owner's private page. Of a person it only keeps their browser's random token and two dates. */

/** One day, in UTC. */
export interface Day {
  day: string
  visitors: number
  started: number
  finished: number
  /** Started games with two real players or more. */
  together: number
  /** Players who had also played on an earlier day. */
  returned: number
}

const today = () => new Date().toISOString().slice(0, 10)
/** Made-up tokens can't fill the storage. shortcut: visitors above this aren't counted, raise it when a real day comes close. */
const MOST_VISITORS = 10_000

/** The part of the lobby's storage that is used here. */
interface Sql {
  exec<Row extends Record<string, string | number | null>>(query: string, ...values: string[]): Iterable<Row>
}

export class Stats {
  constructor(private sql: Sql) {
    sql.exec('CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, visitors INTEGER NOT NULL DEFAULT 0, started INTEGER NOT NULL DEFAULT 0, finished INTEGER NOT NULL DEFAULT 0, together INTEGER NOT NULL DEFAULT 0, returned INTEGER NOT NULL DEFAULT 0)')
    sql.exec('CREATE TABLE IF NOT EXISTS people (token TEXT PRIMARY KEY, seen TEXT NOT NULL, played TEXT)')
  }

  visit(token: string) {
    const day = today()
    if (this.person(token)?.seen === day) return
    const [now] = this.sql.exec<{ visitors: number }>('SELECT visitors FROM days WHERE day = ?', day)
    if (now && now.visitors >= MOST_VISITORS) return
    this.sql.exec('INSERT INTO people (token, seen) VALUES (?, ?) ON CONFLICT (token) DO UPDATE SET seen = excluded.seen', token, day)
    this.add('visitors')
  }

  /** A game began, with these real players. */
  start(tokens: string[]) {
    const day = today()
    this.add('started')
    if (tokens.length > 1) this.add('together')
    for (const token of tokens) {
      this.visit(token)
      const played = this.person(token)?.played
      if (played === day) continue
      if (played) this.add('returned')
      this.sql.exec('UPDATE people SET played = ? WHERE token = ?', day, token)
    }
  }

  finish() {
    this.add('finished')
  }

  /** The last 30 days with something in them, newest first. */
  days(): Day[] {
    return [...this.sql.exec<Day & Record<string, string | number>>('SELECT day, visitors, started, finished, together, returned FROM days ORDER BY day DESC LIMIT 30')]
  }

  private person(token: string) {
    return [...this.sql.exec<{ seen: string; played: string | null }>('SELECT seen, played FROM people WHERE token = ?', token)][0]
  }

  private add(what: Exclude<keyof Day, 'day'>) {
    this.sql.exec(`INSERT INTO days (day, ${what}) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET ${what} = ${what} + 1`, today())
  }
}

const COLUMNS = [['visitors', 'Visitors'], ['started', 'Games started'], ['finished', 'Games finished'], ['together', 'Games with 2+ people'], ['returned', 'Players who came back']] as const

export function statsPage(days: Day[]): string {
  const now = days.find((d) => d.day === today()) ?? { day: today(), visitors: 0, started: 0, finished: 0, together: 0, returned: 0 }
  const name = (day: string) => new Date(day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const earlier = days.filter((d) => d !== now)
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bughouse Stats</title>
<style>
:root { --bg: #f2f2f7; --cell: #fff; --label: #000; --label-2: #5f5f66; --separator: rgba(60, 60, 67, 0.2); color-scheme: light dark; color: var(--label); background: var(--bg); font: 400 1.0625rem/1.3 -apple-system, BlinkMacSystemFont, system-ui, Roboto, 'Helvetica Neue', sans-serif; -webkit-text-size-adjust: 100%; }
@media (prefers-color-scheme: dark) { :root { --bg: #000; --cell: #1c1c1e; --label: #fff; --label-2: #a8a8af; --separator: rgba(84, 84, 88, 0.6); } }
* { box-sizing: border-box; margin: 0; }
main { max-width: 640px; margin: 0 auto; padding: 24px 16px 40px; }
h1 { font-size: 2rem; letter-spacing: -0.02em; }
h2 { margin: 28px 0 10px; font-size: 1.25rem; }
.cell { overflow: hidden; border-radius: 20px; background: var(--cell); }
dl div { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 52px; margin-left: 16px; padding-right: 16px; }
dl div + div { border-top: 1px solid var(--separator); }
dd { font-size: 1.5rem; font-weight: 600; }
dd, td { font-variant-numeric: tabular-nums; }
.detail { margin-top: 12px; color: var(--label-2); font-size: 0.8125rem; line-height: 1.4; }
.table { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: 12px 5px; text-align: right; }
tr > :first-child { padding-left: 16px; text-align: left; white-space: nowrap; }
tr > :last-child { padding-right: 16px; }
thead th { color: var(--label-2); font-size: 0.75rem; font-weight: 400; vertical-align: bottom; }
tbody th { font-weight: 400; }
tbody tr { border-top: 1px solid var(--separator); }
</style>
<main>
<h1>Bughouse Stats</h1>
<h2>Today</h2>
<dl class="cell">${COLUMNS.map(([key, label]) => `<div><dt>${label}</dt><dd data-stat="${key}">${now[key]}</dd></div>`).join('')}</dl>
<h2>Earlier</h2>
${earlier.length ? `<div class="cell table"><table><thead><tr><th scope="col">Day</th><th scope="col">Visitors</th><th scope="col">Started</th><th scope="col">Finished</th><th scope="col">2+ people</th><th scope="col">Came back</th></tr></thead><tbody>${earlier.map((d) => `<tr><th scope="row">${name(d.day)}</th>${COLUMNS.map(([key]) => `<td>${d[key]}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="detail">The first full day shows here tomorrow.</p>'}
<p class="detail">A visitor is one browser, so someone with a phone and a computer counts twice. Your own visits count too. A game that ran out of time after everyone had left isn’t finished. Days start at midnight UTC.</p>
</main>
</html>`
}
