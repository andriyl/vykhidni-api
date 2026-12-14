import { callLLM } from '../providers.js'
import { config } from '../config.js'
import { logger } from '../logger.js'
import { CATEGORIES, CATEGORY_SLUGS } from '../categories.js'

const log = logger.child({ module: 'llm' })
const MAX_HTML = 1800
const ALLOWED_ATTRIBUTES = new Set([
  'class',
  'id',
  'href',
  'src',
  'datetime',
  'content',
  'itemprop',
  'itemtype',
  'alt',
  'title',
  'data-src',
  'data-bg',
  'rel',
  'type',
  'value',
  'property',
  'name',
  'aria-label',
  'role'
])

/**
 * Trim HTML before sending it to the model: drop scripts, styles, svg,
 * iframe, inline handlers and noisy attributes, collapse whitespace.
 */
export function pruneHtml (html, max = MAX_HTML) {
  if (!html) return ''
  let value = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/\s+on\w+="[^"]*"/gi, '')
    .replace(
      /\s([a-zA-Z_:][-a-zA-Z0-9_:.]*)="[^"]*"/g,
      (match, name) =>
        ALLOWED_ATTRIBUTES.has(name.toLowerCase()) ? match : ''
    )
    .replace(
      /\s([a-zA-Z_:][-a-zA-Z0-9_:.]*)='[^']*'/g,
      (match, name) =>
        ALLOWED_ATTRIBUTES.has(name.toLowerCase()) ? match : ''
    )
    .replace(/\s+/g, ' ')
    .trim()
  if (value.length > max) value = value.slice(0, max)
  return value
}

export function extractJson (text) {
  if (!text) return null
  const cleaned = String(text).replace(/```json|```/gi, '').trim()
  // Gemini у JSON-режимі інколи віддає масив замість обʼєкта з формату
  if (cleaned.startsWith('[')) {
    try {
      return JSON.parse(cleaned)
    } catch {}
  }
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  try {
    return JSON.parse(cleaned.slice(start, end + 1))
  } catch {
    return null
  }
}

const words = (value) =>
  typeof value === 'string' && value.trim() ? value.trim() : null

function normalizeFields (value) {
  if (!value || typeof value !== 'object') return null
  const out = {}
  for (const [field, chain] of Object.entries(value)) {
    const items = (Array.isArray(chain) ? chain : [chain])
      .map(words)
      .filter(Boolean)
    if (items.length) out[field] = items
  }
  return Object.keys(out).length ? out : null
}

function normalizePagination (value) {
  if (!value || typeof value !== 'object') return null
  if (!['url', 'loadMore', 'none'].includes(value.mode)) return null

  const out = { mode: value.mode }
  for (const key of ['selector', 'param', 'text']) {
    const clean = words(value[key])
    if (clean) out[key] = clean
  }
  return out
}

function normalizeRecipe (parsed) {
  if (!parsed || typeof parsed !== 'object') return null

  const fields = normalizeFields(parsed.fields)
  const item = words(parsed.item)
  const link = normalizeFields({ link: parsed.link })?.link || null
  const pagination = normalizePagination(parsed.pagination)

  if (!item && !fields && !link && !pagination) return null
  return { item, link, fields, pagination }
}

async function callModel (prompt) {
  const { maxAttempts, retryDelayMs, rateLimitDelayMs } = config.gemini
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const result = await callLLM(prompt)
    if (result.text) {
      const data = extractJson(result.text)
      if (!data) log.debug({ text: result.text.slice(0, 1000) }, 'LLM повернув не JSON')
      return { data, usage: result.usage }
    }
    const message = result.error || ''
    const retryable = /503|429|Service Unavailable|high demand|quota|exhausted/i.test(message)
    log.warn(`LLM attempt ${attempt}/${maxAttempts} failed: ${message}`)
    if (!retryable || attempt === maxAttempts) {
      return { data: null, usage: null }
    }
    const delay = /429/i.test(message) ? rateLimitDelayMs : retryDelayMs * attempt
    await new Promise((resolve) => setTimeout(resolve, delay))
  }
  return { data: null, usage: null }
}

