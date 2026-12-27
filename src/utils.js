import { config } from './config.js'
import { logger } from './logger.js'
const { googleMaps, nominatim } = config
const log = logger.child({ module: 'utils' })
let logClients = []

export function broadcastLog (message) {
  const payload = JSON.stringify({ message, time: new Date().toISOString() })
  logClients.forEach((client) => {
    try {
      client.socket.send(payload)
    } catch (err) {
      log.error({ err }, 'Failed to send log')
    }
  })
}

export function addLogClient (connection) {
  if (!connection?.socket) return void log.error('⚠️ Tried to add invalid WebSocket connection')
  const socket = connection.socket
  logClients.push({ socket })

  socket.on('close', () => {
    logClients = logClients.filter((c) => c.socket !== socket)
  })
}

const UA_MONTHS = {
  січня: 1,
  лютого: 2,
  березня: 3,
  квітня: 4,
  травня: 5,
  червня: 6,
  липня: 7,
  серпня: 8,
  вересня: 9,
  жовтня: 10,
  листопада: 11,
  грудня: 12
}

// Рік, коли сайт його не вказав. Афіша показує найближчі покази, і вони
// бувають по обидва боки Нового року: наприкінці грудня «27 грудня» — цього
// року, а «31 січня» — наступного; на початку січня «28 грудня» — минулого.
// Беремо найраніший рік, у якому дата не минула більш ніж місяць тому
// (місяць запасу — для подій, що щойно минули).
export function guessYear (month, day, now = new Date()) {
  const monthAgo = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate())
  const year = now.getFullYear()
  return [year - 1, year, year + 1].find((y) => new Date(y, month - 1, day) >= monthAgo) ?? year + 1
}

export function parseDateParts (dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null

  let match = dateStr.match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/)
  if (match) return { year: +match[1], month: +match[2], day: +match[3] }

  match = dateStr.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/)
  if (match) {
    let year = +match[3]
    if (year < 100) year += 2000
    return { day: +match[1], month: +match[2], year }
  }

  match = dateStr.match(/(\d{1,2})\s+([а-яіїєґА-ЯІЇЄҐ]+)\.?\s*(\d{4})?/u)
  if (match) {
    const month = UA_MONTHS[match[2].toLowerCase()]
    if (month) {
      return {
        day: +match[1],
        month,
        year: match[3] ? +match[3] : guessYear(month, +match[1])
      }
    }
  }

  match = dateStr.match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?$/)
  if (match) {
    const month = +match[2]
    if (month >= 1 && month <= 12) {
      const year = match[3]
        ? +match[3] < 100 ? +match[3] + 2000 : +match[3]
        : guessYear(month, +match[1])
      return { day: +match[1], month, year }
    }
  }
  return null
}

const RANGE_DASH = /\s+[-–—]\s+|\s*[–—]\s*/

/**
 * Проміжок дат, як у виставок: «20 листопада 2026 — 22 січня 2027 року»,
 * «20 — 22 листопада», «20.11–22.01». null — це не проміжок (одна дата чи
 * «19 грудня, 12:00 - 14:00», де після тире лише час).
 */
export function parseDateRange (dateStr, now = new Date()) {
  if (!dateStr || typeof dateStr !== 'string') return null
  const sides = dateStr.split(RANGE_DASH)
  if (sides.length !== 2) return null
  const [left, right] = sides.map((side) => side.trim())

  const end = parseDateParts(right)
  if (!end) return null
  const explicitYear = (side) => /\d{4}/.test(side) || /\d{1,2}[./-]\d{1,2}[./-]\d{2}(?!\d)/.test(side)

  // «20 — 22 листопада»: у лівій частині лише день
  let start = /^\d{1,2}$/.test(left)
    ? { day: +left, month: end.month, year: end.year }
    : parseDateParts(left)
  if (!start) return null

  if (!explicitYear(left)) {
    // Рік кінця відомий — початок того ж року, або попереднього, якщо
    // місяць початку пізніший («20 грудня — 10 січня 2027»)
    if (explicitYear(right)) {
      start = { ...start, year: start.month > end.month ? end.year - 1 : end.year }
    } else {
      start = { ...start, year: guessYear(start.month, start.day, now) }
    }
  }
  if (!explicitYear(right)) {
    const sameYear = { ...end, year: start.year }
    const before = new Date(sameYear.year, sameYear.month - 1, sameYear.day) <
      new Date(start.year, start.month - 1, start.day)
    end.year = before ? start.year + 1 : start.year
  }

  const startDate = new Date(start.year, start.month - 1, start.day)
  const endDate = new Date(end.year, end.month - 1, end.day, 23, 59, 59)
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) return null
  if (endDate <= startDate) return null
  return { start, end, startUnix: startDate.getTime() / 1000, endUnix: Math.floor(endDate.getTime() / 1000) }
}

