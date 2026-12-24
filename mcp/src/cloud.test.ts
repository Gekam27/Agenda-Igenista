/**
 * Giro completo automatico, con il codice vero dell'app e un cloud finto:
 * telefono → sync → PC (MCP) → l'AI scrive le note → sync → il telefono le vede.
 */
import 'fake-indexeddb/auto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createDexieStore, type AgendaStore } from '../../src/data/dexieStore'
import { loadDemoData } from '../../src/domain/seed'
import { createSyncEngine, SYNC_PROTOCOL, type SyncEngine } from '../../src/sync/engine'
import { FakeCloud } from '../../src/sync/fakeRemote'
import { today, addDays } from '../../src/domain/dates'
import type { Appointment, Patient } from '../../src/data/types'
import { PROTOCOL, type CloudAuth } from './cloud'
import { patientCode } from './privacy'
import { Session, type Config } from './session'
import { createServer } from './server'
import { UnlockPage } from './unlock'

const PASS = 'frase segreta di prova'
let dir: string
let phone: AgendaStore
let engine: SyncEngine
let cloud: FakeCloud
let appt: Appointment
let patient: Patient
let tokenN = 0
const auth: CloudAuth = {
  async signIn(email, password, totp) {
    if (email !== 'igienista@esempio.it' || password !== 'password-cloud' || totp !== '123456') throw new Error('Codice a 6 cifre non valido o scaduto.')
    return { remote: cloud.remote(), refreshToken: `token-${++tokenN}` }
  },
  async resume(t) {
    if (!t.startsWith('token-')) throw new Error('token')
    return { remote: cloud.remote(), refreshToken: `token-${++tokenN}` }
  },
}

