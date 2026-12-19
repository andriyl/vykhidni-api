// Поставити локацію подіям, у яких її немає, але є адреса з сайту (raw_location).
// Правила ті самі, що в скрейпера: відоме написання адреси → наявна локація,
// інакше геокодуємо й створюємо нову; не знайшли — подія лишається без локації.
//   npm run backfill:locations             — показати, що зміниться, нічого не записувати
//   npm run backfill:locations -- --write  — записати
// Відхилені події пропускаємо.
import { prisma } from '../src/db/prisma.js'
import { logger } from '../src/logger.js'
import { findOrCreateLocation } from '../src/locations.js'
import { getCoordinates, normalizeAddress } from '../src/utils.js'

const log = logger.child({ module: 'backfill-locations' })
const write = process.argv.includes('--write')

const events = await prisma.event.findMany({
  where: { locationId: null, rawLocation: { not: null }, status: { not: 'REJECTED' } },
  select: { id: true, rawLocation: true },
  orderBy: { id: 'asc' }
})

const stats = { total: events.length, linked: 0, notFound: 0 }
for (const event of events) {
  let found
  if (write) {
    const locationId = await findOrCreateLocation(event.rawLocation)
    found = Boolean(locationId)
    if (locationId) {
      await prisma.event.update({ where: { id: event.id }, data: { locationId, locationSource: 'EVENT' } })
    }
  } else {
    // Без --write нічого не створюємо: лише перевіряємо, що адресу знайде геокодер.
    // getCoordinates кешує адреси, тож однакові адреси геокодуються один раз.
    found = Boolean(normalizeAddress(event.rawLocation) && await getCoordinates(event.rawLocation))
  }

  if (found) {
    stats.linked += 1
    log.info({ id: event.id, rawLocation: event.rawLocation }, write ? 'Локацію поставлено' : 'Буде локація')
  } else {
    stats.notFound += 1
    log.warn({ id: event.id, rawLocation: event.rawLocation }, 'Адресу не знайдено, подія лишається без локації')
  }
}

log.info({ ...stats, write }, write ? 'Готово, зміни записано' : 'Готово, нічого не записано (додайте --write)')
await prisma.$disconnect()