const SELECTOR_RULES = `Правила вибору селекторів:
- Використовуй лише селектори, що реально є у поданому HTML; не вигадуй класи чи теги.
- Для кожного поля — каскад від найконкретнішого до найзагальнішого, наприклад ["h1", "[itemprop='name']"]. Якщо підходящого селектора немає — null.
- Шукай за вмістом, а не лише за назвою класу: HH:mm — час, формат дати — дата, адреса — місце, довший текст — опис.
- Для location бери блок адреси/місця, не organizer і не навігацію.
- Для description — до 5 селекторів, для решти полів — 1–2. Уникай nth-child.
- Кожен селектор стосується саме цієї події/картки, а не сусідніх блоків.
- Відповідь — ТІЛЬКИ валідний JSON у вказаному форматі, без пояснень.`

/**
 * Ask the LLM provider for field selectors on a detail page. Returns { data, usage } where data.fields exists.
 */
export async function refineDetail ({
  detailHtml = '',
  currentFields = {},
  missingFields = [],
  rejectedFields = {}
} = {}) {
  const fields = missingFields.length
    ? missingFields
    : ['title', 'date', 'time', 'image', 'location', 'description']

  const prompt = `Ти — експерт з веб-скрапінгу. Нижче HTML сторінки однієї події (може бути скорочений).
Підбери CSS-селектори для полів: ${fields.join(', ')}.
ОБОВ'ЯЗКОВО поверни селектор для КОЖНОГО з перелічених полів, навіть якщо значення вже є.

Для "description" — до 5 селекторів різних блоків, які разом дають повний опис: основний текст, деталі, ціну, вік, тривалість. Не включай навігацію, футер, меню, блоки інших подій і блоки лише з датою/адресою/кнопками.

${SELECTOR_RULES}

Поточні селектори (можуть бути частково правильні):
${JSON.stringify(currentFields)}

Селектори, які не знайшли жодного елемента (не повторюй їх):
${JSON.stringify(rejectedFields)}

HTML сторінки:
${detailHtml}

Формат:
{"fields":{"title":["..."],"date":["..."],"time":["..."],"image":["..."],"location":["..."],"description":["...","..."]}}`

  const result = await callModel(prompt)
  const fieldsResult = normalizeFields(result.data?.fields)
  return {
    data: fieldsResult ? { fields: fieldsResult } : null,
    usage: result.usage
  }
}

/**
 * Запропонувати селектори списку подій (item, link, fields, pagination) за HTML.
 */
export async function proposeListRecipe ({ html = '', structured = {}, rejected = [] } = {}) {
  const prompt = `Ти — експерт з веб-скрапінгу афіш подій. Нижче HTML сторінки зі списком подій. Структуровані дані: ${JSON.stringify(structured)}.

Підбери:
- "item" — CSS-селектор картки однієї події (повторюваний елемент).
- "link" — селектор посилання всередині картки.
- "fields" — CSS-селектори відносно кореня картки для полів: title, date, time, image, location, description, price.
- "pagination" — пагінація: {"mode":"url|loadMore|none", "selector":"...", "param":"page", "text":"..."}.

${SELECTOR_RULES}

Селектори, які не знайшли жодного елемента (не повторюй їх):
${JSON.stringify(rejected)}

HTML:
${html}

Формат:
{"item":"...","link":["..."],"fields":{"title":["..."],"date":["..."],"time":["..."],"image":["..."],"location":["..."],"description":["..."],"price":["..."]},"pagination":{"mode":"url|loadMore|none","selector":"...","param":"page","text":"..."}}`

  const result = await callModel(prompt)
  const data = normalizeRecipe(result.data)
  if (!data || !data.item) {
    log.debug({ raw: result.data }, 'Рецепт списку без item')
    return { data: null, usage: result.usage }
  }
  return { data, usage: result.usage }
}

const MAX_AGE = 18
const MAX_TAGS = 5
const MAX_TAG = 30
const MAX_SUMMARY = 200
const MAX_VENUE = 120

function normalizeText (value, max) {
  if (typeof value !== 'string') return null
  const clean = value.replace(/\s+/g, ' ').trim()
  // Задовгий текст не обрізаємо посеред речення, а відкидаємо
  return clean && clean.length <= max ? clean : null
}

