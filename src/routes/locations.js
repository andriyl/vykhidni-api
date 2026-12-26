import { prisma } from '../db/prisma.js'
import { findOrCreateLocation } from '../locations.js'
import { getCoordinates, normalizeAddress, parseSort } from '../utils.js'

const select = {
  id: true,
  address: true,
  lat: true,
  lon: true,
  name: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { events: true } }
}

const sortFields = {
  id: 'id',
  address: 'address',
  name: (order) => ({ name: { sort: order, nulls: 'last' } }),
  eventsCount: (order) => ({ events: { _count: order } })
}

const toJson = ({ _count, ...location }) => ({ ...location, eventsCount: _count.events })

function parseId (value) {
  const id = Number.parseInt(value, 10)
  return Number.isInteger(id) && id > 0 ? id : null
}

// Координати, які адмін вказав вручну: обидві або жодної
function parseCoords (body) {
  if (body.lat === undefined && body.lon === undefined) return { coords: null }
  const lat = Number(body.lat)
  const lon = Number(body.lon)
  if (
    body.lat === null || body.lon === null ||
    !Number.isFinite(lat) || !Number.isFinite(lon) ||
    Math.abs(lat) > 90 || Math.abs(lon) > 180
  ) {
    return { error: 'lat і lon мають бути числами-координатами' }
  }
  return { coords: { lat, lon } }
}

function parseName (name) {
  if (name === undefined) return { name: undefined }
  if (name !== null && typeof name !== 'string') return { error: 'name має бути рядком' }
  return { name: name?.trim() || null }
}

// GET /locations?_start=0&_end=10&q=
export default async function locationRoutes (fastify) {
  fastify.get('/locations', async (request, reply) => {
    const { _start, _end, q } = request.query

    const where = {}
    const query = typeof q === 'string' ? q.trim() : ''
    if (query) {
      where.OR = [
        { name: { contains: query, mode: 'insensitive' } },
        { addresses: { some: { address: { contains: query, mode: 'insensitive' } } } }
      ]
    }

    const { orderBy, error: sortError } = parseSort(request.query, sortFields, { address: 'asc' })
    if (sortError) return reply.code(400).send({ error: sortError })

    let skip
    let take
    if (_start !== undefined && _end !== undefined) {
      skip = Number.parseInt(_start, 10)
      const end = Number.parseInt(_end, 10)
      if (!Number.isInteger(skip) || skip < 0 || !Number.isInteger(end) || end < skip) {
        return reply.code(400).send({ error: 'Invalid _start/_end' })
      }
      take = end - skip
    }

    const [data, total] = await Promise.all([
      prisma.location.findMany({ skip, take, where, orderBy, select }),
      prisma.location.count({ where })
    ])

    reply
      .header('X-Total-Count', total.toString())
      .header('Access-Control-Expose-Headers', 'X-Total-Count')

    return data.map(toJson)
  })

  // GET /locations/:id
  fastify.get('/locations/:id', async (request, reply) => {
    const id = parseId(request.params.id)
    if (!id) return reply.code(400).send({ error: 'Invalid location id' })

    const location = await prisma.location.findUnique({ where: { id }, select })
    if (!location) return reply.code(404).send({ error: 'Location not found' })
    return toJson(location)
  })

  // POST /locations { address, name?, lat?, lon? }
  // Без lat/lon адресу геокодуємо; якщо геокодер її не знає — адмін вказує точку вручну.
  fastify.post('/locations', async (request, reply) => {
    const body = request.body || {}
    if (typeof body.address !== 'string' || !normalizeAddress(body.address)) {
      return reply.code(400).send({ error: 'Вкажіть адресу' })
    }
    const { coords, error: coordsError } = parseCoords(body)
    if (coordsError) return reply.code(400).send({ error: coordsError })
    const { name, error: nameError } = parseName(body.name)
    if (nameError) return reply.code(400).send({ error: nameError })

    const address = normalizeAddress(body.address)
    const existing = await prisma.locationAddress.findUnique({ where: { address } })
    if (existing) {
      return reply.code(409).send({ error: 'Локація з такою адресою вже є', locationId: existing.locationId })
    }

    const id = await findOrCreateLocation(body.address, { coords })
    if (!id) {
      return reply.code(422).send({ error: 'Адресу не знайдено: вкажіть точку на карті' })
    }
    if (name) await prisma.location.update({ where: { id }, data: { name } })

    const location = await prisma.location.findUnique({ where: { id }, select })
    return reply.code(201).send(toJson(location))
  })

  // PATCH /locations/:id { address?, name?, lat?, lon? }
  // Нова адреса без lat/lon — геокодуємо. Старе написання лишається серед адрес
  // локації, тож скрейпер і далі знаходить її за ним.
  fastify.patch('/locations/:id', async (request, reply) => {
    const id = parseId(request.params.id)
    if (!id) return reply.code(400).send({ error: 'Invalid location id' })

    const body = request.body || {}
    const { coords, error: coordsError } = parseCoords(body)
    if (coordsError) return reply.code(400).send({ error: coordsError })
    const { name, error: nameError } = parseName(body.name)
    if (nameError) return reply.code(400).send({ error: nameError })

    const location = await prisma.location.findUnique({ where: { id }, select: { address: true } })
    if (!location) return reply.code(404).send({ error: 'Location not found' })

    const data = {}
    if (name !== undefined) data.name = name
    if (coords) Object.assign(data, coords)

    if (body.address !== undefined) {
      const address = typeof body.address === 'string' ? normalizeAddress(body.address) : ''
      if (!address) return reply.code(400).send({ error: 'Вкажіть адресу' })
      if (address !== location.address) {
        const owner = await prisma.locationAddress.findUnique({ where: { address } })
        if (owner && owner.locationId !== id) {
          return reply.code(409).send({ error: 'Ця адреса належить іншій локації', locationId: owner.locationId })
        }
        if (!coords) {
          const point = await getCoordinates(body.address)
          if (!point) return reply.code(422).send({ error: 'Адресу не знайдено: вкажіть точку на карті' })
          Object.assign(data, point)
        }
        data.address = address
        if (!owner) data.addresses = { create: { address } }
      }
    }

    if (!Object.keys(data).length) {
      return reply.code(400).send({ error: 'Немає полів для оновлення' })
    }

    const updated = await prisma.location.update({ where: { id }, data, select })
    return toJson(updated)
  })
}
