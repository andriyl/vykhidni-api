import { test } from 'node:test'
import assert from 'node:assert/strict'

// src/config.js падає без обовʼязкових змінних; для чистих функцій база не потрібна.
process.env.DATABASE_URL ??= 'postgresql://test@localhost:5432/test'
process.env.GEMINI_API_KEY ??= 'test'
process.env.LOG_LEVEL ??= 'silent'
const { groupByUrl, missingShows, nearestShow, toShow, toShows } = await import('../src/scanner/shows.js')
const { toUnix } = await import('../src/utils.js')

const URL = 'https://lvivpuppet.com/performance/veseli-anheliata/'
const card = (date, time, extra = {}) => ({ title: 'Веселі Ангелята', url: URL, date, time, price: '450 грн', ...extra })

test('картки з одним URL — одна подія з усіма показами', () => {
  const groups = groupByUrl([
    card('12.12.2026', '11:00'),
    card('12.12.2026', '12:00', { title: 'Час для снігу', url: 'https://lvivpuppet.com/performance/chas-dlia-snihu/' }),
    card('13.12.2026', '11:00')
  ])
  assert.deepEqual(groups.map((g) => g.cards.length), [2, 1])
})

test('спільне посилання під різними назвами — не покази однієї події', () => {
  const [group] = groupByUrl([card('12.12.2026', '11:00'), card('13.12.2026', '11:00', { title: 'Інша вистава' })])
  assert.equal(group.sharedLink, true)
  assert.equal(group.cards.length, 1)
})

test('покази впорядковано за часом і без повторів', () => {
  const shows = toShows([card('13.12.2026', '11:00'), card('12.12.2026', '11:00'), card('13.12.2026', '11:00'), card('', '')])
  assert.deepEqual(shows, [
    { unixTime: toUnix('12.12.2026', '11:00'), time: '11:00', price: '450 грн' },
    { unixTime: toUnix('13.12.2026', '11:00'), time: '11:00', price: '450 грн' }
  ])
})

test('дата без часу не читається як час', () => {
  const show = toShow(card('12.12.2026', ''))
  assert.equal(show.time, null)
  assert.equal(show.unixTime, toUnix('12.12.2026', '00:00'))
  assert.equal(toShow(card('19 грудня 2026, 9:30', '')).time, '09:30')
})

test('додаються лише нові покази', () => {
  const existing = toShows([card('12.12.2026', '18:00')])
  const add = (...cards) => missingShows(toShows(cards), existing).length
  assert.equal(add(card('12.12.2026', '18:00')), 0)
  assert.equal(add(card('12.12.2026', '')), 0, 'той самий день без часу')
  assert.equal(add(card('12.12.2026', '20:00')), 1)
  assert.equal(add(card('13.12.2026', '')), 1)
})

test('найближчий показ: майбутній, а якщо всі минули — останній', () => {
  const shows = [{ unixTime: 300 }, { unixTime: 100 }, { unixTime: 200 }]
  assert.equal(nearestShow(shows, 150).unixTime, 200)
  assert.equal(nearestShow(shows, 400).unixTime, 300)
  assert.equal(nearestShow([], 1), null)
})

test('кілька часів у картці — окремі покази того самого дня', () => {
  const shows = toShows([card('31.01.2027', '12:00, 14:00')])
  assert.deepEqual(shows.map((show) => show.time), ['12:00', '14:00'])
  assert.deepEqual(shows.map((show) => show.unixTime), [toUnix('31.01.2027', '12:00'), toUnix('31.01.2027', '14:00')])
})
