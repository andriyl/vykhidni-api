// Перерахувати координати наявних подій новою логікою геокодування.
//   npm run backfill:coords             — показати зміни, нічого не записувати
//   npm run backfill:coords -- --write  — записати зміни в базу
// Відхилені події пропускаємо. Координати в адмінці не редагуються, тож усі
// наявні значення — від геокодера, і їх безпечно перезаписувати.
import { prisma } from '../src/db/prisma.js'
import { logger } from '../src/logger.js'
import { getCoordinates } from '../src/utils.js'

const log = logger.child({ module: 'backfill-coordinates' })
const write = process.argv.includes('--write')

const events = await prisma.event.findMany({
  where: { status: { not: 'REJECTED' } },
  select: { id: true, location: true, coordinates: true },
  orderBy: { id: 'asc' }
})

const stats = { total: events.length, changed: 0, found: 0, lost: 0 }
for (const event of events) {
  // getCoordinates кешує адреси, тож однакові адреси геокодуються один раз.
  const coords = event.location ? await getCoordinates(event.location) : null
  const next = coords ? `${coords.lat},${coords.lon}` : null
  if (next) stats.found += 1
  if (next === event.coordinates) continue

  stats.changed += 1
  if (!next) stats.lost += 1
  log.info({ id: event.id, location: event.location, from: event.coordinates, to: next }, 'Координати змінено')
  if (write) {
    await prisma.event.update({ where: { id: event.id }, data: { coordinates: next } })
  }
}

log.info({ ...stats, write }, write ? 'Готово, зміни записано' : 'Готово, нічого не записано (додайте --write)')
await prisma.$disconnect()
