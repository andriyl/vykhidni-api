import { test } from 'node:test'
import assert from 'node:assert/strict'

// src/config.js падає без обовʼязкових змінних; для чистих функцій база не потрібна.
process.env.DATABASE_URL ??= 'postgresql://test@localhost:5432/test'
process.env.GEMINI_API_KEY ??= 'test'
process.env.LOG_LEVEL ??= 'silent'
const { guessYear } = await import('../src/utils.js')

const dec26 = new Date(2026, 11, 26)

test('січень наприкінці грудня — наступного року', () => {
  assert.equal(guessYear(1, 31, dec26), 2027)
  assert.equal(guessYear(11, 1, dec26), 2027)
})

test('дати цього місяця й щойно минулі — цього року', () => {
  assert.equal(guessYear(12, 30, dec26), 2026)
  assert.equal(guessYear(12, 1, dec26), 2026)
  assert.equal(guessYear(11, 26, dec26), 2026)
})

test('пізніші дати цього року — цього року', () => {
  assert.equal(guessYear(6, 1, new Date(2026, 2, 10)), 2026)
})

test('кінець грудня на початку січня — минулого року', () => {
  const jan5 = new Date(2027, 0, 5)
  assert.equal(guessYear(12, 28, jan5), 2026)
  assert.equal(guessYear(1, 20, jan5), 2027)
  assert.equal(guessYear(12, 10, jan5), 2026)
})
