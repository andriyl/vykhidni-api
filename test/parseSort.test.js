import { test } from 'node:test'
import assert from 'node:assert/strict'

// src/config.js падає без обовʼязкових змінних; для чистих функцій база не потрібна.
process.env.DATABASE_URL ??= 'postgresql://test@localhost:5432/test'
process.env.GEMINI_API_KEY ??= 'test'
process.env.LOG_LEVEL ??= 'silent'
const { parseSort } = await import('../src/utils.js')

const fields = {
  id: 'id',
  title: 'title',
  date: (order) => ({ unixTime: { sort: order, nulls: 'last' } })
}
const fallback = { createdAt: 'desc' }

test('без _sort — порядок за замовчуванням', () => {
  assert.deepEqual(parseSort({}, fields, fallback), { orderBy: fallback })
})

test('поле й напрям, плюс id для сталого порядку', () => {
  assert.deepEqual(parseSort({ _sort: 'title', _order: 'desc' }, fields, fallback), {
    orderBy: [{ title: 'desc' }, { id: 'asc' }]
  })
})

test('поле з власним сортуванням', () => {
  assert.deepEqual(parseSort({ _sort: 'date', _order: 'asc' }, fields, fallback), {
    orderBy: [{ unixTime: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }]
  })
})

test('кілька полів; id уже є — не дублюємо', () => {
  assert.deepEqual(parseSort({ _sort: 'title,id', _order: 'asc,desc' }, fields, fallback), {
    orderBy: [{ title: 'asc' }, { id: 'desc' }]
  })
})

test('невідоме поле чи напрям — помилка', () => {
  assert.ok(parseSort({ _sort: 'password', _order: 'asc' }, fields, fallback).error)
  assert.ok(parseSort({ _sort: 'toString', _order: 'asc' }, fields, fallback).error)
  assert.ok(parseSort({ _sort: 'title', _order: 'sideways' }, fields, fallback).error)
})
