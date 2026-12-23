import { prisma } from './db/prisma.js'
import { getCoordinates, normalizeAddress } from './utils.js'

// Що з локації потрібно у відповіді API про подію
export const eventLocationSelect = { select: { address: true, lat: true, lon: true, name: true } }

/**
 * Подія для API: location/coordinates/venue, як і раніше, але з локації.
 * Застарілі колонки events.coordinates і events.venue не віддаємо.
 */
export function toEventJson ({ location, coordinates, venue, siteConfig, ...event }) {
  return {
    ...event,
    location: location?.address ?? null,
    coordinates: location ? `${location.lat},${location.lon}` : null,
    venue: location?.name ?? null,
    ...(siteConfig ? { siteConfigName: siteConfig.name } : {})
  }
}

function findByAddress (address) {
  return prisma.locationAddress.findUnique({
    where: { address },
    select: { locationId: true }
  })
}

/**
 * Локація за адресою: спершу серед уже відомих написань, інакше геокодуємо
 * й створюємо нову. null — адреси немає або геокодер її не знайшов.
 * coords — координати, які адмін вказав вручну; тоді геокодер не потрібен.
 */
export async function findOrCreateLocation (raw, { coords } = {}) {
  const address = raw ? normalizeAddress(raw) : ''
  if (!address) return null

  const known = await findByAddress(address)
  if (known) return known.locationId

  const point = coords || await getCoordinates(raw)
  if (!point) return null

  try {
    const location = await prisma.location.create({
      data: { address, lat: point.lat, lon: point.lon, addresses: { create: { address } } },
      select: { id: true }
    })
    return location.id
  } catch (error) {
    // Ту саму адресу щойно створив паралельний запит
    if (error.code === 'P2002') return (await findByAddress(address))?.locationId ?? null
    throw error
  }
}

export const LOCATION_MODES = ['PER_EVENT', 'SINGLE']

// Чому сайт не можна активувати чи сканувати; null — з локацією все гаразд
export function siteLocationProblem ({ locationMode, defaultLocationId }) {
  if (!locationMode) return 'Не визначено локацію сайту: виберіть режим'
  if (locationMode === 'SINGLE' && !defaultLocationId) return 'Для режиму «один заклад» виберіть локацію сайту'
  return null
}

const none = { locationId: null, locationSource: null }

// Нова подія. eventLocationId — локація за адресою з самої події: вона важливіша
// за локацію сайту навіть для «один заклад» (виїзна вистава).
export function newEventLocation (eventLocationId, site) {
  if (eventLocationId) return { locationId: eventLocationId, locationSource: 'EVENT' }
  if (site.locationMode === 'SINGLE' && site.defaultLocationId) {
    return { locationId: site.defaultLocationId, locationSource: 'SITE' }
  }
  return none
}

// Повторний скан наявної події: що записати; null — нічого не міняти.
// Вибране адміном і взяте з адреси події не чіпаємо; локацію сайту оновлюємо,
// якщо адмін вибрав іншу; подію без локації пробуємо заповнити знову.
export function rescanLocation (existing, site, eventLocationId) {
  if (existing.locationSource === 'ADMIN' || existing.locationSource === 'EVENT') return null
  if (existing.locationId && existing.locationSource !== 'SITE') return null
  const next = existing.locationSource === 'SITE'
    ? newEventLocation(null, site)
    : newEventLocation(eventLocationId, site)
  if (!next.locationId || next.locationId === existing.locationId) return null
  return next
}
