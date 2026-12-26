import { clockTime, formatEventDate, normalizePrice, toUnix } from '../utils.js'

/**
 * Зібрати рядки списку за URL: театри показують кожен показ окремою карткою,
 * але всі вони ведуть на одну сторінку вистави.
 *
 * Якщо під одним URL різні назви, це не покази однієї події, а спільне
 * посилання (напр. на загальну афішу): тоді беремо лише першу картку.
 */
export function groupByUrl (rows) {
  const groups = new Map()
  for (const row of rows) {
    if (!row.url) continue
    if (!groups.has(row.url)) groups.set(row.url, [])
    groups.get(row.url).push(row)
  }
  return [...groups.values()].map((cards) => {
    const sharedLink = cards.some((card) => card.title !== cards[0].title)
    return { event: cards[0], cards: sharedLink ? [cards[0]] : cards, sharedLink }
  })
}

/** Показ із картки або сторінки події; null, якщо дату не розібрати. */
export function toShow (raw) {
  const unixTime = toUnix(raw.date, raw.time)
  if (!unixTime) return null
  return {
    unixTime,
    time: raw.time || clockTime(raw.date),
    price: normalizePrice(raw.price)
  }
}

/** Унікальні за часом покази з карток, від найранішого. */
export function toShows (cards) {
  const byTime = new Map()
  // «12:00, 14:00» в одній картці — два покази того самого дня
  const single = cards.flatMap((card) =>
    card.time?.includes(',')
      ? card.time.split(',').map((time) => ({ ...card, time: time.trim() }))
      : [card]
  )
  for (const card of single) {
    const show = toShow(card)
    if (show && !byTime.has(show.unixTime)) byTime.set(show.unixTime, show)
  }
  return [...byTime.values()].sort((a, b) => a.unixTime - b.unixTime)
}

/**
 * Покази, яких ще немає в події. Картка без часу не додає показ у день, який
 * уже є: час міг бути взятий зі сторінки події, і це той самий показ.
 */
export function missingShows (shows, existing) {
  const times = new Set(existing.map((show) => show.unixTime))
  const days = new Set(existing.map((show) => formatEventDate(show.unixTime)))
  return shows.filter((show) =>
    !times.has(show.unixTime) &&
    (show.time || !days.has(formatEventDate(show.unixTime)))
  )
}

/** Найближчий майбутній показ, а якщо всі минули — останній. */
export function nearestShow (shows, now = Math.floor(Date.now() / 1000)) {
  const sorted = [...shows].sort((a, b) => a.unixTime - b.unixTime)
  return sorted.find((show) => show.unixTime >= now) || sorted.at(-1) || null
}
