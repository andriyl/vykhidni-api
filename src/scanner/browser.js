export async function safeGoto (page, url, { timeout = 45000 } = {}) {
  const response = await page.goto(url, {
    waitUntil: 'domcontentloaded',
    timeout
  })
  try {
    await page.waitForLoadState('networkidle', { timeout: 8000 })
  } catch {}
  await page.waitForTimeout(1200)
  return response
}

/**
 * LiteSpeed Cache може до тижня віддавати браузеру стару афішу. Унікальний
 * параметр у запиті оминає кеш, і сторінка приходить свіжою.
 */
export async function skipStaleCache (page, response) {
  const headers = Object.keys(response?.headers() || {})
  if (!headers.some((name) => name.startsWith('x-litespeed'))) return false
  const original = page.url()
  const url = new URL(original)
  url.searchParams.set('_', Date.now())
  const fresh = await page.goto(url.toString(), { waitUntil: 'load' }).catch(() => null)
  if (fresh?.ok()) return true
  await page.goto(original, { waitUntil: 'load' })
  return false
}

/**
 * WordPress-теми (напр. philharmonia.lviv.ua) довантажують афішу скриптом, що
 * стоїть вище за оголошення ajaxurl. У headless-браузері перший запит падає з
 * «ajaxurl is not defined», і «Завантажити ще» зависає назавжди. Оголошуємо
 * стандартну адресу WordPress до скриптів сторінки; сайт потім перевизначить її.
 */
export async function defineAjaxUrl (page) {
  await page.addInitScript(() => {
    window.ajaxurl = `${location.origin}/wp-admin/admin-ajax.php`
  })
}

export async function autoScroll (page, rounds = 3) {
  for (let i = 0; i < rounds; i += 1) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await page.waitForTimeout(900)
  }
}

export async function scrollToLoadAll (page, itemSelector, maxRounds = 10) {
  const count = () => page.evaluate((sel) => {
    try { return document.querySelectorAll(sel).length } catch { return 0 }
  }, itemSelector)

  let before = await count()
  const initial = before
  for (let i = 0; i < maxRounds; i += 1) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await page.waitForTimeout(1500)
    const after = await count()
    if (after <= before) break
    before = after
  }
  return before - initial
}

/**
 * Click a "show more" control. The selector is preferred; text is used as a
 * fallback because sites often change generated class names.
 */
export async function clickLoadMore (page, action, maxClicks = 10) {
  const selector = action?.selector
  const text = action?.text
  if (!selector && !text) return 0

  let clicks = 0
  for (let i = 0; i < maxClicks; i += 1) {
    const clicked = await page.evaluate(
      ({ selector, text }) => {
        const clean = (value) =>
          value ? String(value).replace(/\s+/g, ' ').trim() : ''

        let el = null
        try {
          el = selector ? document.querySelector(selector) : null
        } catch {
          el = null
        }
        if (!el && text) {
          el = [...document.querySelectorAll('button,a')].find(
            (node) => clean(node.textContent) === text
          )
        }
        if (!el) return false

        const target =
          el.tagName === 'BUTTON' || el.tagName === 'A'
            ? el
            : el.querySelector('button,a') || el
        if (!target || target.offsetParent === null) return false

        target.scrollIntoView({ block: 'center' })
        target.click()
        return true
      },
      { selector, text: text || null }
    )

    if (!clicked) break
    await page.waitForTimeout(1500)
    clicks += 1
  }
  return clicks
}
