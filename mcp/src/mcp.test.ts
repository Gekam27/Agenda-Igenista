/**
 * Prova di compatibilità vera: il backup lo crea l'app stessa (stesso codice
 * di src/data, con i dati di esempio), poi il server MCP lo apre e lo legge.
 * Serve `npm ci` anche nella radice del repo (dexie, fake-indexeddb).
 */
import 'fake-indexeddb/auto'
import { mkdtemp, rm, writeFile, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createDexieStore } from '../../src/data/dexieStore'
import { loadDemoData } from '../../src/domain/seed'
import type { BackupFile } from '../../src/data/types'
import { decryptBackup, unlockDek, WrongSecretError } from './backup'
import { Privacy, patientCode } from './privacy'
import { Session } from './session'
import { configFromEnv, createServer } from './server'
import { UnlockPage } from './unlock'
import { Views } from './views'

const PASS = 'frase segreta di prova'
let dir: string
let backup: BackupFile
let recoveryKey: string
let names: { first: string; last: string; id: string }[]

beforeAll(async () => {
  const store = createDexieStore({ dbName: `mcp-${Date.now()}`, fastKdfForTests: true })
  ;({ recoveryKey } = await store.vault.setUp(PASS))
  await loadDemoData(store)
  names = (await store.patients.list()).map((p) => ({ first: p.firstName, last: p.lastName, id: p.id }))
  backup = await store.backup.exportAll()
  dir = await mkdtemp(join(tmpdir(), 'agenda-mcp-'))
  await writeFile(join(dir, 'vecchio.agenda'), '{"non":"valido"}')
  await utimes(join(dir, 'vecchio.agenda'), new Date(2020, 0, 1), new Date(2020, 0, 1))
  await writeFile(join(dir, 'backup-oggi.agenda'), JSON.stringify(backup))
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

function session() {
  return new Session({ source: dir, idleMinutes: 30, allowTestKdf: true })
}

describe('backup dell’app', () => {
  it('si apre con la frase segreta e con la chiave di recupero', async () => {
    const s = session()
    await s.unlock({ passphrase: PASS })
    expect(s.unlocked).toBe(true)
    const s2 = session()
    await s2.unlock({ recoveryKey })
    expect((await s2.views()).overview()).toContain('Pazienti: 31')
  })

  it('rifiuta la frase sbagliata e rallenta dopo 3 errori', async () => {
    const s = session()
    for (let i = 0; i < 3; i++) await expect(s.unlock({ passphrase: 'sbagliata sbagliata' })).rejects.toBeInstanceOf(WrongSecretError)
    expect(s.waitSeconds()).toBeGreaterThan(0)
    await expect(s.unlock({ passphrase: PASS })).rejects.toThrow(/Troppi tentativi/)
  })

  it('rifiuta parametri KDF deboli se non in modalità test', async () => {
    const s = new Session({ source: dir, idleMinutes: 30 })
    await expect(s.unlock({ passphrase: PASS })).rejects.toThrow(/Parametri di sicurezza/)
  })

  it('senza sblocco non dà dati', async () => {
    await expect(session().views()).rejects.toThrow(/bloccata/)
  })
})

describe('promemoria', () => {
  it('chi li ha negati è segnato nei richiami, e la firma non resta in memoria', async () => {
    const store = createDexieStore({ dbName: `mcp-consensi-${Date.now()}`, fastKdfForTests: true })
    await store.vault.setUp(PASS)
    for (const promemoria of [true, false]) {
      const p = await store.patients.save({ firstName: 'Ada', lastName: `Prova${promemoria}`, studioIds: [] })
      await store.visits.save({ patientId: p.id, date: '2025-01-10', notes: 'x' } as never)
      await store.consents.save({
        patientId: p.id, date: '2025-01-10', textVersion: 't', text: 'testo', controller: 'c', signerName: 'Ada', signerRole: 'paziente', signature: 'data:firma',
        choices: { cura: true, foto: true, condivisione: true, promemoria },
      })
    }
    const file = await store.backup.exportAll()
    const data = await decryptBackup(file, await unlockDek(file, { passphrase: PASS }, true))
    for (const c of data.consents) expect(c).toMatchObject({ signature: '', text: '', signerName: '' })
    const no = data.patients.find((p) => p.lastName === 'Provafalse')!
    expect(new Views(data).patientCard(patientCode(no.id))).toContain('NON VUOLE PROMEMORIA')
    const lines = new Views(data).recalls().split('\n').filter((l) => l.startsWith('- P-'))
    expect(lines).toHaveLength(2)
    expect(lines.filter((l) => l.includes('NON VUOLE PROMEMORIA'))).toHaveLength(1)
  })
})

describe('privacy', () => {
  it('in modalità anonima nessun nome, telefono o indirizzo arriva all’AI', async () => {
    const s = session()
    await s.unlock({ passphrase: PASS })
    const v = await s.views()
    const texts = [v.dayAgenda('oggi'), v.dayAgenda('domani'), v.period('ieri', 'domani'), v.recalls(), v.stats()]
    for (const n of names) texts.push(v.patientCard(patientCode(n.id), 50))
    const all = texts.join('\n')
    // Il backup porta anche le impostazioni.
    expect(all).not.toContain('qui non è noto')
    for (const n of names) {
      expect(all).not.toMatch(new RegExp(`\\b${n.last}\\b`))
      expect(all).not.toMatch(new RegExp(`\\b${n.first}\\b`))
    }
    expect(all).not.toContain('02 1234 5678')
    expect(all).toContain('P-')
    // Le avvertenze cliniche invece arrivano (servono per preparare la seduta).
    expect(all).toContain('anticoagulanti')
  })

  it('la ricerca per nome avviene in locale e restituisce il codice', async () => {
    const s = session()
    await s.unlock({ passphrase: PASS })
    const v = await s.views()
    const n = names[0]
    const out = v.searchPatients(n.last)
    expect(out).toContain(patientCode(n.id))
    expect(out).not.toContain(n.last)
    expect(v.patientCard(n.first + ' ' + n.last)).toContain(`# Scheda ${patientCode(n.id)}`)
  })

  it('la vecchia opzione per mostrare i nomi non ha più effetto', async () => {
    expect(configFromEnv({ AGENDA_BACKUP: dir, AGENDA_MOSTRA_NOMI: 'true' }, [])).not.toHaveProperty('mode')
    const s = session()
    await s.unlock({ passphrase: PASS })
    const v = await s.views()
    const n = names[0]
    const card = v.patientCard(patientCode(n.id))
    expect(card).not.toContain(n.last)
    expect(card).not.toContain('Dentista')
  })

  it('pulisce le note libere', () => {
    const p = new Privacy([{ id: '1', firstName: 'Giulia', lastName: 'Bianchi', studioIds: [], createdAt: '', updatedAt: '' }])
    const out = p.text('Viene con la madre di GIULIA, tel 333 123 4567, mail g.b@esempio.it, CF BNCGLI80A01F205X. Bianchi-ok')
    expect(out).toBe('Viene con la madre di [nome], tel [telefono], mail [email], CF [codice fiscale]. [nome]-ok')
  })

  it('il codice è stabile e diverso tra pazienti', () => {
    expect(patientCode('abc')).toBe(patientCode('abc'))
    expect(patientCode('abc')).not.toBe(patientCode('abd'))
    expect(patientCode('abc')).toMatch(/^P-[0-9A-Z]{7}$/)
  })
})

describe('server MCP', () => {
  async function connect(s: Session) {
    const page = new UnlockPage(s, { openBrowser: false })
    const server = createServer(s, page)
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(a)
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(b)
    return { client, page }
  }

  it('tutti gli strumenti sono in sola lettura, tranne le note dell’AI', async () => {
    const { client, page } = await connect(session())
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['agenda_giorno', 'agenda_periodo', 'apri_agenda', 'cerca_pazienti', 'chiudi_agenda', 'richiami', 'scheda_paziente', 'scrivi_note_ai', 'statistiche'].sort(),
    )
    for (const t of tools) expect(t.annotations?.readOnlyHint).toBe(t.name !== 'scrivi_note_ai')
    // Con il solo backup la scrittura è rifiutata con una spiegazione.
    const res = await client.callTool({ name: 'scrivi_note_ai', arguments: { data: 'domani', note: [] } })
    expect((res.content as { text: string }[])[0].text).toMatch(/serve la sincronizzazione/)
    await page.close()
  })

  it('da chiuso risponde con il link locale, e la pagina sblocca', async () => {
    const s = session()
    const { client, page } = await connect(s)
    const url = await page.url()
    const res = await client.callTool({ name: 'agenda_giorno', arguments: { data: 'domani' } })
    const text = (res.content as { text: string }[])[0].text
    expect(text).toContain('http://127.0.0.1:')
    expect(text).toContain('Non chiedere la frase segreta in chat')

    // Pagina con link sbagliato: niente.
    expect((await fetch(url.replace(/\/[^/]+$/, '/sbagliato'))).status).toBe(404)
    // Richiesta da un altro sito: rifiutata.
    const evil = await fetch(`${url}/sblocca`, {
      method: 'POST',
      headers: { Origin: 'https://cattivo.example', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ segreto: PASS }),
    })
    expect(evil.status).toBe(403)
    expect(s.unlocked).toBe(false)

    const form = await fetch(url)
    expect(form.headers.get('content-security-policy')).toContain("default-src 'none'")
    // Con no-referrer i browser mandano "Origin: null" e il modulo verrebbe rifiutato.
    expect(form.headers.get('referrer-policy')).toBe('same-origin')
    const ok = await fetch(`${url}/sblocca`, {
      method: 'POST',
      redirect: 'manual',
      // Come un browser vero: Origin della pagina stessa.
      headers: { Origin: new URL(url).origin, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ segreto: PASS, tipo: 'frase' }),
    })
    expect(ok.status).toBe(303)
    expect(s.unlocked).toBe(true)
    // La legenda codice → nome è solo nella pagina locale.
    const legend = await (await fetch(url)).text()
    expect(legend).toContain(patientCode(names[0].id))
    expect(legend).toContain(names[0].last)

    const day = await client.callTool({ name: 'statistiche', arguments: {} })
    expect((day.content as { text: string }[])[0].text).toContain('# Statistiche')

    await client.callTool({ name: 'chiudi_agenda', arguments: {} })
    expect(s.unlocked).toBe(false)
    // Dopo la chiusura il vecchio link non vale più.
    expect((await fetch(url)).status).toBe(404)
    await page.close()
  })

  it('offre le domande pronte', async () => {
    const { client, page } = await connect(session())
    const { prompts } = await client.listPrompts()
    expect(prompts.map((p) => p.name)).toContain('prepara_domani')
    await page.close()
  })
})
