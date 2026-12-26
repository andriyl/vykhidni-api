import { test } from 'node:test'
import assert from 'node:assert/strict'

// src/config.js падає без обовʼязкових змінних; для чистих функцій база не потрібна.
process.env.DATABASE_URL ??= 'postgresql://test@localhost:5432/test'
process.env.GEMINI_API_KEY ??= 'test'
process.env.LOG_LEVEL ??= 'silent'
const { normalizeEvent } = await import('../src/scanner/extract.js')
const { validateEvent } = await import('../src/utils.js')

const time = (value) => normalizeEvent({ title: 'Вистава', date: '31 січня, неділя', time: value, url: '/v' }, 'https://puppet.lviv.ua/').time

test('час картки: один, кілька, ISO, сміття', () => {
  assert.equal(time('12:00'), '12:00')
  assert.equal(time('9.30'), '09:30')
  // puppet.lviv.ua: два покази в одній картці
  assert.equal(time('12:00 | 14:00 '), '12:00, 14:00')
  assert.equal(time('2027-01-31T11:00:00'), '11:00')
  assert.equal(time('з 12:00 до 14:00'), '')
})

test('картка з кількома часами проходить перевірку', () => {
  const event = normalizeEvent({ title: 'Вистава', date: '31 січня, неділя', time: '12:00 | 14:00', url: '/v' }, 'https://puppet.lviv.ua/')
  assert.ok(validateEvent(event).valid)
})
