/** Avvio del server MCP (stdio). Vedi server.ts. */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { configFromEnv, createServer } from './server'
import { Session } from './session'
import { UnlockPage } from './unlock'

async function main() {
  const config = configFromEnv()
  const session = new Session(config)
  const unlockPage = new UnlockPage(session)
  const server = createServer(session, unlockPage)
  await server.connect(new StdioServerTransport())
  const shutdown = () => {
    session.lock()
    void unlockPage.close().finally(() => process.exit(0))
  }
  process.stdin.on('close', shutdown)
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  // Log solo su stderr: stdout è riservato al protocollo MCP.
  console.error(
    `[agenda-igienista] avviato, cartella: ${config.source || '(non impostata)'}, modalità: ${config.mode}`,
  )
}

main().catch((e) => {
  console.error('[agenda-igienista] errore all’avvio:', e)
  process.exit(1)
})
