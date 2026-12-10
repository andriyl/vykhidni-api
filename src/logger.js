import pino from 'pino'
import { log as crawleeLog, Logger as CrawleeLogger } from 'crawlee'
import { config } from './config.js'

// Єдиний логер застосунку: JSON у stdout (у проді його збирає journald).
// Читабельний вивід у dev — через `npm run dev`, який пайпить у pino-pretty.
export const logger = pino({ level: config.log.level })

// Crawlee має власний логер (@apify/log) з текстовим виводом.
// Перенаправляємо його в pino, щоб усі логи йшли одним потоком.
const crawleeLogger = logger.child({ module: 'crawlee' })
const CRAWLEE_LEVELS = {
  1: 'error',
  2: 'warn',
  3: 'warn',
  4: 'info',
  5: 'debug',
  6: 'trace'
}

class PinoCrawleeLogger extends CrawleeLogger {
  _log (level, message, data, exception, { prefix } = {}) {
    const method = CRAWLEE_LEVELS[level] || 'info'
    crawleeLogger[method]({ ...(prefix && { prefix }), ...data, err: exception }, message)
  }
}

// Фільтрацію за рівнем робить pino, тому crawlee віддає все від DEBUG.
crawleeLog.setOptions({
  logger: new PinoCrawleeLogger(),
  level: crawleeLog.LEVELS.DEBUG
})