beforeAll(async () => {
  phone = createDexieStore({ dbName: `cloud-${Date.now()}`, fastKdfForTests: true })
  await phone.vault.setUp(PASS)
  await loadDemoData(phone)
  cloud = new FakeCloud()
  engine = createSyncEngine(phone, { allowTestKdf: true })
  await engine.link(cloud.remote(), 'igienista@esempio.it')
  const appts = (await phone.appointments.range(addDays(today(), 1), addDays(today(), 14))).filter((a) => a.status === 'previsto')
  appt = appts[0]
  patient = (await phone.patients.get(appt.patientId))!
  dir = await mkdtemp(join(tmpdir(), 'agenda-cloud-'))
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

const config = (extra: Partial<Config> = {}): Config => ({
  source: '',
  idleMinutes: 30,
  allowTestKdf: true,
  cloud: { auth, stateFile: join(dir, 'cloud.json') },
  ...extra,
})

async function connect(s: Session) {
  const page = new UnlockPage(s, { openBrowser: false })
  const server = createServer(s, page)
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  const client = new Client({ name: 'claude-ai', version: '1' })
  await client.connect(b)
  return { client, page }
}
const text = (r: unknown) => ((r as { content: { text: string }[] }).content[0].text)

describe('giro automatico col cloud', () => {
  it('il primo collegamento chiede email, password, codice e frase (una volta sola)', async () => {
    const s = new Session(config())
    await expect(s.unlock({ passphrase: PASS })).rejects.toThrow(/email, password e codice/)
    await expect(
      s.unlock({ passphrase: PASS }, { email: 'igienista@esempio.it', password: 'password-cloud', totp: '000000' }),
    ).rejects.toThrow(/Codice/)
    await s.unlock({ passphrase: PASS }, { email: 'igienista@esempio.it', password: 'password-cloud', totp: '123456' })
    expect((await s.views()).overview()).toContain('Pazienti: 31')
    // Sul PC il token non è in chiaro.
    const saved = await readFile(join(dir, 'cloud.json'), 'utf8')
    expect(saved).not.toMatch(/token-\d/)
    expect(saved).not.toContain(patient.lastName)
  })

  it('con la frase ricordata si apre da solo, e l’AI scrive le note che arrivano sul telefono', async () => {
    const s = new Session(config({ rememberedPassphrase: PASS }))
    const { client, page } = await connect(s)
    const day = text(await client.callTool({ name: 'agenda_giorno', arguments: { data: appt.date } }))
    const code = patientCode(patient.id)
    expect(day).toContain(code)
    expect(day).toContain('sincronizzata')
    expect(day).not.toContain(patient.lastName)
    // La sincronizzazione non porta le impostazioni: la lista dei richiami lo dice.
    expect(text(await client.callTool({ name: 'richiami', arguments: {} }))).toContain('qui non è noto')

    const res = await client.callTool({
      name: 'scrivi_note_ai',
      arguments: {
        data: appt.date,
        riepilogo: 'Giornata tranquilla.',
        note: [{ paziente: code, testo: `Per ${code}: ripetere il sondaggio, portare scovolini.` }],
      },
    })
    expect(text(res)).toMatch(/2 note salvate/)
    // Il cloud vede solo testo cifrato.
    expect(JSON.stringify([...cloud.records.values()])).not.toMatch(/sondaggio|scovolini|Giornata/)

    await engine.sync(cloud.remote())
    const notes = await phone.aiNotes.byDate(appt.date)
    const prep = notes.find((n) => n.kind === 'preparazione')!
    expect(prep.appointmentId).toBe(appt.id)
    expect(prep.source).toBe('Claude')
    // Sul telefono il codice è diventato il nome.
    expect(prep.text).toContain(`${patient.firstName} ${patient.lastName}`)
    expect(notes.find((n) => n.kind === 'riepilogo')?.text).toBe('Giornata tranquilla.')

    // L'igienista la scarta: la sera dopo l'AI non la ripropone.
    await phone.aiNotes.save({ ...prep, dismissed: true })
    // Intanto la paziente nega i promemoria: il no arriva anche all'AI.
    await phone.consents.save({
      patientId: patient.id, date: appt.date, textVersion: 't', text: 't', controller: 'c', signerName: 'n', signerRole: 'paziente', signature: '',
      choices: { cura: true, foto: true, condivisione: true, promemoria: false },
    })
    await engine.sync(cloud.remote())
    s.lock()
    const again = await client.callTool({
      name: 'scrivi_note_ai',
      arguments: { data: appt.date, note: [{ paziente: code, testo: 'Altro testo' }] },
    })
    expect(text(again)).toMatch(/0 note salvate.*già scartate/)
    const card = text(await client.callTool({ name: 'scheda_paziente', arguments: { paziente: code } }))
    if (card.includes('- Richiamo:')) expect(card).toContain('NON VUOLE PROMEMORIA')
    expect((await s.views())['d'].consents).toHaveLength(1)
    await engine.sync(cloud.remote())
    expect((await phone.aiNotes.byDate(appt.date)).find((n) => n.id === prep.id)?.text).toContain('ripetere il sondaggio')
    await page.close()
  })

  it('il protocollo dichiarato al server è quello dell’app', () => {
    expect(PROTOCOL).toBe(SYNC_PROTOCOL)
  })

  it('rifiuta note per pazienti che quel giorno non ci sono o giorni lontani', async () => {
    const s = new Session(config({ rememberedPassphrase: PASS }))
    const { client, page } = await connect(s)
    const r1 = await client.callTool({
      name: 'scrivi_note_ai',
      arguments: { data: addDays(today(), 40), note: [] },
    })
    expect(r1.isError).toBe(true)
    const r2 = await client.callTool({
      name: 'scrivi_note_ai',
      arguments: { data: appt.date, note: [{ paziente: 'P-AAAAAAA', testo: 'x' }] },
    })
    expect(text(r2)).toMatch(/sconosciuto/)
    await page.close()
  })

  it('senza frase ricordata e dopo il blocco chiede di nuovo la frase (link locale)', async () => {
    const s = new Session(config())
    const { client, page } = await connect(s)
    const r = text(await client.callTool({ name: 'agenda_giorno', arguments: {} }))
    expect(r).toContain('http://127.0.0.1:')
    expect(r).toMatch(/frase segreta/)
    await page.close()
  })
})
