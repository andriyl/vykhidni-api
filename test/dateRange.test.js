import { test } from 'node:test'
import assert from 'node:assert/strict'

// src/config.js падає без обовʼязкових змінних; для чистих функцій база не потрібна.
process.env.DATABASE_URL ??= 'postgresql://test@localhost:5432/test'
process.env.GEMINI_API_KEY ??= 'test'
process.env.LOG_LEVEL ??= 'silent'
const { parseDateRange } = await import('../src/utils.js')
const { nearestShow, showDate, toShow } = await import('../src/scanner/shows.js')

const now = new Date(2026, 11, 27)
const days = (range) => range && [range.start, range.end].map(({ day, month, year }) => `${day}.${month}.${year}`)
const unix = (...args) => new Date(...args).getTime() / 1000

test('проміжок з роками з обох боків (jamfactory)', () => {
  assert.deepEqual(days(parseDateRange('20 листопада 2026 — 22 січня 2027 року', now)), ['20.11.2026', '22.1.2027'])
  assert.deepEqual(days(parseDateRange('5 грудня 2026 - 22 січня 2027 року', now)), ['5.12.2026', '22.1.2027'])
})

test('кінець проміжку — кінець останнього дня', () => {
  const range = parseDateRange('20 листопада 2026 — 22 січня 2027 року', now)
  assert.equal(range.startUnix, unix(2026, 10, 20))
  assert.equal(range.endUnix, unix(2027, 0, 22, 23, 59, 59))
})

test('рік лише в кінці або ніде', () => {
  assert.deepEqual(days(parseDateRange('20 грудня — 10 січня 2027', now)), ['20.12.2026', '10.1.2027'])
  assert.deepEqual(days(parseDateRange('20 — 30 січня', now)), ['20.1.2027', '30.1.2027'])
  assert.deepEqual(days(parseDateRange('20 грудня – 10 січня', now)), ['20.12.2026', '10.1.2027'])
  assert.deepEqual(days(parseDateRange('20.12–10.01', now)), ['20.12.2026', '10.1.2027'])
})

test('одна дата чи час після тире — не проміжок', () => {
  assert.equal(parseDateRange('26.12.2026 / Субота / 18:00', now), null)
  assert.equal(parseDateRange('31 січня, неділя', now), null)
  assert.equal(parseDateRange('19 грудня, 12:00 - 14:00', now), null)
  assert.equal(parseDateRange('2026-12-20', now), null)
  assert.equal(parseDateRange('22 січня — 20 січня 2027', now), null)
})

test('показ-проміжок: початок, кінець, без часу', () => {
  const show = toShow({ date: '20 листопада 2026 — 22 січня 2027 року', time: '' })
  assert.equal(show.unixTime, unix(2026, 10, 20))
  assert.equal(show.endUnixTime, unix(2027, 0, 22, 23, 59, 59))
  assert.equal(show.time, null)
  assert.equal(showDate(show), '20 листопада 2026 — 22 січня 2027')
})

test('проміжок, що вже йде, — найближчий показ', () => {
  const at = unix(2026, 11, 27)
  const exhibition = { unixTime: unix(2026, 10, 20), endUnixTime: unix(2027, 0, 22, 23, 59, 59) }
  const later = { unixTime: unix(2027, 0, 10, 18) }
  assert.equal(nearestShow([later, exhibition], at), exhibition)
  assert.equal(nearestShow([exhibition], unix(2027, 0, 23)), exhibition)
})
