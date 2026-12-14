import { test } from 'node:test'
import assert from 'node:assert/strict'

// src/config.js падає без обовʼязкових змінних; для чистих функцій база не потрібна.
process.env.DATABASE_URL ??= 'postgresql://test@localhost:5432/test'
process.env.GEMINI_API_KEY ??= 'test'
process.env.LOG_LEVEL ??= 'silent'
const { extractJson, normalizeEnrichment, parseEnrichmentResponse } = await import('../src/discovery/llm.js')
const { CATEGORIES, CATEGORY_SLUGS } = await import('../src/categories.js')

test('20 категорій з унікальними слагами', () => {
  assert.equal(CATEGORIES.length, 20)
  assert.equal(CATEGORY_SLUGS.size, 20)
  for (const slug of ['teatry', 'tsyrk', 'na-vodi']) assert.ok(CATEGORY_SLUGS.has(slug))
})

test('правильна відповідь проходить як є', () => {
  assert.deepEqual(
    normalizeEnrichment({
      i: 0,
      isForKids: true,
      category: 'teatry',
      ageFrom: 3,
      tags: ['лялькова вистава', 'казка'],
      summary: 'Лялькова казка про Котигорошка.',
      venue: 'Львівський академічний театр ляльок'
    }),
    {
      isForKids: true,
      category: 'teatry',
      ageFrom: 3,
      tags: ['лялькова вистава', 'казка'],
      summary: 'Лялькова казка про Котигорошка.',
      venue: 'Львівський академічний театр ляльок'
    }
  )
})

test('невідома категорія й неправильні типи стають null або []', () => {
  assert.deepEqual(
    normalizeEnrichment({ isForKids: 'yes', category: 'koncerty', ageFrom: '3+', tags: 'казка', summary: 42, venue: ['театр'] }),
    { isForKids: null, category: null, ageFrom: null, tags: [], summary: null, venue: null }
  )
  assert.equal(normalizeEnrichment({ category: 7 }).category, null)
  assert.equal(normalizeEnrichment({ category: ['teatry'] }).category, null)
})

test('порожні й відсутні поля', () => {
  assert.deepEqual(
    normalizeEnrichment({ isForKids: false }),
    { isForKids: false, category: null, ageFrom: null, tags: [], summary: null, venue: null }
  )
  assert.equal(normalizeEnrichment(null), null)
  assert.equal(normalizeEnrichment('true'), null)
  assert.equal(normalizeEnrichment([true]), null)
})

test('категорія без зайвих пробілів і регістру', () => {
  assert.equal(normalizeEnrichment({ category: ' Tsyrk ' }).category, 'tsyrk')
})

test('вік: ціле 0–18, число рядком приймаємо', () => {
  const age = (ageFrom) => normalizeEnrichment({ ageFrom }).ageFrom
  assert.equal(age(0), 0)
  assert.equal(age(18), 18)
  assert.equal(age('6'), 6)
  assert.equal(age(3.5), null)
  assert.equal(age(-1), null)
  assert.equal(age(19), null)
  assert.equal(age(null), null)
  assert.equal(age(true), null)
})

test('теги: лише рядки, нижній регістр, без повторів, до 5', () => {
  assert.deepEqual(
    normalizeEnrichment({ tags: ['Казка', ' казка ', '', 7, null, 'а', 'б', 'в', 'г', 'ґ'] }).tags,
    ['казка', 'а', 'б', 'в', 'г']
  )
  assert.deepEqual(normalizeEnrichment({ tags: ['x'.repeat(31)] }).tags, [])
})

test('summary: пробіли стискаються, порожній і задовгий відкидаються', () => {
  const summary = (value) => normalizeEnrichment({ summary: value }).summary
  assert.equal(summary('  Казка про\n  Котигорошка. '), 'Казка про Котигорошка.')
  assert.equal(summary('   '), null)
  assert.equal(summary(null), null)
  assert.equal(summary(['текст']), null)
  assert.equal(summary('я'.repeat(200)), 'я'.repeat(200))
  assert.equal(summary('я'.repeat(201)), null)
})

test('venue: пробіли стискаються, порожній і задовгий відкидаються', () => {
  const venue = (value) => normalizeEnrichment({ venue: value }).venue
  assert.equal(venue(' Арена  «Малевич» '), 'Арена «Малевич»')
  assert.equal(venue(''), null)
  assert.equal(venue(7), null)
  assert.equal(venue('я'.repeat(120)), 'я'.repeat(120))
  assert.equal(venue('я'.repeat(121)), null)
})

test('відповідь розкладається по i, а не за порядком', () => {
  const out = parseEnrichmentResponse({
    results: [
      { i: 1, isForKids: false },
      { i: 0, isForKids: true, category: 'tsyrk' }
    ]
  }, 2)
  assert.equal(out[0].category, 'tsyrk')
  assert.equal(out[1].isForKids, false)
})

test('без i — за позицією; зайві, повтори й чужі i ігноруються', () => {
  const out = parseEnrichmentResponse({
    results: [
      { isForKids: true },
      { i: 0, isForKids: false },
      { i: 5, isForKids: false },
      'сміття'
    ]
  }, 3)
  assert.equal(out.length, 3)
  assert.equal(out[0].isForKids, true)
  assert.equal(out[1], null)
  assert.equal(out[2], null)
})

test('зламана відповідь дає масив null потрібної довжини', () => {
  assert.deepEqual(parseEnrichmentResponse(null, 2), [null, null])
  assert.deepEqual(parseEnrichmentResponse({ results: 'true' }, 1), [null])
  assert.deepEqual(parseEnrichmentResponse([true, false], 2), [null, null])
})

// Реальна відповідь gemini-3.5-flash-lite (грудень 2026): масив замість {"results":[...]}
const ARRAY_REPLY = `[
  {"i": 0, "isForKids": true, "category": "teatry", "ageFrom": null, "tags": ["лялькова вистава", "казка", "вистава"]},
  {"i": 1, "isForKids": true, "category": "teatry", "ageFrom": 6, "tags": ["мюзикл", "казка", "вистава"]}
]`

test('відповідь-масив без обгортки results розбирається', () => {
  const out = parseEnrichmentResponse(extractJson(ARRAY_REPLY), 2)
  assert.deepEqual(out[0], {
    isForKids: true,
    category: 'teatry',
    ageFrom: null,
    tags: ['лялькова вистава', 'казка', 'вистава'],
    summary: null,
    venue: null
  })
  assert.equal(out[1].ageFrom, 6)
})

test('extractJson: обʼєкт, масив, обгортка ```json і сміття', () => {
  assert.deepEqual(extractJson('{"results":[]}'), { results: [] })
  assert.deepEqual(extractJson('```json\n[{"i":0}]\n```'), [{ i: 0 }])
  assert.deepEqual(extractJson('Ось відповідь: {"ok":true}'), { ok: true })
  // обрізаний масив не розбирається як масив, тож подіям нічого не дістається
  assert.deepEqual(parseEnrichmentResponse(extractJson('[{"i":0,"isForKids":true},'), 1), [null])
  assert.equal(extractJson('не JSON'), null)
})