export function parseTimeParts (timeStr) {
  if (!timeStr || typeof timeStr !== 'string') return { hours: 0, minutes: 0 }
  const match = timeStr.match(/(\d{1,2})[:.](\d{2})/)
  if (!match) return { hours: 0, minutes: 0 }
  return { hours: +match[1], minutes: +match[2] }
}

// Час із рядка дати («19 грудня, 11:00» → "11:00"). Саму дату прибираємо:
// інакше «12.12.2026» читається як 12:12.
export function clockTime (dateStr) {
  const text = String(dateStr || '').replace(/\d{1,4}[-./]\d{1,2}[-./]\d{2,4}/, ' ')
  const match = text.match(/(\d{1,2})[:.](\d{2})/)
  return match ? `${match[1].padStart(2, '0')}:${match[2]}` : null
}

export function toUnix (dateStr, timeStr) {
  const parts = parseDateParts(dateStr)
  if (!parts) return null

  const { hours, minutes } = parseTimeParts(
    timeStr && timeStr.trim() ? timeStr : clockTime(dateStr)
  )

  const jsDate = new Date(
    parts.year,
    parts.month - 1,
    parts.day,
    hours,
    minutes
  )

  const ms = jsDate.getTime()
  if (Number.isNaN(ms)) return null
  return Math.floor(ms / 1000)
}

// Уніфікована дата для зберігання/відображення: "14 січня 2026".
export function formatEventDate (unixTime) {
  if (unixTime == null) return ''
  const date = new Date(Number(unixTime) * 1000)
  if (Number.isNaN(date.getTime())) return ''
  const text = new Intl.DateTimeFormat('uk-UA', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: config.timeZone
  }).format(date)
  return String(text).replace(/\s*р\.?\s*$/u, '').trim()
}

export const MAX_DESCRIPTION = 500
const MAX_PRICE = 80

// Ціна з загального селектора [class*="price"] буває підписом («Ціна»,
// «Купити квиток») або цілим блоком тексту: такі значення не зберігаємо.
// JSON-LD часто дає голе число ("450", "450.00") — доповнюємо до "450 грн".
export function normalizePrice (raw) {
  if (typeof raw !== 'string') return null
  const price = raw.replace(/\s+/g, ' ').trim()
  if (!price || price.length > MAX_PRICE || !/\d/.test(price)) return null

  const amount = '\\d+(?:[.,]\\d+)?'
  const bare = new RegExp(`^${amount}(?:\\s*[-–—]\\s*${amount})?$`)
  if (!bare.test(price)) return price

  return `${price.replace(/[.,]0+\b/g, '').replace(/\s*[-–—]\s*/, '–')} грн`
}

export function validateEvent (raw = {}) {
  const title = typeof raw?.title === 'string' ? raw.title.trim() : ''
  const date = typeof raw?.date === 'string' ? raw.date.trim() : ''
  const time = typeof raw?.time === 'string' ? raw.time.trim() : ''
  const location = typeof raw?.location === 'string' ? raw.location.trim() : ''
  const description = typeof raw?.description === 'string' ? raw.description.trim() : ''
  const image = typeof raw?.image === 'string' ? raw.image.trim() : ''
  const url = typeof raw?.url === 'string' ? raw.url.trim() : ''

  const valid =
    title.length > 0 &&
    title.length <= 300 &&
    url.length > 0 &&
    Boolean(parseDateParts(date)) &&
    // «12:00, 14:00» — кілька показів одного дня
    (time === '' || /^([01]\d|2[0-3])[:.][0-5]\d(, ([01]\d|2[0-3])[:.][0-5]\d)*$/.test(time)) &&
    description.length <= MAX_DESCRIPTION

  const normalized = { title, date, time, location, description, image, url }
  return { valid, normalized }
}

