import { PlaywrightCrawler, RequestQueue } from 'crawlee'
import { prisma } from '../db/prisma.js'
import { broadcastLog, normalizePrice } from '../utils.js'
import { findOrCreateLocation, newEventLocation, rescanLocation, siteLocationProblem } from '../locations.js'
import { clickLoadMore, defineAjaxUrl, scrollToLoadAll, skipStaleCache } from './browser.js'
import { extractDetail, extractItems, getAction, normalizeActions } from './extract.js'
import { groupByUrl, missingShows, nearestShow, showDate, toShows } from './shows.js'
import { enrichEvents } from '../discovery/llm.js'
import { config } from '../config.js'
import { logger } from '../logger.js'

const log = logger.child({ module: 'scanner' })
const {
  maxConcurrency,
  maxRequestRetries,
  navigationTimeoutSecs,
  requestHandlerTimeoutSecs,
  defaultMaxPages,
  hydrateLimit,
  userAgent,
  renderWaitMs
} = config.scanner

const activeScanState = {
  running: false,
  stopped: false,
  reason: null,
  siteId: null,
  startedAt: null,
  crawlers: [],
  queues: []
}

export function getScanState () {
  return {
    running: activeScanState.running,
    stopped: activeScanState.stopped,
    reason: activeScanState.reason,
    siteId: activeScanState.siteId,
    startedAt: activeScanState.startedAt
  }
}

export async function stopScan (reason = 'manual') {
  if (!activeScanState.running) {
    return { stopped: false, message: 'Сканування не запущено' }
  }
  activeScanState.stopped = true
  activeScanState.reason = reason
  broadcastLog('⛔ Зупинка сканування за запитом з адмінки...')

  for (const crawler of activeScanState.crawlers) {
    try {
      if (typeof crawler.stop === 'function') {
        await crawler.stop()
      }
    } catch {}
  }
  for (const queue of activeScanState.queues) {
    try {
      if (typeof queue.drop === 'function') {
        await queue.drop()
      }
    } catch {}
  }
  return { stopped: true }
}

function pageNumber (url, param = 'page') {
  const escaped = param.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = url.match(new RegExp(`[?&]${escaped}=(\\d+)`))
  return match ? Number(match[1]) : 0
}

async function hydrateEvent (page, event, detailAction) {
  if (!detailAction || !event.url) return true

  const detailPage = await page.context().newPage()
  try {
    await detailPage.goto(event.url, {
      waitUntil: 'domcontentloaded',
      timeout: 30000
    })
    await detailPage.waitForTimeout(1500)
    const detail = await extractDetail(detailPage, detailAction)

    for (const key of ['title', 'date', 'time', 'location', 'description', 'image']) {
      if (!event[key] && detail[key]) event[key] = detail[key]
      if (
        (key === 'description' || key === 'location') &&
        detail[key] &&
        detail[key].length > (event[key] || '').length
      ) {
        event[key] = detail[key]
      }
    }
    return true
  } catch (error) {
    log.warn(`Detail hydration failed for ${event.url}: ${error.message}`)
    return false
  } finally {
    await detailPage.close().catch(() => {})
  }
}

// Подія вже є в базі: тексти й статус не чіпаємо, навіть у затверджених,
// лише додаємо нові покази, пересуваємо дату події на найближчий і
// оновлюємо локацію за правилами повторного скану.
async function updateShows (site, existing, { event, cards, sharedLink }) {
  await updateLocation(site, existing, event)
  if (sharedLink) return 0
  const shows = toShows(cards)
  const added = missingShows(shows, existing.shows)
  if (added.length) {
    await prisma.eventShow.createMany({
      data: added.map((show) => ({ ...show, eventId: existing.id })),
      skipDuplicates: true
    })
  }

  // Проміжок того самого показу змінився (виставку продовжили) або показ
  // збережено ще до того, як сканер розбирав проміжки
  const current = []
  for (const show of existing.shows) {
    const fresh = shows.find((item) => item.unixTime === show.unixTime)
    if (fresh?.endUnixTime && fresh.endUnixTime !== show.endUnixTime) {
      await prisma.eventShow.update({ where: { id: show.id }, data: { endUnixTime: fresh.endUnixTime } })
      current.push({ ...show, endUnixTime: fresh.endUnixTime })
    } else current.push(show)
  }

  const nearest = nearestShow([...current, ...added])
  const data = {}
  if (nearest && (nearest.unixTime !== existing.unixTime ||
    (nearest.endUnixTime && showDate(nearest) !== existing.date))) {
    data.unixTime = nearest.unixTime
    data.date = showDate(nearest)
    data.time = nearest.time
  }
  // Раніше замість картинки зберігалась заглушка lazy-load
  if (existing.image?.startsWith('data:') && event.image) data.image = event.image
  if (Object.keys(data).length) {
    await prisma.event.update({ where: { id: existing.id }, data })
  }
  return added.length
}

