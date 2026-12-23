import { test } from 'node:test'
import assert from 'node:assert/strict'

// src/config.js падає без обовʼязкових змінних; для чистих функцій база не потрібна.
process.env.DATABASE_URL ??= 'postgresql://test@localhost:5432/test'
process.env.GEMINI_API_KEY ??= 'test'
process.env.LOG_LEVEL ??= 'silent'
const { toEventJson } = await import('../src/locations.js')
const { normalizeAddress } = await import('../src/utils.js')

const event = {
  id: 1,
  title: 'Веселі Ангелята',
  rawLocation: 'Львівський академічний театр ляльок, пл. Данила Галицького, 1',
  coordinates: '1,1',
  venue: 'стара назва з колонки події',
  locationId: 14,
  locationSource: 'EVENT',
  siteConfig: { name: 'Театр ляльок' }
}

test('адреса, координати й назва закладу — з локації', () => {
  const json = toEventJson({
    ...event,
    location: { address: 'площа Данила Галицького, 1, Львів', lat: 49.8397, lon: 24.0335, name: 'Львівський академічний театр ляльок' }
  })
  assert.equal(json.location, 'площа Данила Галицького, 1, Львів')
  assert.equal(json.coordinates, '49.8397,24.0335')
  assert.equal(json.venue, 'Львівський академічний театр ляльок')
  assert.equal(json.locationId, 14)
  assert.equal(json.siteConfigName, 'Театр ляльок')
  assert.equal(json.siteConfig, undefined)
})

test('без локації — порожні location, coordinates і venue, навіть якщо старі колонки заповнені', () => {
  const json = toEventJson({ ...event, locationId: null, location: null })
  assert.equal(json.location, null)
  assert.equal(json.coordinates, null)
  assert.equal(json.venue, null)
  assert.equal(json.rawLocation, event.rawLocation)
})

test('локація без назви закладу', () => {
  const json = toEventJson({ ...event, location: { address: 'проспект Свободи, 28, Львів', lat: 49.8, lon: 24.0, name: null } })
  assert.equal(json.venue, null)
})

// Адмінка надсилає назад адресу локації: повторна нормалізація не має її міняти,
// інакше збереження форми щоразу міняло б локацію.
test('нормалізована адреса після повторної нормалізації не змінюється', () => {
  for (const address of [
    'площа Данила Галицького, 1, Львів',
    'проспект Свободи, 28, Львів',
    'вулиця Федьковича, 54, Львів',
    'вулиця Хмельницького, 9в, Винники'
  ]) {
    assert.equal(normalizeAddress(address), address)
  }
})

const { siteLocationProblem } = await import('../src/locations.js')

test('сайт без режиму локації не можна активувати', () => {
  assert.ok(siteLocationProblem({ locationMode: null, defaultLocationId: null }))
})

test('«один заклад» без локації сайту не можна активувати', () => {
  assert.ok(siteLocationProblem({ locationMode: 'SINGLE', defaultLocationId: null }))
  assert.equal(siteLocationProblem({ locationMode: 'SINGLE', defaultLocationId: 14 }), null)
})

test('«адреса в кожній події» не потребує локації сайту', () => {
  assert.equal(siteLocationProblem({ locationMode: 'PER_EVENT', defaultLocationId: null }), null)
})

const { newEventLocation, rescanLocation } = await import('../src/locations.js')

const theatre = { locationMode: 'SINGLE', defaultLocationId: 14 }
const network = { locationMode: 'PER_EVENT', defaultLocationId: null }

test('нова подія: адреса з події важливіша за локацію сайту', () => {
  assert.deepEqual(newEventLocation(7, theatre), { locationId: 7, locationSource: 'EVENT' })
  assert.deepEqual(newEventLocation(7, network), { locationId: 7, locationSource: 'EVENT' })
})

test('нова подія без адреси: локація сайту лише для «один заклад»', () => {
  assert.deepEqual(newEventLocation(null, theatre), { locationId: 14, locationSource: 'SITE' })
  assert.deepEqual(newEventLocation(null, network), { locationId: null, locationSource: null })
})

test('повторний скан: локацію від адміна й з адреси події не чіпаємо', () => {
  assert.equal(rescanLocation({ locationId: 3, locationSource: 'ADMIN' }, theatre, 7), null)
  assert.equal(rescanLocation({ locationId: 3, locationSource: 'EVENT' }, theatre, 7), null)
})

test('повторний скан: локація сайту переходить на нову, якщо адмін її змінив', () => {
  assert.deepEqual(rescanLocation({ locationId: 3, locationSource: 'SITE' }, theatre, null), { locationId: 14, locationSource: 'SITE' })
  assert.equal(rescanLocation({ locationId: 14, locationSource: 'SITE' }, theatre, null), null)
  // Сайт уже не «один заклад»: лишаємо як є
  assert.equal(rescanLocation({ locationId: 3, locationSource: 'SITE' }, network, null), null)
})

test('повторний скан: подію без локації пробуємо заповнити знову', () => {
  const empty = { locationId: null, locationSource: null }
  assert.deepEqual(rescanLocation(empty, theatre, null), { locationId: 14, locationSource: 'SITE' })
  assert.deepEqual(rescanLocation(empty, network, 7), { locationId: 7, locationSource: 'EVENT' })
  assert.equal(rescanLocation(empty, network, null), null)
})