const coordinatesCache = new Map()

let lastGeocodeAt = 0

// «Львів» як окреме слово: \b у JS не працює з кирилицею, тому lookahead —
// інакше з «Львівська опера» лишається «ська опера».
const CITY = '(?:Льв[іiї]в|Львов|Lviv)(?=[\\s.,:]|$)'
const CITY_PREFIX = new RegExp(`^(?:м\\.?\\s*)?${CITY}[.,:]?\\s*`, 'i')
const SETTLEMENT_PREFIX = /^(?:м|смт|с)\.\s*/i
const NOISE_PART = /район|область|поверх|онлайн/i
const STREET_TYPES = [
  [/^(?:вулиця|вул)\.?\s+/i, 'вулиця '],
  [/^(?:проспект|просп|пр-т|пр)\.?\s+/i, 'проспект '],
  [/^(?:площа|пл)\.?\s+/i, 'площа '],
  [/^(?:бульвар|бул)\.?\s+/i, 'бульвар '],
  [/^(?:провулок|пров)\.?\s+/i, 'провулок '],
  [/^майдан\s+/i, 'майдан ']
]
const HOUSE_NUMBER = /^\d+[а-яa-z]?(?:\s*[-–/]\s*\d+[а-яa-z]?)?$/i

function expandStreetType (part) {
  for (const [pattern, full] of STREET_TYPES) {
    if (pattern.test(part)) {
      // «вул. проспект Свободи» — тип вулиці вказано двічі.
      return part.replace(pattern, full).replace(/^вулиця\s+(?=проспект|площа|бульвар|майдан)/i, '')
    }
  }
  return null
}

// Адреса для геокодера: вулиця з номером (і населений пункт, якщо це не Львів).
// Назви закладів, «Львів»/«Львов», райони, області й повтори прибираємо:
// з ними Nominatim нічого не знаходить.
export function normalizeAddress (address) {
  // «м.Винники», «с. Підгірці»: населений пункт може стояти й перед вулицею.
  const settlements = []
  const parts = address
    .split(/[|;]/)[0]
    .replace(/\([^)]*\)/g, '')
    .replace(/показати на мапі/gi, '')
    .split(',')
    .map((part) => {
      const text = part.trim().replace(CITY_PREFIX, '')
      if (!SETTLEMENT_PREFIX.test(text)) return text
      const name = text.replace(SETTLEMENT_PREFIX, '').trim()
      if (name && !/\d/.test(name) && !expandStreetType(name)) settlements.push(name)
      return name
    })
    // «С. Бандери», «Т. Г. Шевченка»: ініціали заважають пошуку.
    .map((part) => part.replace(/(^|\s)[А-ЯІЇЄҐA-Z]\.\s*(?=[А-ЯІЇЄҐA-Z])/gu, '$1').trim())
    .filter((part) => part && !NOISE_PART.test(part))

  // Сайти часто повторюють адресу двічі.
  const unique = parts.filter(
    (part, i) => parts.findIndex((p) => p.toLowerCase() === part.toLowerCase()) === i
  )

  if (!unique.length) return ''

  // Без міста Nominatim знаходить однойменну вулицю в сусідньому селі.
  const withCity = (place) => [...new Set(place)].concat(settlements.length ? [] : ['Львів']).join(', ')

  const streetAt = unique.findIndex((part) => expandStreetType(part))
  if (streetAt === -1) {
    // «Театральна, 6»: вулиця без «вул.» стоїть перед окремим номером будинку
    const numberAt = unique.findIndex((part) => /\d/.test(part))
    if (numberAt > 0 && HOUSE_NUMBER.test(unique[numberAt]) && !/\d/.test(unique[numberAt - 1])) {
      return withCity([`${unique[numberAt - 1]}, ${unique[numberAt]}`])
    }
    const withNumber = unique.filter((part) => /\d/.test(part))
    return withCity(withNumber.length ? withNumber : unique)
  }

  let street = expandStreetType(unique[streetAt])
  const rest = unique.slice(streetAt + 1)
  if (!/\d/.test(street) && HOUSE_NUMBER.test(rest[0] || '')) {
    street += `, ${rest.shift()}`
  }
  // Після вулиці лишаємо лише населений пункт («Винники»), без квартир і корпусів.
  for (const part of rest) {
    if (!/\d/.test(part) && !expandStreetType(part)) settlements.push(part)
  }
  return withCity([street, ...settlements])
}