async function updateLocation (site, existing, event) {
  // Геокодуємо лише для події без локації: решті адреса з картки не потрібна
  const address = existing.locationId ? null : event.location || existing.rawLocation
  const next = rescanLocation(existing, site, address && await findOrCreateLocation(address))
  const data = { ...next }
  if (!existing.rawLocation && event.location) data.rawLocation = event.location
  if (Object.keys(data).length) {
    await prisma.event.update({ where: { id: existing.id }, data })
  }
}

const existingSelect = {
  id: true,
  unixTime: true,
  date: true,
  image: true,
  shows: true,
  locationId: true,
  locationSource: true,
  rawLocation: true
}

function findExisting (url) {
  return prisma.event.findUnique({ where: { url }, select: existingSelect })
}

// Деякі сайти (напр. philharmonia.lviv.ua) дають кожній даті окрему сторінку.
// Подія сайту з тією самою назвою на тій самій локації — той самий захід:
// нова дата стає його показом, а не окремою подією.
async function findTwin (site, title, locationId) {
  if (!title?.trim() || !locationId) return null
  return prisma.event.findFirst({
    where: { siteConfigId: site.id, locationId, title: { equals: title.trim(), mode: 'insensitive' } },
    orderBy: { id: 'asc' },
    select: existingSelect
  })
}

async function eventLocation (site, event) {
  return newEventLocation(await findOrCreateLocation(event.location), site)
}

// Нова подія або, якщо вже є такий самий захід, нові покази в ньому.
// Повертає кількість доданих показів у наявну подію; null — створено нову.
async function createEvent (site, group, location) {
  const { event, cards } = group
  const twin = await findTwin(site, event.title, location.locationId)
  if (twin) {
    const added = await updateShows(site, twin, group)
    broadcastLog(`🔗 ${event.title}: інша сторінка того самого заходу (${event.url}), показів додано: ${added}`)
    return added
  }
  // Одна картка: hydrateEvent міг доповнити її датою чи часом зі сторінки події
  const shows = toShows(cards.length > 1 ? cards : [event])
  const nearest = nearestShow(shows)

  await prisma.event.create({
    data: {
      title: event.title || event.url,
      date: nearest ? showDate(nearest) : String(event.date || '') || null,
      time: nearest ? nearest.time : event.time || null,
      rawLocation: event.location || null,
      ...location,
      description: event.description || null,
      image: event.image || null,
      price: normalizePrice(event.price),
      url: event.url,
      siteConfigId: site.id,
      unixTime: nearest?.unixTime ?? null,
      shows: { create: shows }
    }
  })
  broadcastLog(`✅ Saved: ${event.title || event.url} (показів: ${shows.length})`)
  return null
}

/**
 * Сканер сайтів за конфігами SiteConfig.
 * Підтримує лише поточний формат:
 * extractListItems + paginate (url/loadMore) + seedUrls + extractDetails.
 */
