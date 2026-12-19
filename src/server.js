import Fastify from 'fastify'
import fastifyCors from '@fastify/cors'
import fastifyWebsocket from '@fastify/websocket'
import { scanSites } from './scanner/scanner.js'
import siteConfigRoutes from './routes/sites-config.js'
import eventRoutes from './routes/events.js'
import providerRoutes from './routes/providers.js'
import locationRoutes from './routes/locations.js'
import { addLogClient, broadcastLog } from './utils.js'
import { config } from './config.js'
import { logger } from './logger.js'

const { server: { port, host, corsOrigins }} = config
const fastify = Fastify({ loggerInstance: logger })

await fastify.register(fastifyCors, {
  origin: corsOrigins,
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS']
})

await fastify.register(fastifyWebsocket)
fastify.register(eventRoutes)
fastify.register(siteConfigRoutes)
fastify.register(providerRoutes)
fastify.register(locationRoutes)

fastify.get('/logs', { websocket: true }, (socket, req) => {
  addLogClient({ socket, req })
})

async function runScan (reply, request) {
  try {
    const siteId = request?.query?.siteId || request?.body?.siteId
    broadcastLog(
      siteId ? `🕷️ Запускаємо скан сайту #${siteId}...` : '🕷️ Запускаємо скан сайтів...'
    )
    const total = await scanSites({ siteId })
    broadcastLog(`🎉 Скан завершено. Нових подій: ${total}`)
    return { scanned: total }
  } catch (err) {
    fastify.log.error(err)
    broadcastLog(`🔥 Помилка скану: ${err.message}`)
    return reply.code(500).send({ error: err.message })
  }
}

fastify.post('/scan', async (request, reply) => runScan(reply, request))
fastify.listen({ port, host })
