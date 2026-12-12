import { test } from 'node:test'
import assert from 'node:assert/strict'

// src/config.js падає без обовʼязкових змінних; для чистих функцій база не потрібна.
process.env.DATABASE_URL ??= 'postgresql://test@localhost:5432/test'
process.env.GEMINI_API_KEY ??= 'test'
process.env.LOG_LEVEL ??= 'silent'
const { normalizeEnrichment, parseEnrichmentResponse } = await import('../src/discovery/llm.js')
const { CATEGORIES, CATEGORY_SLUGS } = await import('../src/categories.js')

test('20 категорій з унікальними слагами', () => {
  assert.equal(CATEGORIES.length, 20)
  assert.equal(CATEGORY_SLUGS.size, 20)
  for (const slug of ['teatry', 'tsyrk', 'na-vodi']) assert.ok(CATEGORY_SLUGS.has(slug))
})

test('правильна відповідь проходить як є', () => {
  assert.deepEqual(
    normalizeEnrichment({ i: 0, isForKids: true, category: 'teatry' }),
    { isForKids: true, category: 'teatry' }
  )
})

test('невідома категорія й неправильні типи стають null', () => {
  assert.deepEqual(
    normalizeEnrichment({ isForKids: 'yes', category: 'koncerty' }),
    { isForKids: null, category: null }
  )
  assert.equal(normalizeEnrichment({ category: 7 }).category, null)
  assert.equal(normalizeEnrichment({ category: ['teatry'] }).category, null)
})

test('порожні й відсутні поля', () => {
  assert.deepEqual(normalizeEnrichment({ isForKids: false }), { isForKids: false, category: null })
  assert.equal(normalizeEnrichment(null), null)
  assert.equal(normalizeEnrichment('true'), null)
  assert.equal(normalizeEnrichment([true]), null)
})

test('категорія без зайвих пробілів і регістру', () => {
  assert.equal(normalizeEnrichment({ category: ' Tsyrk ' }).category, 'tsyrk')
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
