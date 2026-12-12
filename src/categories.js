// Категорії подій. Слаги збігаються з CATEGORIES у vykhidni-web (src/lib/filters.ts):
// змінюєш тут — зміни й там.
export const CATEGORIES = [
  { slug: 'na-vodi', label: 'На воді' },
  { slug: 'aktyvnyi-vidpochynok', label: 'Активний відпочинок' },
  { slug: 'biblioteky', label: 'Бібліотеки' },
  { slug: 'dytiachi-sadky', label: 'Дитячі садки' },
  { slug: 'dytiachi-tabory', label: 'Дитячі табори' },
  { slug: 'dlia-batkiv', label: 'Для батьків' },
  { slug: 'zdorovia-ta-sport', label: 'Здоровʼя та спорт' },
  { slug: 'kinoteatry', label: 'Кінотеатри' },
  { slug: 'movni-shkoly', label: 'Мовні школи' },
  { slug: 'muzei', label: 'Музеї' },
  { slug: 'muzychni-zaklady', label: 'Музичні заклади' },
  { slug: 'naukovi-rozvahy', label: 'Наукові розваги' },
  { slug: 'osvita', label: 'Освіта' },
  { slug: 'parky-rozvah', label: 'Парки розваг' },
  { slug: 'smachni-zaklady', label: 'Смачні заклади' },
  { slug: 'tantsiuvalni-shkoly', label: 'Танцювальні школи' },
  { slug: 'tvaryny-ta-pryroda', label: 'Тварини та природа' },
  { slug: 'teatry', label: 'Театри' },
  { slug: 'festyvali', label: 'Фестивалі' },
  { slug: 'tsyrk', label: 'Цирк' }
]

export const CATEGORY_SLUGS = new Set(CATEGORIES.map((c) => c.slug))
