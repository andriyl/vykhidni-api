import envSchema from 'env-schema'

const DEFAULT_CORS_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  'http://127.0.0.1:5175'
].join(',')

// Читає .env (якщо є) і process.env; process.env має пріоритет.
// Без обов'язкової змінної процес падає на старті.
const env = envSchema({
  dotenv: true,
  schema: {
    type: 'object',
    required: ['DATABASE_URL', 'GEMINI_API_KEY', 'GOOGLE_MAPS_API_KEY'],
    properties: {
      DATABASE_URL: { type: 'string', minLength: 1 },
      GEMINI_API_KEY: { type: 'string', minLength: 1 },
      GOOGLE_MAPS_API_KEY: { type: 'string', minLength: 1 },
      PORT: { type: 'integer', default: 3000 },
      HOST: { type: 'string', default: '127.0.0.1' },
      CORS_ORIGINS: { type: 'string', default: DEFAULT_CORS_ORIGINS }
    }
  }
})

export const config = {
  server: {
    port: env.PORT,
    host: env.HOST,
    corsOrigins: env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
  },
  databaseUrl: env.DATABASE_URL,
  gemini: {
    apiKey: env.GEMINI_API_KEY,
    model: 'gemini-3.5-flash-lite',
    delayMs: 2000, // пауза між подіями при AI-валідації
    errorDelayMs: 5000 // пауза після помилки
  },
  googleMaps: {
    apiKey: env.GOOGLE_MAPS_API_KEY,
    region: 'ua',
    timeoutMs: 1000
  },
  scanner: {
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
    defaultMaxPages: 5,
    maxConcurrency: 3,
    maxRequestRetries: 1,
    navigationTimeoutSecs: 30,
    requestHandlerTimeoutSecs: 60,
    selectorTimeoutMs: 5000
  }
}
