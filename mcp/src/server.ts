/**
 * Server MCP dell'Agenda Igienista: collega l'agenda alla tua AI
 * (Claude Desktop o un altro client MCP), in SOLA LETTURA.
 *
 * Gira sul tuo PC e parla con l'AI via stdio. Legge l'ultimo backup cifrato
 * ".agenda" da una cartella; lo sblocchi da una pagina locale nel browser,
 * così la frase segreta non passa mai dall'AI.
 *
 * Configurazione (variabili d'ambiente, le imposta Claude Desktop):
 *   AGENDA_BACKUP        cartella dei backup (o un file .agenda)
 *   AGENDA_MOSTRA_NOMI   "true" per far vedere all'AI nome e cognome (predefinito: no, codici anonimi)
 *   AGENDA_BLOCCO_MINUTI dopo quanti minuti senza domande si richiude (predefinito 30)
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { LockedError, Session, type Config } from './session'
import { UnlockPage } from './unlock'
import type { Views } from './views'

export const VERSION = '0.1.0'

export function configFromEnv(env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv.slice(2)): Config {
  const source = (env.AGENDA_BACKUP || argv[0] || '').trim()
  const names = /^(1|true|si|sì|yes)$/i.test((env.AGENDA_MOSTRA_NOMI ?? '').trim())
  const minutes = Number(env.AGENDA_BLOCCO_MINUTI)
  return {
    source,
    mode: names ? 'nomi' : 'anonima',
    idleMinutes: Number.isFinite(minutes) && minutes >= 1 && minutes <= 480 ? Math.round(minutes) : 30,
  }
}

const INSTRUCTIONS = `Questo server dà accesso in sola lettura all'agenda di un'igienista dentale (app "Agenda Igienista"): appuntamenti, schede pazienti, sedute, richiami, statistiche.
- Rispondi in italiano.
- I dati vengono dall'ultimo backup copiato sul PC: dillo se la domanda riguarda cose più recenti della data del backup.
- In modalità anonima i pazienti sono indicati con un codice (es. P-7K2DX). Usa i codici così come sono, non inventare nomi. L'igienista ha la legenda dei codici sul suo PC.
- Se l'agenda è chiusa, lo strumento risponde con un link locale: chiedi all'utente di aprirlo e scrivere lì la frase segreta. NON chiedere MAI la frase segreta o la chiave di recupero in chat.
- Non puoi modificare l'agenda: per cambiare qualcosa l'igienista usa l'app sul telefono.
- Sono dati sanitari: non riportarli altrove senza che l'utente lo chieda.`

export function createServer(session: Session, unlockPage: UnlockPage): McpServer {
  const server = new McpServer({ name: 'agenda-igienista', version: VERSION }, { instructions: INSTRUCTIONS })
  let lastOpened = 0

  async function lockedText(): Promise<string> {
    const loc = await session.location()
    if (!session.config.source) {
      return 'Non è stata indicata la cartella dei backup. Nelle impostazioni dell’estensione "Agenda Igienista" scegli la cartella dove salvi i file .agenda.'
    }
    if (!loc) {
      return `Nella cartella indicata (${session.config.source}) non c’è nessun backup .agenda. Dall’app sul telefono: Impostazioni → Fai il backup adesso, poi copia il file in quella cartella.`
    }
    // Apre il browser al massimo una volta al minuto, per non tempestare l'utente.
    let url: string
    if (Date.now() - lastOpened > 60_000) {
      url = await unlockPage.open()
      lastOpened = Date.now()
    } else url = await unlockPage.url()
    const wait = session.waitSeconds()
    return [
      'L’agenda è chiusa (i dati sono cifrati).',
      `Per aprirla, l’utente deve andare su questa pagina del suo PC e scrivere lì la frase segreta: ${url}`,
      wait ? `(Dopo troppi tentativi sbagliati bisogna aspettare ${wait} secondi.)` : '',
      'Poi rifai la domanda. Non chiedere la frase segreta in chat.',
    ]
      .filter(Boolean)
      .join('\n')
  }

  type Result = { content: { type: 'text'; text: string }[]; isError?: boolean }
  async function run(fn: (v: Views) => string): Promise<Result> {
    try {
      const v = await session.views()
      return { content: [{ type: 'text', text: fn(v) }] }
    } catch (e) {
      if (e instanceof LockedError) return { content: [{ type: 'text', text: await lockedText() }] }
      return { content: [{ type: 'text', text: e instanceof Error ? e.message : 'Errore.' }], isError: true }
    }
  }

  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  const data = z
    .string()
    .optional()
    .describe('Giorno: "oggi" (predefinito), "domani", "ieri", AAAA-MM-GG oppure GG/MM/AAAA.')
  const studio = z.string().optional().describe('Nome (o parte del nome) di uno studio, per filtrare.')

  server.registerTool(
    'apri_agenda',
    {
      title: 'Apri l’agenda',
      description:
        'Controlla se l’agenda è collegata e aperta. Se è chiusa, apre sul PC la pagina dove l’utente scrive la frase segreta e ne restituisce il link. Se è aperta, dà un riepilogo (studi, numero di pazienti, data del backup).',
      annotations: readOnly,
    },
    async () => {
      if (!session.unlocked) return { content: [{ type: 'text', text: await lockedText() }] }
      return run((v) => v.overview())
    },
  )

  server.registerTool(
    'agenda_giorno',
    {
      title: 'Agenda di un giorno',
      description:
        'Il "giornale" di una giornata: appuntamenti per studio con orario, tipo di seduta, avvertenze (allergie, anamnesi), cosa preparare e il riassunto dell’ultima seduta di ogni paziente.',
      inputSchema: { data, studio },
      annotations: readOnly,
    },
    async ({ data, studio }) => run((v) => v.dayAgenda(data, studio)),
  )

  server.registerTool(
    'agenda_periodo',
    {
      title: 'Agenda di un periodo',
      description: 'Elenco compatto degli appuntamenti tra due date (massimo 3 mesi), per esempio la settimana prossima.',
      inputSchema: {
        dal: z.string().describe('Data iniziale (oggi, domani, AAAA-MM-GG, GG/MM/AAAA).'),
        al: z.string().describe('Data finale, inclusa.'),
        studio,
      },
      annotations: readOnly,
    },
    async ({ dal, al, studio }) => run((v) => v.period(dal, al, studio)),
  )

  server.registerTool(
    'cerca_pazienti',
    {
      title: 'Cerca pazienti',
      description:
        'Cerca pazienti per codice (es. P-7K2DX) o per nome detto dall’utente. Il confronto col nome avviene sul PC; il risultato mostra i codici, età, studi, ultima seduta e prossimo appuntamento.',
      inputSchema: { testo: z.string().min(2).describe('Codice paziente o nome/cognome.') },
      annotations: readOnly,
    },
    async ({ testo }) => run((v) => v.searchPatients(testo)),
  )

  server.registerTool(
    'scheda_paziente',
    {
      title: 'Scheda paziente',
      description:
        'Scheda clinica di un paziente: età, studi, allergie e anamnesi, richiamo, andamento di placca e sanguinamento, sondaggio parodontale (con confronto col precedente) e le ultime sedute con le note.',
      inputSchema: {
        paziente: z.string().min(2).describe('Codice paziente (es. P-7K2DX) o nome/cognome.'),
        sedute: z.number().int().min(1).max(50).optional().describe('Quante sedute mostrare (predefinito 10).'),
      },
      annotations: readOnly,
    },
    async ({ paziente, sedute }) => run((v) => v.patientCard(paziente, sedute ?? 10)),
  )

  server.registerTool(
    'richiami',
    {
      title: 'Pazienti da richiamare',
      description:
        'Lista richiami: pazienti con l’igiene in scadenza (fino a 4 settimane avanti) o in ritardo, con stato (da contattare, contattato) e ultima seduta.',
      inputSchema: {
        studio,
        includi_prenotati: z.boolean().optional().describe('Mostra anche chi ha già un appuntamento.'),
      },
      annotations: readOnly,
    },
    async ({ studio, includi_prenotati }) => run((v) => v.recalls(studio, includi_prenotati)),
  )

  server.registerTool(
    'statistiche',
    {
      title: 'Statistiche',
      description:
        'Numeri di un periodo (predefinito: questa settimana): appuntamenti fatti/annullati/non presentati, sedute, nuovi pazienti, medie di placca e sanguinamento, divisione per studio e per tipo di seduta.',
      inputSchema: {
        dal: z.string().optional().describe('Data iniziale (predefinito: lunedì di questa settimana).'),
        al: z.string().optional().describe('Data finale inclusa (predefinito: 6 giorni dopo).'),
      },
      annotations: readOnly,
    },
    async ({ dal, al }) => run((v) => v.stats(dal, al)),
  )

  server.registerTool(
    'chiudi_agenda',
    {
      title: 'Chiudi l’agenda',
      description: 'Richiude subito l’agenda: dimentica la chiave dalla memoria. Per riaprirla serve di nuovo la frase segreta.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      session.lock()
      return { content: [{ type: 'text', text: 'Agenda chiusa.' }] }
    },
  )

  // Domande pronte (in Claude Desktop compaiono nel menu "+").
  const prompt = (name: string, title: string, text: string) =>
    server.registerPrompt(name, { title, description: title }, () => ({
      messages: [{ role: 'user', content: { type: 'text', text } }],
    }))
  prompt(
    'prepara_domani',
    'Prepara la giornata di domani',
    'Guarda la mia agenda di domani con lo strumento agenda_giorno e preparami una scaletta: per ogni paziente cosa preparare, le avvertenze cliniche e cosa controllare rispetto all’ultima seduta. Chiudi con una lista unica delle cose da mettere in borsa.',
  )
  prompt(
    'riepilogo_settimana',
    'Riepilogo della settimana',
    'Fammi un riepilogo della mia settimana di lavoro usando statistiche e agenda_periodo: quanti pazienti, come sono andati gli indici, cosa è stato annullato. Tono amichevole e breve, come un resoconto da leggere la sera.',
  )
  prompt(
    'chi_richiamare',
    'Chi devo richiamare?',
    'Usa lo strumento richiami e dimmi chi devo richiamare questa settimana, dal più urgente. Per ognuno proponi un messaggio WhatsApp breve e cortese (senza dati clinici).',
  )

  return server
}
