import { prisma } from '../db/prisma.js'
import { eventLocationSelect, findOrCreateLocation, toEventJson } from '../locations.js'
import { normalizeAddress, parseSort } from '../utils.js'

const EVENT_STATUSES = new Set(['DRAFT', 'APPROVED', 'REJECTED'])

// Колонки списку подій в адмінці, за якими можна сортувати
const sortFields = {
  id: 'id',
  title: 'title',
  status: 'status',
  siteConfigId: 'siteConfigId',
  aiProcessed: 'aiProcessed',
  // «Дата події» — рядок, тож сортуємо за часом найближчого показу
  date: (order) => ({ unixTime: { sort: order, nulls: 'last' } }),
  location: (order) => ({ location: { address: order } }),
  createdAt: 'createdAt'
}

const shows = {
  select: { id: true, unixTime: true, endUnixTime: true, time: true, price: true },
  orderBy: { unixTime: 'asc' }
}

// GET /events?_start=0&_end=10
export default async function eventRoutes (fastify) {
  // Fastify (ajv) сам перетворює 'true'/'false' на boolean, інакше — 400
  const listSchema = {
    querystring: {
      type: 'object',
      properties: { hasLocation: { type: 'boolean' } }
    }
  }

  fastify.get('/events', { schema: listSchema }, async (request, reply) => {
    const { _start, _end, status, siteConfigId, dateFrom, dateTo, hasLocation } = request.query

    const where = {}
    if (status) {
      const statuses = status.split(',').map(s => s.trim()).filter(Boolean)
      where.status = { in: statuses }
    }
    if (siteConfigId !== undefined) {
      const configId = Number.parseInt(siteConfigId, 10)
      if (!Number.isInteger(configId)) {
        return reply.code(400).send({ error: 'Invalid siteConfigId' })
      }
      where.siteConfigId = configId
    }
    if (hasLocation !== undefined) {
      where.locationId = hasLocation ? { not: null } : null
    }
    if (dateFrom || dateTo) {
      // Подія підходить, якщо хоч один її показ перетинається з періодом:
      // починається не пізніше dateTo і закінчується не раніше dateFrom
      // (звичайний показ закінчується тоді ж, коли починається)
      const show = {}
      where.shows = { some: show }
      if (dateFrom) {
        const from = Number.parseInt(dateFrom, 10)
        if (!Number.isInteger(from)) {
          return reply.code(400).send({ error: 'Invalid dateFrom' })
        }
        show.OR = [
          { endUnixTime: null, unixTime: { gte: from } },
          { endUnixTime: { gte: from } }
        ]
      }
      if (dateTo) {
        const to = Number.parseInt(dateTo, 10)
        if (!Number.isInteger(to)) {
          return reply.code(400).send({ error: 'Invalid dateTo' })
        }
        show.unixTime = { lte: to }
      }
    }

    const { orderBy, error: sortError } = parseSort(request.query, sortFields, { createdAt: 'desc' })
    if (sortError) return reply.code(400).send({ error: sortError })

    const usePagination = _start !== undefined && _end !== undefined
    let skip
    let take

    if (usePagination) {
      skip = Number.parseInt(_start, 10)
      const end = Number.parseInt(_end, 10)
      if (
        !Number.isInteger(skip) || skip < 0 ||
        !Number.isInteger(end) || end < skip
      ) {
        return reply.code(400).send({ error: 'Invalid _start/_end' })
      }
      take = end - skip
    }

    const [data, total] = await Promise.all([prisma.event.findMany({
      skip,
      take,
      orderBy,
      where,
      include: {
        siteConfig: { select: { name: true } },
        location: eventLocationSelect,
        shows
      }
    }), prisma.event.count({ where })])

    reply
      .header('X-Total-Count', total.toString())
      .header('Access-Control-Expose-Headers', 'X-Total-Count')

    return data.map(toEventJson)
  })

  // GET /events/:id
  fastify.get('/events/:id', async (request, reply) => {
    const eventId = Number.parseInt(request.params.id, 10)
    if (!Number.isInteger(eventId)) {
      return reply.code(400).send({ error: 'Invalid event id' })
    }

    const event = await prisma.event.findUnique({
      where: { id: eventId },
      include: {
        siteConfig: {
          select: { name: true }
        },
        location: eventLocationSelect,
        shows
      }
    })

    if (!event) {
      return reply.code(404).send({ error: 'Event not found' })
    }

    return toEventJson(event)
  })

  // PATCH /events/:id
  fastify.patch('/events/:id', async (request, reply) => {
    const eventId = Number.parseInt(request.params.id, 10)
    if (!Number.isInteger(eventId)) {
      return reply.code(400).send({ error: 'Invalid event id' })
    }

    const body = request.body || {}
    const editableFields = [
      'title', 'date', 'time', 'description', 'image', 'url',
      'status', 'siteConfigId', 'category',
      'summary', 'ageFrom', 'price', 'duration', 'tags'
    ]

    const dataToUpdate = {}
    for (const field of editableFields) {
      if (body[field] !== undefined) dataToUpdate[field] = body[field]
    }

    for (const field of [
      'title', 'date', 'time', 'description', 'image', 'url',
      'status', 'category', 'summary', 'price'
    ]) {
      const value = dataToUpdate[field]
      if (value !== undefined && value !== null && typeof value !== 'string') {
        return reply.code(400).send({ error: `${field} має бути рядком` })
      }
    }

    for (const field of ['ageFrom', 'duration']) {
      const value = dataToUpdate[field]
      if (value !== undefined && value !== null && !(Number.isInteger(value) && value >= 0)) {
        return reply.code(400).send({ error: `${field} має бути цілим невідʼємним числом` })
      }
    }

    if (dataToUpdate.tags !== undefined) {
      if (dataToUpdate.tags === null) dataToUpdate.tags = []
      if (!Array.isArray(dataToUpdate.tags) || !dataToUpdate.tags.every((t) => typeof t === 'string')) {
        return reply.code(400).send({ error: 'tags має бути масивом рядків' })
      }
    }

    if (
      dataToUpdate.title === null ||
      (dataToUpdate.title !== undefined && !String(dataToUpdate.title).trim())
    ) {
      return reply.code(400).send({ error: 'title не може бути порожнім' })
    }
    if (
      dataToUpdate.url === null ||
      (dataToUpdate.url !== undefined && !String(dataToUpdate.url).trim())
    ) {
      return reply.code(400).send({ error: 'url не може бути порожнім' })
    }
    if (
      dataToUpdate.status !== undefined &&
      !EVENT_STATUSES.has(dataToUpdate.status)
    ) {
      return reply.code(400).send({ error: 'Некоректний status' })
    }
    if (dataToUpdate.siteConfigId !== undefined) {
      const configId = Number(dataToUpdate.siteConfigId)
      if (!Number.isInteger(configId) || configId <= 0) {
        return reply.code(400).send({ error: 'Invalid siteConfigId' })
      }
      dataToUpdate.siteConfigId = configId
    }
    if (body.location !== undefined && body.location !== null && typeof body.location !== 'string') {
      return reply.code(400).send({ error: 'location має бути рядком' })
    }
    if (body.location === undefined && !Object.keys(dataToUpdate).length) {
      return reply.code(400).send({ error: 'Немає полів для оновлення' })
    }

    try {
      const existing = await prisma.event.findUnique({
        where: { id: eventId },
        include: { location: { select: { address: true, addresses: { select: { address: true } } } } }
      })

      if (!existing) {
        return reply.code(404).send({ error: 'Event not found' })
      }

      // Адмінка надсилає адресу текстом разом з усією формою: міняємо локацію,
      // лише якщо адреса справді інша. Вибрана адміном локація — ADMIN.
      if (body.location !== undefined) {
        const raw = (body.location || '').trim()
        const address = raw ? normalizeAddress(raw) : ''
        const known = existing.location &&
          (raw === existing.location.address || existing.location.addresses.some((a) => a.address === address))
        if (!raw) {
          dataToUpdate.locationId = null
          dataToUpdate.locationSource = null
        } else if (!known) {
          const locationId = await findOrCreateLocation(raw)
          if (!locationId) {
            return reply.code(400).send({ error: 'Адресу не знайдено: перевірте написання' })
          }
          dataToUpdate.locationId = locationId
          dataToUpdate.locationSource = 'ADMIN'
        }
      }

      // Без локації подія не потрапляє на карту: затвердити таку не можна,
      // і в затвердженої локацію не прибрати
      const status = dataToUpdate.status ?? existing.status
      const locationId = dataToUpdate.locationId !== undefined ? dataToUpdate.locationId : existing.locationId
      if (status === 'APPROVED' && !locationId) {
        return reply.code(400).send({ error: 'Не можна затвердити подію без локації' })
      }

      const updated = await prisma.event.update({
        where: { id: eventId },
        data: dataToUpdate,
        include: { location: eventLocationSelect }
      })

      return toEventJson(updated)
    } catch (err) {
      fastify.log.error(err)
      if (err.code === 'P2025') {
        return reply.code(404).send({ error: 'Event not found' })
      }
      if (err.code === 'P2002') {
        return reply.code(409).send({ error: 'Подія з таким url вже існує' })
      }
      return reply.code(500).send({ error: 'Cannot update event' })
    }
  })

  // DELETE /events/:id
  fastify.delete('/events/:id', async (request, reply) => {
    const eventId = Number.parseInt(request.params.id, 10)
    if (!Number.isInteger(eventId)) {
      return reply.code(400).send({ error: 'Invalid event id' })
    }

    try {
      await prisma.event.delete({
        where: { id: eventId }
      })

      return { success: true }
    } catch (err) {
      fastify.log.error(err)
      return reply
        .code(404)
        .send({ error: 'Event not found or cannot delete' })
    }
  })
}
