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
 *   (I nomi dei pazienti non arrivano mai all'AI: la vecchia AGENDA_MOSTRA_NOMI è ignorata.)
 *   AGENDA_BLOCCO_MINUTI dopo quanti minuti senza domande si richiude (predefinito 30)
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { LockedError, Session, type Config } from './session'
import { UnlockPage } from './unlock'
import type { Views } from './views'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { buildAiNotes, MAX_NOTE, MAX_SUMMARY, MAX_NOTES } from './aiwrite'
import { supabaseAuth } from './cloud'

// Indirizzo e chiave pubblica del cloud: messi nel pacchetto al momento della build
// (da .env.production dell'app), oppure dalle variabili AGENDA_SUPABASE_URL / _KEY.
declare const __SUPABASE_URL__: string
declare const __SUPABASE_KEY__: string
const BUILT_URL = typeof __SUPABASE_URL__ === 'string' ? __SUPABASE_URL__ : ''
const BUILT_KEY = typeof __SUPABASE_KEY__ === 'string' ? __SUPABASE_KEY__ : ''

export const VERSION = '0.3.0'

export function configFromEnv(env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv.slice(2)): Config {
  const source = (env.AGENDA_BACKUP || argv[0] || '').trim()
  const minutes = Number(env.AGENDA_BLOCCO_MINUTI)
  // Claude Desktop passa i campi lasciati vuoti come testo vuoto (o non sostituito).
  const clean = (v?: string) => (v && !v.includes('${') ? v.trim() : '')
  const url = clean(env.AGENDA_SUPABASE_URL) || BUILT_URL
  const key = clean(env.AGENDA_SUPABASE_KEY) || BUILT_KEY
  const useCloud = clean(env.AGENDA_FONTE).toLowerCase() !== 'backup' && !!(url && key)
  const dir = clean(env.AGENDA_DATI) || join(homedir(), '.agenda-igienista')
  return {
    source,
    idleMinutes: Number.isFinite(minutes) && minutes >= 1 && minutes <= 480 ? Math.round(minutes) : 30,
    cloud: useCloud ? { auth: supabaseAuth(url, key), stateFile: join(dir, 'cloud.json') } : undefined,
    rememberedPassphrase: clean(env.AGENDA_FRASE) || undefined,
  }
}

const INSTRUCTIONS = `Questo server dà accesso in sola lettura all'agenda di un'igienista dentale (app "Agenda Igienista"): appuntamenti, schede pazienti, sedute, richiami, statistiche.
- Rispondi in italiano.
- Ogni risposta dice da dove vengono i dati: sincronizzazione (aggiornati) o backup (dillo se la domanda riguarda cose più recenti del backup).
- I pazienti sono sempre indicati con un codice anonimo (es. P-7K2DX4M). Usa i codici così come sono, non inventare nomi. L'igienista ha la legenda dei codici sul suo PC.
- Se l'agenda è chiusa, lo strumento risponde con un link locale: chiedi all'utente di aprirlo e scrivere lì la frase segreta. NON chiedere MAI la frase segreta o la chiave di recupero in chat.
- Non puoi modificare l'agenda. L'unica scrittura permessa è scrivi_note_ai: note di preparazione e riepilogo che l'igienista vede nell'app come "suggerite dall'AI" e può scartare. Scrivi note concrete e brevi, in italiano, usando i codici dei pazienti.
- Sono dati sanitari: non riportarli altrove senza che l'utente lo chieda.`

export function createServer(session: Session, unlockPage: UnlockPage): McpServer {
  const server = new McpServer({ name: 'agenda-igienista', version: VERSION }, { instructions: INSTRUCTIONS })
  let lastOpened = 0

  // Apre il browser al massimo una volta al minuto, per non tempestare l'utente.
  async function openPage(): Promise<string> {
    if (Date.now() - lastOpened > 60_000) {
      lastOpened = Date.now()
      return unlockPage.open()
    }
    return unlockPage.url()
  }

  async function lockedText(): Promise<string> {
    if (session.mode === 'cloud') {
      const url = await openPage()
      const linked = await session.cloudLinked()
      return [
        linked ? 'L’agenda è chiusa (i dati sono cifrati).' : 'Questo PC non è ancora collegato all’agenda sincronizzata.',
        linked
          ? `Per aprirla, l’utente deve andare su questa pagina del suo PC e scrivere lì la frase segreta: ${url}`
          : `Per collegarlo (una volta sola), l’utente deve aprire questa pagina del suo PC e inserire lì email, password e codice del cloud e la frase segreta: ${url}`,
        session.waitSeconds() ? `(Dopo troppi tentativi sbagliati bisogna aspettare ${session.waitSeconds()} secondi.)` : '',
        'Poi rifai la domanda. Non chiedere password, codici o frase segreta in chat.',
      ]
        .filter(Boolean)
        .join('\n')
    }
    const loc = await session.location()
    if (!session.config.source) {
      return 'Non è stata indicata la cartella dei backup. Nelle impostazioni dell’estensione "Agenda Igienista" scegli la cartella dove salvi i file .agenda.'
    }
    if (!loc) {
      return `Nella cartella indicata (${session.config.source}) non c’è nessun backup .agenda. Dall’app sul telefono: Impostazioni → Fai il backup adesso, poi copia il file in quella cartella.`
    }
    const url = await openPage()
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
        'Cerca pazienti per codice (es. P-7K2DX4M) o per nome detto dall’utente. Il confronto col nome avviene sul PC; il risultato mostra i codici, età, studi, ultima seduta e prossimo appuntamento.',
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
        paziente: z.string().min(2).describe('Codice paziente (es. P-7K2DX4M) o nome/cognome.'),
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
    'scrivi_note_ai',
    {
      title: 'Scrivi note suggerite nell’agenda',
      description: `Scrive nell'app dell'igienista note SUGGERITE per un giorno (di solito domani): una nota di preparazione per ciascun paziente in agenda quel giorno (indicato col codice, es. P-7K2DX4M) e, se utile, un riepilogo. L'igienista le vede nel giornale con la scritta "suggerito dall'AI" e può scartarle. Non cambia schede, sedute o appuntamenti. Riscrivere lo stesso giorno sostituisce le note precedenti. Limiti: da ieri a +14 giorni, ${MAX_NOTES} note, ${MAX_NOTE} caratteri a nota, ${MAX_SUMMARY} per il riepilogo.`,
      inputSchema: {
        data: z.string().describe('Giorno delle note: "domani" (tipico), "oggi", AAAA-MM-GG.'),
        riepilogo: z.string().max(MAX_SUMMARY).optional().describe('Riepilogo o consigli per la giornata (facoltativo).'),
        note: z
          .array(
            z.object({
              paziente: z.string().describe('Codice del paziente (es. P-7K2DX4M).'),
              testo: z.string().max(MAX_NOTE).describe('Cosa preparare / a cosa stare attenta, in poche righe.'),
            }),
          )
          .max(MAX_NOTES)
          .describe('Una nota per paziente in agenda quel giorno.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ data, riepilogo, note }) => {
      try {
        if (session.mode !== 'cloud') {
          return {
            content: [
              {
                type: 'text',
                text: 'Per scrivere note nell’app serve la sincronizzazione col cloud: con il solo backup l’agenda è in sola lettura. Riporta i suggerimenti all’utente in chat.',
              },
            ],
          }
        }
        const v = await session.views()
        const date = v.resolveDate(data)
        const client = server.server.getClientVersion()?.name ?? ''
        const source = /claude/i.test(client) ? 'Claude' : /chatgpt|codex|openai/i.test(client) ? 'ChatGPT' : client || 'la tua AI'
        const notes = buildAiNotes(await session.dataset(), {
          date,
          summary: riepilogo,
          notes: note.map((n) => ({ patient: n.paziente, text: n.testo })),
          source,
        })
        const n = await session.writeAiNotes(notes)
        return {
          content: [
            {
              type: 'text',
              text: `Fatto: ${n} note salvate per il ${date}. L’igienista le vedrà nel giornale dell’app (sezione "Suggerito da ${source}").${
                n < notes.length ? ` ${notes.length - n} non riscritte perché già scartate dall’igienista.` : ''
              }`,
            },
          ],
        }
      } catch (e) {
        if (e instanceof LockedError) return { content: [{ type: 'text', text: await lockedText() }] }
        return { content: [{ type: 'text', text: e instanceof Error ? e.message : 'Errore.' }], isError: true }
      }
    },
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
    'fine_giornata',
    'Fine giornata: prepara domani nell’app',
    'È fine giornata. 1) Guarda con agenda_giorno com’è andata oggi e cosa c’è domani; per i pazienti di domani apri scheda_paziente quando serve (andamento indici, sondaggio, note dell’ultima seduta). 2) Con scrivi_note_ai salva per DOMANI una nota per ogni paziente: cosa preparare, avvertenze cliniche, cosa ricontrollare rispetto all’ultima volta, in 2-4 righe concrete. Aggiungi un riepilogo breve e gentile: com’è andata oggi e come sarà domani. 3) Rispondimi con due righe su cosa hai scritto. Se l’agenda è chiusa, dimmelo e fermati.',
  )
  prompt(
    'riepilogo_settimana',
    'Riepilogo della settimana',
    'Fammi un riepilogo della mia settimana di lavoro usando statistiche e agenda_periodo: quanti pazienti, come sono andati gli indici, cosa è stato annullato. Tono amichevole e breve, come un resoconto da leggere la sera.',
  )
  prompt(
    'chi_richiamare',
    'Chi devo richiamare?',
    'Usa lo strumento richiami e dimmi chi devo richiamare questa settimana, dal più urgente. Per ognuno proponi un messaggio WhatsApp breve e cortese (senza dati clinici), tranne a chi non vuole promemoria: quelli elencali a parte, senza messaggio.',
  )

  return server
}
