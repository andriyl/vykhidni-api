// Перерахувати координати наявних подій новою логікою геокодування.
//   npm run backfill:coords             — показати зміни, нічого не записувати
//   npm run backfill:coords -- --write  — записати зміни в базу
// Відхилені події пропускаємо. Координати в адмінці не редагуються, тож усі
// наявні значення — від геокодера, і їх безпечно перезаписувати. Але не на
// null: getCoordinates повертає null і коли адреси немає, і коли геокодер не
// відповів (таймаут), тож наявні координати в такому разі лишаємо.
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

const stats = { total: events.length, changed: 0, found: 0, kept: 0 }
for (const event of events) {
  // getCoordinates кешує адреси, тож однакові адреси геокодуються один раз.
  const coords = event.location ? await getCoordinates(event.location) : null
  const next = coords ? `${coords.lat},${coords.lon}` : null
  if (next) stats.found += 1
  if (next === event.coordinates) continue
  if (!next) {
    stats.kept += 1
    log.warn({ id: event.id, location: event.location, coordinates: event.coordinates }, 'Не знайдено, лишаю старі координати')
    continue
  }

  stats.changed += 1
  log.info({ id: event.id, location: event.location, from: event.coordinates, to: next }, 'Координати змінено')
  if (write) {
    await prisma.event.update({ where: { id: event.id }, data: { coordinates: next } })
  }
}

log.info({ ...stats, write }, write ? 'Готово, зміни записано' : 'Готово, нічого не записано (додайте --write)')
await prisma.$disconnect()