async function geocodeNominatim (query) {
  const wait = lastGeocodeAt + nominatim.delayMs - Date.now()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  lastGeocodeAt = Date.now()

  const response = await fetch(
    'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=ua' +
      `&viewbox=${nominatim.bbox}&bounded=1&q=${encodeURIComponent(query)}`,
    {
      headers: { 'User-Agent': nominatim.userAgent },
      signal: AbortSignal.timeout(nominatim.timeoutMs)
    }
  )
  if (!response.ok) throw new Error(`Nominatim responded ${response.status}`)
  const [hit] = await response.json()
  const lat = Number(hit?.lat)
  const lon = Number(hit?.lon)
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null
}

async function geocodeGoogle (query) {
  const key = googleMaps.apiKey
  // The value in .env is a placeholder until a real key is added.
  if (!key || key.length < 20) return null

  const response = await fetch(
    'https://maps.googleapis.com/maps/api/geocode/json' +
      `?address=${encodeURIComponent(query)}&language=uk&region=${googleMaps.region}&key=${key}`,
    { signal: AbortSignal.timeout(googleMaps.timeoutMs) }
  )
  if (!response.ok) throw new Error(`Google responded ${response.status}`)
  const data = await response.json()
  const location = data?.results?.[0]?.geometry?.location
  return Number.isFinite(location?.lat) && Number.isFinite(location?.lng)
    ? { lat: location.lat, lon: location.lng }
    : null
}

export async function getCoordinates (address) {
  if (!address) return null
  const key = address.trim().toLowerCase()
  if (coordinatesCache.has(key)) return coordinatesCache.get(key)

  // Query the first address only; multi-address strings ("A | B; C") never
  // match. Nominatim is bounded to Lviv, otherwise a bare street name can
  // resolve to another city. Odd strings (malls, venues) fall through to
  // Google when a key is configured.
  // Нічого, крім міста («Львів, Львів», «Київ Онлайн»): точки на карті немає.
  const primary = normalizeAddress(address)
  if (!primary) return null
  const attempts = [
    [geocodeNominatim, primary],
    [geocodeGoogle, primary]
  ]

  for (const [geocode, query] of attempts) {
    try {
      const coords = await geocode(query)
      if (coords) {
        coordinatesCache.set(key, coords)
        return coords
      }
    } catch (error) {
      log.error({ err: error, address }, 'Geocoding error')
    }
  }
  return null
}

/**
 * Сортування списку з query refine simple-rest: _sort=title,id&_order=asc,desc.
 * fields — дозволені поля: назва колонки Prisma або функція (order) => orderBy
 * для полів, що сортуються інакше (зв'язки, null у кінці). Без _sort — fallback.
 * Повертає { orderBy } або { error } для 400.
 */
export function parseSort ({ _sort, _order }, fields, fallback) {
  if (!_sort) return { orderBy: fallback }
  const names = String(_sort).split(',')
  const orders = String(_order || '').split(',')
  const orderBy = []
  for (const [i, name] of names.entries()) {
    const field = Object.hasOwn(fields, name) ? fields[name] : null
    const order = (orders[i] || 'asc').toLowerCase()
    if (!field) return { error: `Не можна сортувати за ${name}` }
    if (order !== 'asc' && order !== 'desc') return { error: '_order має бути asc або desc' }
    orderBy.push(typeof field === 'function' ? field(order) : { [field]: order })
  }
  // Сталий порядок рядків з однаковим значенням: інакше сторінки перемішуються
  if (!names.includes('id')) orderBy.push({ id: 'asc' })
  return { orderBy }
}