export async function scanSites ({ siteId } = {}) {
  if (activeScanState.running) {
    throw new Error('Сканування вже запущено')
  }

  let numericSiteId = null
  if (siteId !== undefined && siteId !== null && siteId !== '') {
    numericSiteId = Number(siteId)
    if (!Number.isInteger(numericSiteId) || numericSiteId <= 0) {
      throw new Error('Некоректний siteId')
    }
  }

  activeScanState.running = true
  activeScanState.stopped = false
  activeScanState.reason = null
  activeScanState.siteId = numericSiteId
  activeScanState.startedAt = new Date().toISOString()
  activeScanState.crawlers = []
  activeScanState.queues = []

  let totalEvents = 0

  try {
    const sites = await prisma.siteConfig.findMany({
      where: numericSiteId
        ? { id: numericSiteId, deletedAt: null }
        : { deletedAt: null }
    })

    for (const site of sites) {
      if (activeScanState.stopped) {
        broadcastLog('⛔ Сканування зупинено')
        break
      }
      if (site.status !== 'ACTIVE') {
        log.info(`⏸️ Skipping inactive site: ${site.name}`)
        broadcastLog(`⏸️ Пропускаємо неактивний сайт: ${site.name}`)
        continue
      }

      // Без режиму локації події лягли б без локації: адмін має спершу вибрати режим
      if (siteLocationProblem(site)) {
        log.warn(`❌ ${site.name}: не визначено локацію сайту, сканування не відбулося`)
        broadcastLog(`❌ ${site.name}: не визначено локацію сайту, сканування не відбулося`)
        continue
      }

      const actions = normalizeActions(site.actions)
      const paginationAction = getAction(actions, 'paginate')
      const listItemsAction = getAction(actions, 'extractListItems')
      const extractDetailsAction = getAction(actions, 'extractDetails')
      const seedUrlsAction = getAction(actions, 'seedUrls')

      if (!listItemsAction) {
        log.warn(`⏭️ Skipping site without extractListItems: ${site.name}`)
        broadcastLog(
          `⏭️ Пропускаємо сайт без extractListItems: ${site.name}`
        )
        continue
      }

      log.info(`🔍 Scanning site: ${site.name} (${site.startUrl})`)
      broadcastLog(`🔍 Скануємо сайт: ${site.name}`)

      const stats = { skipped: 0, addedShows: 0 }

      const existingUrls = await prisma.event
        .findMany({
          where: { siteConfigId: site.id },
          select: { url: true }
        })
        .then((events) => events.map((event) => event.url))
      const seenUrls = new Set(existingUrls)
      const newEvents = []

      let hydrateBudget = hydrateLimit
      let hydrateFailures = 0

      const queueName = `site-${site.id}-${Date.now()}`
      const requestQueue = await RequestQueue.open(queueName)

      const saveFromList = async (page) => {
        const rows = await extractItems(page, listItemsAction)

        for (const group of groupByUrl(rows)) {
          const { event } = group
          try {
            const existing = await findExisting(event.url)
            if (existing) {
              seenUrls.add(event.url)
              stats.skipped += 1
              stats.addedShows += await updateShows(site, existing, group)
              continue
            }
          } catch (error) {
            log.error(`❌ Error updating shows for ${event.url}: ${error.message}`)
            continue
          }

          // Інша сторінка вже відомого заходу і дата є в картці: сторінку
          // не відкриваємо, щоб не витрачати на неї ліміт hydrateLimit
          let location
          let locatedBy
          try {
            location = await eventLocation(site, event)
            locatedBy = event.location
            const twin = toShows(group.cards).length &&
              await findTwin(site, event.title, location.locationId)
            if (twin) {
              seenUrls.add(event.url)
              stats.skipped += 1
              stats.addedShows += await updateShows(site, twin, group)
              continue
            }
          } catch (error) {
            log.error(`❌ Error updating shows for ${event.url}: ${error.message}`)
            continue
          }

          // Stop hydrating after repeated failures: a slow site otherwise eats
          // the request handler timeout and its pagination pages never load.
          if (hydrateBudget > 0 && hydrateFailures < 3) {
            const hydrated = await hydrateEvent(page, event, extractDetailsAction)
            hydrateBudget -= 1
            if (!hydrated) hydrateFailures += 1
          }
          try {
            // Сторінка події могла дати адресу, якої не було в картці
            if (event.location !== locatedBy) location = await eventLocation(site, event)
            const added = await createEvent(site, group, location)
            seenUrls.add(event.url)
            if (added === null) newEvents.push(event)
            else {
              stats.skipped += 1
              stats.addedShows += added
            }
          } catch (error) {
            if (error.code !== 'P2002') {
              log.error(`❌ Error saving event: ${error.message}`)
              continue
            }
            // Паралельна сторінка пагінації встигла створити цю подію
            seenUrls.add(event.url)
            stats.skipped += 1
            const existing = await findExisting(event.url)
            if (existing) stats.addedShows += await updateShows(site, existing, group)
          }
        }
      }

      try {
        if (activeScanState.stopped) break
        const crawler = new PlaywrightCrawler({
          requestQueue,
          maxConcurrency,
          maxRequestRetries,
          navigationTimeoutSecs,
          requestHandlerTimeoutSecs,
          launchContext: { userAgent },
          preNavigationHooks: [({ page }) => defineAjaxUrl(page)],
          async requestHandler ({ page, request, response, enqueueLinks }) {
            if (activeScanState.stopped) throw new Error('SCAN_STOPPED')
            if (await skipStaleCache(page, response)) {
              log.info(`♻️ Bypassed LiteSpeed cache: ${request.url}`)
            }
            await page.waitForTimeout(renderWaitMs)

            if (paginationAction?.mode === 'loadMore') {
              const clicks = await clickLoadMore(
                page,
                paginationAction,
                Number(paginationAction.maxPages) || 10
              )
              if (clicks) {
                log.info(`➕ Loaded more: ${clicks} click(s)`)
              }
            } else {
              // Сайти з нескінченною прокруткою (напр. kontramarka) довантажують
              // картки, лише коли сторінку гортають
              const loaded = await scrollToLoadAll(
                page,
                listItemsAction.item || listItemsAction.selector
              )
              if (loaded) {
                log.info(`➕ Loaded on scroll: ${loaded} item(s)`)
              }
            }

            if (paginationAction && paginationAction.mode !== 'loadMore') {
              try {
                const maxPages = Number(paginationAction.maxPages) || defaultMaxPages
                const param = paginationAction.param || 'page'

                if (paginationAction.selector) {
                  const depth = Number(request.userData?.pageDepth || 0)
                  await enqueueLinks({
                    selector: paginationAction.selector,
                    transformRequestFunction: (req) => {
                      if (seenUrls.has(req.url)) return null
                      if (depth + 1 > maxPages) return null
                      if (pageNumber(req.url, param) > maxPages) return null
                      req.userData = {
                        ...(req.userData || {}),
                        pageDepth: depth + 1
                      }
                      return req
                    },
                    label: 'PAGINATION'
                  })
                } else {
                  const escaped = param.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                  const links = await page.$$eval(
                    'a[href]',
                    (elements, pattern) => {
                      const re = new RegExp(pattern)
                      return elements
                        .map((el) => el.href)
                        .filter((href) => re.test(href))
                    },
                    `[?&]${escaped}=\\d+`
                  )
                  const depth = Number(request.userData?.pageDepth || 0)
                  if (depth + 1 <= maxPages) {
                    for (const link of links) {
                      if (pageNumber(link, param) > maxPages) continue
                      await enqueueLinks({ urls: [link], label: 'PAGINATION' })
                    }
                  }
                }
              } catch (error) {
                log.warn(
                  `Pagination failed on ${request.url}: ${error.message}`
                )
              }
            }

            await saveFromList(page)
          }
        })

        const urls = [site.startUrl]
        if (Array.isArray(seedUrlsAction?.urls)) {
          for (const seed of seedUrlsAction.urls) {
            try {
              urls.push(new URL(seed, site.startUrl).toString())
            } catch {}
          }
        }

        activeScanState.crawlers.push(crawler)
        activeScanState.queues.push(requestQueue)
        try {
          await crawler.run([...new Set(urls)])
        } catch (error) {
          if (
            error?.message === 'SCAN_STOPPED' ||
            activeScanState.stopped
          ) {
            log.info('Сканування зупинено')
          } else {
            throw error
          }
        }
      } finally {
        await requestQueue.drop().catch(() => {})
      }

      // AI-збагачення: для дітей чи ні, категорія, вік, теги, короткий опис і заклад.
      // Беремо всі ще не оброблені актуальні чернетки, а не лише нові: якщо AI був
      // недоступний, наступний скан спробує ще раз. Найближчі за датою — першими.
      // Події, які модератор уже схвалив чи відхилив, AI не чіпає.
      try {
        const { enrichBatchSize, enrichMaxPerRun } = config.gemini
        const toEnrich = await prisma.event.findMany({
          where: {
            siteConfigId: site.id,
            aiProcessed: false,
            status: 'DRAFT',
            OR: [
              { unixTime: null },
              { unixTime: { gte: Math.floor(Date.now() / 1000) } },
              // Виставка, що вже йде: початок минув, кінець — ні
              { shows: { some: { endUnixTime: { gte: Math.floor(Date.now() / 1000) } } } }
            ]
          },
          orderBy: { unixTime: { sort: 'asc', nulls: 'last' } },
          take: enrichMaxPerRun,
          select: { id: true, title: true, date: true, rawLocation: true, description: true, locationId: true }
        })
        let rejected = 0
        let failed = 0
        for (let start = 0; start < toEnrich.length; start += enrichBatchSize) {
          const batch = toEnrich.slice(start, start + enrichBatchSize)
          const results = await enrichEvents(batch.map((e) => ({ ...e, location: e.rawLocation })))
          for (let i = 0; i < batch.length; i += 1) {
            const ai = results?.[i]
            // Без isForKids подію не позначаємо обробленою: наступний скан спробує ще раз
            if (!ai || ai.isForKids === null) {
              failed += 1
              continue
            }
            await prisma.event.update({
              where: { id: batch[i].id },
              data: {
                isForKids: ai.isForKids,
                category: ai.category,
                ageFrom: ai.ageFrom,
                tags: ai.tags,
                summary: ai.summary,
                aiProcessed: true,
                ...(ai.isForKids ? {} : { status: 'REJECTED' })
              }
            })
            // Назву закладу пишемо в локацію, лише якщо там її ще немає: назву від адміна не чіпаємо
            if (ai.venue && batch[i].locationId) {
              await prisma.location.updateMany({
                where: { id: batch[i].locationId, name: null },
                data: { name: ai.venue }
              })
            }
            if (!ai.isForKids) rejected += 1
          }
        }
        if (rejected) {
          log.info(`🚫 ${site.name}: відхилено ${rejected} не-дитячих подій`)
          broadcastLog(
            `🚫 ${site.name}: відхилено ${rejected} не-дитячих подій`
          )
        }
        if (failed) {
          log.warn(`⚠️ ${site.name}: AI не обробив ${failed} подій, спробуємо на наступному скані`)
          broadcastLog(`⚠️ ${site.name}: AI не обробив ${failed} подій, спробуємо на наступному скані`)
        }
      } catch (error) {
        log.warn(`⚠️ ${site.name}: помилка AI-збагачення: ${error.message}`)
      }

      const withoutLocation = await prisma.event.count({
        where: { siteConfigId: site.id, locationId: null, status: { not: 'REJECTED' } }
      })
      if (withoutLocation) {
        log.warn(`⚠️ ${site.name}: ${withoutLocation} подій без локації`)
        broadcastLog(`⚠️ ${site.name}: ${withoutLocation} подій без локації`)
      }

      log.info(`📦 ${site.name}: saved ${newEvents.length} events, added ${stats.addedShows} shows`)
      broadcastLog(
        `📦 ${site.name}: нових подій ${newEvents.length}` +
        (stats.addedShows ? `, нових показів ${stats.addedShows}` : '') +
        (stats.skipped ? `, пропущено ${stats.skipped}` : '')
      )
      totalEvents += newEvents.length
    }
  } finally {
    activeScanState.running = false
    activeScanState.crawlers = []
    activeScanState.queues = []
  }

  if (activeScanState.stopped) {
    broadcastLog('⛔ Сканування зупинено користувачем')
    return totalEvents
  }

  log.info(`🎉 Done! Total new events: ${totalEvents}`)
  broadcastLog(`🎉 Всього нових подій: ${totalEvents}`)
  return totalEvents
}