function normalizeAge (value) {
  const n = typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : value
  return Number.isInteger(n) && n >= 0 && n <= MAX_AGE ? n : null
}

function normalizeTags (value) {
  if (!Array.isArray(value)) return []
  const tags = value
    .map((tag) => typeof tag === 'string' ? tag.replace(/\s+/g, ' ').trim().toLowerCase() : '')
    .filter((tag) => tag && tag.length <= MAX_TAG)
  return [...new Set(tags)].slice(0, MAX_TAGS)
}

/**
 * Привести відповідь моделі для однієї події до полів Event.
 * Неправильні типи й невідомі категорії стають null або [].
 */
export function normalizeEnrichment (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const slug = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : null
  return {
    isForKids: typeof raw.isForKids === 'boolean' ? raw.isForKids : null,
    category: CATEGORY_SLUGS.has(slug) ? slug : null,
    ageFrom: normalizeAge(raw.ageFrom),
    tags: normalizeTags(raw.tags),
    summary: normalizeText(raw.summary, MAX_SUMMARY),
    venue: normalizeText(raw.venue, MAX_VENUE)
  }
}

/**
 * Розкласти {"results":[{"i":0,...}]} або просто [{"i":0,...}] по подіях батчу.
 * Повертає масив довжини count; null на місці події, для якої відповіді немає.
 */
export function parseEnrichmentResponse (parsed, count) {
  const out = new Array(count).fill(null)
  const results = Array.isArray(parsed) ? parsed : parsed?.results
  if (!Array.isArray(results)) return out
  results.forEach((raw, position) => {
    const i = Number.isInteger(raw?.i) ? raw.i : position
    if (i < 0 || i >= count || out[i]) return
    out[i] = normalizeEnrichment(raw)
  })
  return out
}

/**
 * Збагатити батч подій одним запитом: для дітей чи ні, категорія, вік, теги, короткий опис і заклад.
 * Повертає масив тієї ж довжини (null для подій без відповіді) або null при помилці запиту.
 */
export async function enrichEvents (events = []) {
  if (!Array.isArray(events) || !events.length) return []
  const items = events.map((e, i) => ({
    i,
    title: String(e?.title || '').slice(0, 200),
    date: String(e?.date || '').slice(0, 40),
    location: String(e?.location || '').slice(0, 200),
    description: String(e?.description || '').slice(0, config.gemini.enrichDescriptionChars)
  }))
  const categories = CATEGORIES.map((c) => `${c.slug} — ${c.label}`).join('\n')
  const prompt = `Ти редактор афіші дитячих подій Львова. Для кожної події нижче визнач поля:
- "isForKids": true, якщо подія для дітей або сімей з дітьми; false — для дорослих, загальна чи 18+.
- "category": один слаг зі списку нижче, що найкраще підходить; якщо жоден не підходить — null.
- "ageFrom": мінімальний вік у роках (ціле число 0–18), лише якщо він вказаний в описі (наприклад «3+», «від 6 років»); інакше null.
- "tags": до 5 коротких тегів українською в нижньому регістрі (жанр, формат, тема), наприклад ["лялькова вистава", "казка"].
- "summary": 1–2 речення українською, до 160 символів, для картки події: про що подія і чим вона цікава дітям. Без дати, адреси, ціни й закладу, не повторюй назву, без емодзі й без тексту великими літерами. Якщо в описі нема про що писати — null.
- "venue": назва закладу без адреси й міста, слово в слово як на початку location (наприклад «Львівський академічний театр ляльок»). Якщо в location лише адреса, візьми назву з опису; якщо назви ніде немає — null.

Категорії (слаг — назва):
${categories}

Події:
${JSON.stringify(items)}

Поверни ТІЛЬКИ валідний JSON, по одному обʼєкту на кожну подію з тим самим "i":
{"results":[{"i":0,"isForKids":true,"category":"teatry","ageFrom":3,"tags":["лялькова вистава","казка"],"summary":"...","venue":"Львівський академічний театр ляльок"}]}`

  try {
    const result = await callModel(prompt)
    if (!result.data) return null
    return parseEnrichmentResponse(result.data, events.length)
  } catch (error) {
    log.warn({ err: error }, 'LLM enrich failed')
    return null
  }
}
