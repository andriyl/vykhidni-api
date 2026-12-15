import envSchema from 'env-schema'

const DEFAULT_CORS_ORIGINS = [
  '*'
  // 'http://localhost:4173',
  // 'http://localhost:5173',
  // 'http://localhost:5174',
  // 'http://localhost:5175',
  // 'http://127.0.0.1:4173',
  // 'http://127.0.0.1:5173',
  // 'http://127.0.0.1:5174',
  // 'http://127.0.0.1:5175'
].join(',')

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite'

// Читає .env (якщо є) і process.env; process.env має пріоритет.
// Без обов'язкової змінної процес падає на старті.
const env = envSchema({
  dotenv: true,
  schema: {
    type: 'object',
    required: ['DATABASE_URL', 'GEMINI_API_KEY'],
    properties: {
      DATABASE_URL: { type: 'string', minLength: 1 },
      GEMINI_API_KEY: { type: 'string', minLength: 1 },
      GEMINI_MODEL: { type: 'string', default: DEFAULT_GEMINI_MODEL },
      GOOGLE_MAPS_API_KEY: { type: 'string' },
      PORT: { type: 'integer', default: 3000 },
      HOST: { type: 'string', default: '127.0.0.1' },
      // Список через кому або "*" — дозволити всі origins.
      CORS_ORIGINS: { type: 'string', default: DEFAULT_CORS_ORIGINS },
      LOG_LEVEL: {
        type: 'string',
        enum: ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
        default: 'info'
      }
    },
    // Додаткові Gemini-акаунти: GEMINI_API_KEY_2, GEMINI_MODEL_2, ...
    patternProperties: {
      '^GEMINI_(API_KEY|MODEL)_\\d+$': { type: 'string' }
    }
  }
})

// Fallback-ланцюжок: GEMINI_API_KEY → GEMINI_API_KEY_2 → GEMINI_API_KEY_3 → ...
// Модель акаунта: GEMINI_MODEL_N, інакше GEMINI_MODEL.
const geminiAccounts = [
  { id: 'gemini', name: 'Gemini', key: env.GEMINI_API_KEY, model: env.GEMINI_MODEL }
]
for (let n = 2; env[`GEMINI_API_KEY_${n}`]; n++) {
  geminiAccounts.push({
    id: `gemini-${n}`,
    name: `Gemini ${n}`,
    key: env[`GEMINI_API_KEY_${n}`],
    model: env[`GEMINI_MODEL_${n}`] || env.GEMINI_MODEL
  })
}

const corsOrigins = env.CORS_ORIGINS.trim() === '*'
  ? '*'
  : env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)

export const config = {
  server: {
    port: env.PORT,
    host: env.HOST,
    corsOrigins
  },
  databaseUrl: env.DATABASE_URL,
  log: {
    level: env.LOG_LEVEL
  },
  timeZone: 'Europe/Kiev', // часова зона подій для форматування дат
  gemini: {
    accounts: geminiAccounts,
    freeLimits: { rpm: 10, tpm: 250000, rpd: 500 },
    maxAttempts: 3, // спроб на один запит до LLM
    retryDelayMs: 20000, // пауза перед повтором після 503 (модель перевантажена)
    rateLimitDelayMs: 13000, // пауза після 429
    enrichBatchSize: 20, // подій в одному запиті AI-збагачення після скану
    enrichMaxPerRun: 100, // максимум подій на AI-збагачення за один скан сайту
    enrichDescriptionChars: 1500 // скільки опису події віддаємо моделі
  },
  googleMaps: {
    apiKey: env.GOOGLE_MAPS_API_KEY,
    region: 'ua',
    timeoutMs: 10000
  },
  nominatim: {
    bbox: '23.4,49.7,24.3,50.0', // Львів
    delayMs: 1100, // Nominatim дозволяє 1 запит/сек з IP
    timeoutMs: 10000,
    userAgent: 'ChildrenEvents/1.0'
  },
  discovery: {
    // Корінь списку подій має містити хоча б стільки посилань,
    // інакше це банер/хлібні крихти, і беремо наступного кандидата.
    minRootLinks: 5
  },
  scanner: {
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
    defaultMaxPages: 5,
    hydrateLimit: 100,
    maxConcurrency: 3,
    maxRequestRetries: 1,
    navigationTimeoutSecs: 30,
    requestHandlerTimeoutSecs: 120,
    renderWaitMs: 2500 // чекаємо рендер JS-сторінок списку перед екстракцією
  }
}
