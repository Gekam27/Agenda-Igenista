// @vitest-environment node
/**
 * In poltrona v2, Fase 2 — persistenza reale delle sedute (Dexie v8 su fake-indexeddb, cassaforte vera con
 * Argon2id leggero). Dati inventati.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KNOWS_NOTES, LOCAL_ONLY_TABLES, createDexieStore, type AgendaStore } from '../../data/dexieStore'
import { LockedError } from '../../data/crypto/vault'
import { isQuotaError } from '../../data/chairLocal'
import { openChairPersistence, LocalChairDraftRepository, type ChairPersistence } from './persistence'
import { draftRepositoryContract } from './testing/draftContract'
import { ChairError, type DictationResult } from './types'
import { activeSegments, joinedText, notesForVisit, personalText, type ChairSession } from './session'

const PASS = 'frase segreta di prova'
let n = 0
async function newStore(dbName = `chair-p2-${Date.now()}-${n++}`) {
  const store = createDexieStore({ dbName, fastKdfForTests: true })
  await store.vault.setUp(PASS)
  return { store, dbName }
}
/** "Ricarica la pagina": chiude il database e lo riapre con un nuovo store, poi sblocca. */
async function reload(old: AgendaStore, dbName: string) {
  old.db.close()
  const store = createDexieStore({ dbName, fastKdfForTests: true })
  await store.vault.unlock(PASS)
  return store
}
async function patient(store: AgendaStore, firstName = 'Lia', lastName = 'Prova', id?: string) {
  return store.patients.save({ ...(id ? { id } : {}), firstName, lastName, studioIds: [] })
}
const quota = () => Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' })
const strip = (s: ChairSession | undefined) => JSON.parse(JSON.stringify(s)) as unknown

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Fase 2: persistenza delle sedute', () => {
  it('cifrata a riposo: in chiaro solo id, paziente, stato, date e owner', async () => {
    const { store } = await newStore()
    const p = await patient(store)
    const cp = await openChairPersistence(store)
    const ref = { visitId: 'v1', patientId: p.id }
    await cp.manager.start('v1', p.id)
    await cp.manager.segments.add(ref, { text: 'Sanguinamento al sondaggio 16', source: 'tastiera' })
    await cp.manager.segments.add(ref, { text: 'MARCATORE-PERSONALE chiamare il fornitore', source: 'tastiera', visibility: 'personale' })
    await cp.drafts.save(ref, { status: 'bozza', payload: { testo: 'Bozza con Sanguinamento' } })
    const dump = JSON.stringify({ s: await store.db.chairSessions.toArray(), d: await store.db.chairDrafts.toArray(), n: await store.db.chairNotes.toArray() })
    for (const secret of ['Sanguinamento', 'MARCATORE', 'fornitore', 'Bozza']) expect(dump).not.toContain(secret)
    const [row] = await store.db.chairSessions.toArray()
    expect(Object.keys(row).sort()).toEqual(['createdAt', 'id', 'noteVer', 'owner', 'patientId', 'payload', 'rev', 'status', 'updatedAt'])
    // La copia per backup e sincronizzazione: in chiaro solo ciò che è in chiaro anche nella visita.
    const [copy] = await store.db.chairNotes.toArray()
    expect(Object.keys(copy).sort()).toEqual(['anc', 'createdAt', 'date', 'id', 'patientId', 'payload', 'updatedAt', 'ver', 'verAt'])
    expect(copy.payload).toMatch(/^v1\./)
    expect(row.payload).toMatch(/^v1\./)
    expect(row.owner).toBe(await store.chairLocal.owner())
    const [draft] = await store.db.chairDrafts.toArray()
    expect(Object.keys(draft).sort()).toEqual(['createdAt', 'head', 'id', 'owner', 'patientId', 'payload', 'status', 'version', 'visitId'])
  })

  it('autosalvataggio a ogni comando e ricarica: stato identico (pile annulla/ripristina, pausa, cestino, visibilità)', async () => {
    const { store, dbName } = await newStore()
    const p = await patient(store)
    const t = { now: 1_000 }
    const cp = await openChairPersistence(store, { now: () => (t.now += 10) })
    const m = cp.manager
    const ref = { visitId: 'v-reload', patientId: p.id }
    await m.start(ref.visitId, ref.patientId)
    const a = await m.segments.add(ref, { id: 'a', text: 'Placca interprossimale', source: 'tastiera' })
    await m.segments.add(ref, { id: 'b', text: 'Tartaro linguale incisivi', source: 'tastiera' })
    await m.segments.add(ref, { id: 'c', text: 'ricordarsi la sonda', source: 'tastiera', visibility: 'personale' })
    await m.segments.update(ref, a.id, 'Placca interprossimale abbondante')
    await m.segments.reorder(ref, ['b', 'a', 'c'])
    await m.segments.setVisibility(ref, 'b', 'personale')
    await m.segments.remove(ref, 'c')
    await m.undo(ref) // c torna
    await m.undo(ref) // b torna clinico
    await m.pause(ref)
    // Dopo ogni comando il repository ha lo stesso stato del manager.
    const before = await m.get(ref.visitId)
    expect(strip(await store.chairLocal.getSession(ref.visitId).then((r) => r?.data as ChairSession))).toEqual(strip(before))
    expect(before!.redo.length).toBe(2)
    expect(before!.status).toBe('in-pausa')

    // Chiusura accidentale: nuovo store sullo stesso database.
    const store2 = await reload(store, dbName)
    const cp2 = await openChairPersistence(store2, { now: () => (t.now += 10) })
    const after = await cp2.manager.recover(ref)
    expect(strip(after)).toEqual(strip(before))
    expect((await cp2.manager.unfinished()).map((u) => [u.visitId, u.status, u.segmentCount])).toEqual([[ref.visitId, 'in-pausa', 3]])
    // Le pile funzionano dopo la ricarica.
    await cp2.manager.redo(ref)
    expect((await cp2.manager.get(ref.visitId))!.segments.find((s) => s.id === 'b')!.visibility).toBe('personale')
    await cp2.manager.undo(ref)
    await cp2.manager.resume(ref)
    expect(joinedText((await cp2.manager.get(ref.visitId))!)).toBe('Tartaro linguale incisivi\nPlacca interprossimale abbondante')
    expect(personalText((await cp2.manager.get(ref.visitId))!)).toBe('ricordarsi la sonda')
    // La versione precedente resta nella cronologia anche dopo la ricarica.
    const segA = (await cp2.manager.get(ref.visitId))!.segments.find((s) => s.id === 'a')!
    expect(segA.versions.map((v) => v.text)).toEqual(['Placca interprossimale', 'Placca interprossimale abbondante'])
  })

  it('normalizeSession al caricamento: seduta della Fase 1 senza visibilità → clinica; seduta danneggiata → segnalata, mai cancellata', async () => {
    const { store } = await newStore()
    const p = await patient(store)
    const cp = await openChairPersistence(store)
    const seg = { id: 's', visitId: 'old', patientId: p.id, seq: 0, source: 'tastiera', processing: 'sconosciuto', rawText: 'Gengive arrossate', text: 'Gengive arrossate', incomplete: false, versions: [{ text: 'Gengive arrossate', source: 'tastiera', processing: 'sconosciuto', at: 1, reason: 'creato' }], createdAt: 1, updatedAt: 1, deleted: false }
    const legacy = { visitId: 'old', patientId: p.id, status: 'attiva', segments: [seg], undo: [], redo: [], createdAt: 1, updatedAt: 1 }
    await store.chairLocal.putSession({ visitId: 'old', patientId: p.id, status: 'attiva', createdAt: 1, updatedAt: 1, data: legacy })
    const s = await cp.manager.get('old')
    expect(s!.schema).toBe(2)
    expect(notesForVisit(s!)).toBe('Gengive arrossate')
    // Danneggiata: get lancia, list la conta come illeggibile e la lascia dov'è.
    await store.chairLocal.putSession({ visitId: 'rotta', patientId: p.id, status: 'attiva', createdAt: 2, updatedAt: 2, data: { visitId: 'rotta' } })
    await expect(cp.manager.get('rotta')).rejects.toThrow()
    expect((await cp.manager.list()).map((x) => x.visitId)).toEqual(['old'])
    expect(cp.unreadable()).toBe(1)
    expect(await store.db.chairSessions.get('rotta')).toBeDefined()
    // Solo una scelta esplicita la cancella.
    await cp.manager.deleteSession({ visitId: 'rotta', patientId: p.id })
    expect(await store.db.chairSessions.get('rotta')).toBeUndefined()
  })

  describe('spazio insufficiente', () => {
    it('il comando rifiuta con spazio-insufficiente, lo stato nuovo resta in memoria e si salva al comando successivo', async () => {
      const { store, dbName } = await newStore()
      const p = await patient(store)
      const cp = await openChairPersistence(store)
      const m = cp.manager
      const ref = { visitId: 'vq', patientId: p.id }
      await m.start(ref.visitId, ref.patientId)
      await m.segments.add(ref, { id: '1', text: 'primo appunto', source: 'tastiera' })
      const states: [string, boolean][] = []
      m.onSaveState((v, pnd) => states.push([v, pnd]))
      const seen: number[] = []
      m.subscribe(ref.visitId, (s) => seen.push(activeSegments(s).length))
      // Quota piena sulla tabella (dentro la transazione Dexie).
      const put = vi.spyOn(store.db.chairSessions, 'put').mockRejectedValue(quota())
      const err = await m.segments.add(ref, { id: '2', text: 'secondo appunto da non perdere', source: 'tastiera' }).catch((e) => e)
      expect(err).toBeInstanceOf(ChairError)
      expect(err.code).toBe('spazio-insufficiente')
      expect(m.hasPendingSave(ref.visitId)).toBe(true)
      expect(m.pendingSaves()).toEqual([ref.visitId])
      expect(states).toEqual([[ref.visitId, true]])
      expect(seen).toEqual([2]) // la UI vede il nuovo stato
      expect(activeSegments((await m.get(ref.visitId))!).map((s) => s.text)).toEqual(['primo appunto', 'secondo appunto da non perdere'])
      expect((await m.unfinished())[0].pendingSave).toBe(true)
      // Ancora pieno: anche il comando successivo resta in memoria, con entrambe le modifiche.
      await expect(m.segments.add(ref, { id: '3', text: 'terzo', source: 'tastiera' })).rejects.toMatchObject({ code: 'spazio-insufficiente' })
      expect((await m.retryPending()).failed).toEqual([{ visitId: ref.visitId, code: 'spazio-insufficiente' }])
      // Spazio liberato: un comando senza effetto (pausa due volte) ritenta il salvataggio.
      put.mockRestore()
      await m.pause(ref)
      expect(m.hasPendingSave(ref.visitId)).toBe(false)
      expect(states.at(-1)).toEqual([ref.visitId, false])
      const store2 = await reload(store, dbName)
      const cp2 = await openChairPersistence(store2)
      const s2 = (await cp2.manager.get(ref.visitId))!
      expect(activeSegments(s2).map((s) => s.text)).toEqual(['primo appunto', 'secondo appunto da non perdere', 'terzo'])
      expect(s2.status).toBe('in-pausa')
    })

    it('retryPending salva dopo lo spazio liberato; la quota dentro una transazione abortita è riconosciuta', async () => {
      const { store } = await newStore()
      const p = await patient(store)
      const cp = await openChairPersistence(store)
      const m = cp.manager
      const ref = { visitId: 'vr', patientId: p.id }
      const spy = vi.spyOn(store.chairLocal, 'putSession').mockRejectedValue(Object.assign(new Error('Transaction aborted'), { name: 'AbortError', inner: quota() }))
      await expect(m.start(ref.visitId, ref.patientId)).rejects.toMatchObject({ code: 'spazio-insufficiente' })
      expect((await m.get(ref.visitId))?.visitId).toBe(ref.visitId) // creata in memoria
      await expect(m.segments.add(ref, { id: 'x', text: 'appunto', source: 'tastiera' })).rejects.toMatchObject({ code: 'spazio-insufficiente' })
      spy.mockRestore()
      expect(await m.retryPending()).toEqual({ saved: [ref.visitId], failed: [] })
      expect(await store.chairLocal.getSession(ref.visitId)).toBeDefined()
      expect(isQuotaError({ name: 'AbortError', failures: [{ name: 'QuotaExceededError' }] })).toBe(true)
      expect(isQuotaError(new Error('boh'))).toBe(false)
    })

    it('dettatura con spazio pieno: rifiuto con il testo, nessun appunto in memoria, nessun doppione quando si ripropone', async () => {
      const { store } = await newStore()
      const p = await patient(store)
      const cp = await openChairPersistence(store)
      const m = cp.manager
      const ref = { visitId: 'vd', patientId: p.id }
      await m.start(ref.visitId, ref.patientId)
      const runId = m.beginDictationSync(ref.visitId, ref.patientId, { visibility: 'personale' })
      const spy = vi.spyOn(store.db.chairSessions, 'put').mockRejectedValue(quota())
      const r: DictationResult = { text: 'dettato con disco pieno', engine: 'webspeech-local', processing: 'dichiarato-dal-browser', incomplete: false, runId, at: 5 }
      const out = await m.deliverDictation(r)
      expect(out).toMatchObject({ ok: false, code: 'spazio-insufficiente', text: 'dettato con disco pieno', visibility: 'personale' })
      expect(m.hasPendingSave(ref.visitId)).toBe(false)
      expect(activeSegments((await m.get(ref.visitId))!)).toEqual([])
      spy.mockRestore()
      if (out.ok) throw new Error('atteso un rifiuto')
      await m.segments.add(ref, { text: out.text, source: 'tastiera', visibility: out.visibility })
      const s = (await m.get(ref.visitId))!
      expect(activeSegments(s).map((x) => [x.text, x.visibility])).toEqual([['dettato con disco pieno', 'personale']])
    })
  })

  describe('cassaforte bloccata', () => {
    it('niente si legge né si scrive da bloccata; lo stato in sospeso si salva dopo lo sblocco', async () => {
      const { store } = await newStore()
      const p = await patient(store)
      const cp = await openChairPersistence(store)
      const m = cp.manager
      const ref = { visitId: 'vl', patientId: p.id }
      await m.start(ref.visitId, ref.patientId)
      await m.segments.add(ref, { id: '1', text: 'prima del blocco', source: 'tastiera' })
      // Uno stato in sospeso (spazio pieno) e poi il blocco.
      const spy = vi.spyOn(store.db.chairSessions, 'put').mockRejectedValue(quota())
      await expect(m.segments.add(ref, { id: '2', text: 'in sospeso', source: 'tastiera' })).rejects.toMatchObject({ code: 'spazio-insufficiente' })
      spy.mockRestore()
      store.vault.lock()
      await expect(store.chairLocal.listSessions()).rejects.toBeInstanceOf(LockedError)
      await expect(store.chairLocal.getSession(ref.visitId)).rejects.toBeInstanceOf(LockedError)
      await expect(openChairPersistence(store)).rejects.toBeInstanceOf(LockedError)
      const r = await m.retryPending()
      expect(r.failed).toEqual([{ visitId: ref.visitId, code: 'errore-salvataggio' }])
      expect(m.hasPendingSave(ref.visitId)).toBe(true)
      // Senza stato in sospeso una seduta non si legge da bloccata.
      await expect(m.get('altra')).rejects.toBeInstanceOf(LockedError)
      await store.vault.unlock(PASS)
      expect((await m.retryPending()).saved).toEqual([ref.visitId])
      const saved = (await store.chairLocal.getSession(ref.visitId))!.data as ChairSession
      expect(activeSegments(saved).map((s) => s.text)).toEqual(['prima del blocco', 'in sospeso'])
    })
  })

  describe('isolamento', () => {
    it('owner: righe di un’altra agenda invisibili e cancellate dalla pulizia; riga con owner in chiaro falsificato illeggibile', async () => {
      const { store } = await newStore()
      const p = await patient(store)
      const cp = await openChairPersistence(store)
      await cp.manager.start('mia', p.id)
      await cp.manager.segments.add({ visitId: 'mia', patientId: p.id }, { text: 'mio appunto', source: 'tastiera' })
      const mine = (await store.db.chairSessions.get('mia'))!
      await store.db.chairSessions.put({ ...mine, id: 'straniera', owner: 'vault:altra' })
      await store.db.chairDrafts.put({ id: 'd-x', visitId: 'straniera', patientId: p.id, version: 1, status: 'bozza', createdAt: 1, owner: 'vault:altra', head: 1, payload: 'v1.x' })
      expect(await store.chairLocal.getSession('straniera')).toBeUndefined()
      expect((await cp.manager.list()).map((s) => s.visitId)).toEqual(['mia']) // list esegue la pulizia
      expect(await store.db.chairSessions.get('straniera')).toBeUndefined()
      expect(await store.db.chairDrafts.get('d-x')).toBeUndefined()
      // Riga copiata con l'owner giusto ma payload di un'altra riga (AAD diversa): illeggibile, mai mostrata.
      await store.db.chairSessions.put({ ...mine, id: 'copiata' })
      await expect(store.chairLocal.getSession('copiata')).rejects.toThrow()
      expect((await store.chairLocal.listSessions()).unreadable).toBe(1)
    })

    it('omonimi: stesse generalità, sedute e bozze separate solo per id; il paziente sbagliato è rifiutato', async () => {
      const { store } = await newStore()
      const a = await patient(store, 'Maria', 'Rossi')
      const b = await patient(store, 'Maria', 'Rossi')
      const cp = await openChairPersistence(store)
      const m = cp.manager
      await m.start('va', a.id)
      await m.start('vb', b.id)
      await m.segments.add({ visitId: 'va', patientId: a.id }, { text: 'appunto di A', source: 'tastiera' })
      await m.segments.add({ visitId: 'vb', patientId: b.id }, { text: 'appunto di B', source: 'tastiera' })
      await expect(m.segments.add({ visitId: 'va', patientId: b.id }, { text: 'sbagliato', source: 'tastiera' })).rejects.toMatchObject({ code: 'paziente-diverso' })
      await expect(m.start('va', b.id)).rejects.toMatchObject({ code: 'paziente-diverso' })
      await expect(m.recover({ visitId: 'va', patientId: b.id })).rejects.toMatchObject({ code: 'paziente-diverso' })
      await cp.drafts.save({ visitId: 'va', patientId: a.id }, { status: 'bozza', payload: 1 })
      await expect(cp.drafts.list({ visitId: 'va', patientId: b.id })).rejects.toMatchObject({ code: 'paziente-diverso' })
      expect(joinedText((await m.get('va'))!)).toBe('appunto di A')
      expect(joinedText((await m.get('vb'))!)).toBe('appunto di B')
      // Cancellare uno dei due omonimi tocca solo le sue sedute.
      await store.patients.remove(a.id)
      expect(await m.get('va')).toBeUndefined()
      expect(joinedText((await m.get('vb'))!)).toBe('appunto di B')
    })

    it('una seduta per un paziente inesistente non si salva (seduta-inesistente) e non resta in sospeso', async () => {
      const { store } = await newStore()
      const cp = await openChairPersistence(store)
      await expect(cp.manager.start('v', 'fantasma')).rejects.toMatchObject({ code: 'seduta-inesistente' })
      expect(cp.manager.hasPendingSave('v')).toBe(false)
      expect(await store.chairLocal.count()).toEqual({ sessions: 0, drafts: 0 })
    })
  })

  it('50 appunti × 20 sedute persistiti e ricaricati', async () => {
    const { store, dbName } = await newStore()
    const pts = []
    for (let i = 0; i < 20; i++) pts.push(await patient(store, `P${i}`, 'Volume'))
    let clock = Date.UTC(2026, 11, 1)
    const cp = await openChairPersistence(store, { now: () => (clock += 1000) })
    for (let i = 0; i < 20; i++) {
      const ref = { visitId: `vol-${i}`, patientId: pts[i].id }
      await cp.manager.start(ref.visitId, ref.patientId)
      for (let j = 0; j < 50; j++) {
        await cp.manager.segments.add(ref, { id: `s${j}`, text: `seduta ${i} appunto ${j} indice di placca ${j}%`, source: 'tastiera', visibility: j % 10 === 9 ? 'personale' : 'clinico' })
      }
    }
    const store2 = await reload(store, dbName)
    const cp2 = await openChairPersistence(store2, { now: () => clock })
    const un = await cp2.manager.unfinished()
    expect(un.length).toBe(20)
    expect(un.every((u) => u.segmentCount === 50 && u.clinicalCount === 45 && u.personalCount === 5)).toBe(true)
    for (let i = 0; i < 20; i++) {
      const s = (await cp2.manager.get(`vol-${i}`))!
      expect(s.patientId).toBe(pts[i].id)
      expect(activeSegments(s)[49].text).toBe(`seduta ${i} appunto 49 indice di placca 49%`)
      expect(s.undo.length).toBe(50)
      expect(notesForVisit(s)).not.toContain('appunto 9 ')
    }
  }, 60_000)

  it('sedute incompiute: età, promemoria a 7 e 30 giorni, chiuse escluse, mai cancellate da sole; discard e deleteSession', async () => {
    const { store } = await newStore()
    const p = await patient(store)
    const DAY = 86_400_000
    const clock = { t: Date.UTC(2026, 10, 1) }
    const cp = await openChairPersistence(store, { now: () => clock.t })
    const m = cp.manager
    const refs = ['old', 'mid', 'new', 'closed'].map((v) => ({ visitId: v, patientId: p.id }))
    await m.start('old', p.id)
    await m.segments.add(refs[0], { text: 'vecchio', source: 'tastiera' })
    clock.t += 22 * DAY
    await m.start('mid', p.id)
    clock.t += 7 * DAY
    await m.start('new', p.id)
    await m.start('closed', p.id)
    await m.close(refs[3])
    clock.t += 2 * DAY
    const un = await m.unfinished()
    expect(un.map((u) => [u.visitId, u.ageDays, u.reminder])).toEqual([
      ['new', 2, 'nessuno'],
      ['mid', 9, 'avviso'],
      ['old', 31, 'proposta-eliminazione'],
    ])
    // Discard: appunti nel cestino, seduta chiusa, ancora presente.
    const d = await m.discard(refs[0])
    expect(d.status).toBe('chiusa')
    expect(activeSegments(d)).toEqual([])
    expect(d.segments.length).toBe(1)
    expect((await m.unfinished()).map((u) => u.visitId)).toEqual(['new', 'mid'])
    expect((await m.discard(refs[0])).status).toBe('chiusa') // doppia pressione: nessun effetto
    // deleteSession: definitiva, con le bozze.
    await cp.drafts.save(refs[1], { status: 'bozza', payload: { x: 1 } })
    await expect(m.deleteSession({ visitId: 'mid', patientId: 'altro' })).rejects.toMatchObject({ code: 'paziente-diverso' })
    await m.deleteSession(refs[1])
    expect(await m.get('mid')).toBeUndefined()
    expect(await cp.drafts.list(refs[1])).toEqual([])
    await m.deleteSession(refs[1]) // nessun effetto
  })

  describe('cancellazione coerente', () => {
    async function withSession() {
      const { store, dbName } = await newStore()
      const p = await patient(store)
      const q = await patient(store, 'Altro', 'Paziente')
      const cp = await openChairPersistence(store)
      const visit = await store.visits.save({ patientId: p.id, date: '2026-12-20', notes: '' })
      const ref = { visitId: visit.id, patientId: p.id }
      const visitQ = await store.visits.save({ patientId: q.id, date: '2026-12-20', notes: '' })
      const refQ = { visitId: visitQ.id, patientId: q.id }
      for (const r of [ref, refQ]) {
        await cp.manager.start(r.visitId, r.patientId)
        await cp.manager.segments.add(r, { id: 's', text: 'appunto', source: 'tastiera' })
        await cp.drafts.save(r, { status: 'bozza', payload: { t: 'x' } })
      }
      return { store, dbName, p, q, cp, ref, refQ }
    }

    it('patients.remove cancella sedute e bozze del paziente; lo stato in sospeso non lo fa risorgere', async () => {
      const { store, p, cp, ref, refQ } = await withSession()
      const spy = vi.spyOn(store.db.chairSessions, 'put').mockRejectedValue(quota())
      await expect(cp.manager.segments.add(ref, { text: 'in sospeso', source: 'tastiera' })).rejects.toMatchObject({ code: 'spazio-insufficiente' })
      spy.mockRestore()
      await store.patients.remove(p.id)
      expect(cp.manager.hasPendingSave(ref.visitId)).toBe(false)
      expect(await cp.manager.retryPending()).toEqual({ saved: [], failed: [] })
      expect(await store.db.chairSessions.get(ref.visitId)).toBeUndefined()
      expect(await store.db.chairDrafts.where('visitId').equals(ref.visitId).count()).toBe(0)
      // Un comando tardivo non la ricrea.
      await expect(cp.manager.segments.add(ref, { text: 'tardivo', source: 'tastiera' })).rejects.toMatchObject({ code: 'seduta-inesistente' })
      expect(await store.db.chairSessions.get(ref.visitId)).toBeUndefined()
      expect(await cp.manager.get(refQ.visitId)).toBeDefined()
      expect((await cp.drafts.list(refQ)).length).toBe(1)
      // Le tabelle di lavoro mai in coda; la copia del paziente cancellato non c'è più.
      expect((await store.db.outbox.toArray()).some((e) => (LOCAL_ONLY_TABLES as readonly string[]).includes(e.tbl))).toBe(false)
      expect((await store.db.chairNotes.toArray()).map((c) => c.id)).toEqual([refQ.visitId])
    })

    it('patient remove con istantanee (PR 42/44): nelle istantanee solo la copia cifrata; cancellato il paziente sparisce anche da lì', async () => {
      const { store, p, ref } = await withSession()
      const backup = JSON.parse(JSON.stringify(await store.backup.exportAll()))
      await store.backup.importAll(backup, { passphrase: PASS })
      const inSnapshot = async () => (await store.db.recoveryRows.toArray()).filter((r) => r.tbl.startsWith('chair'))
      expect(new Set((await inSnapshot()).map((r) => r.tbl))).toEqual(new Set(['chairNotes']))
      await store.patients.remove(p.id)
      expect((await inSnapshot()).filter((r) => (r.row as { id: string }).id === ref.visitId)).toEqual([])
      expect(await store.db.chairSessions.get(ref.visitId)).toBeUndefined()
      const tomb = await store.db.outbox.get(['patients', p.id])
      // La lapide porta id e versioni di ciò che si conosceva, mai testo.
      expect(tomb?.children?.filter((c) => c.startsWith('chair'))).toEqual([KNOWS_NOTES, expect.stringMatching(new RegExp(`^chairNotes:${ref.visitId}:[\\w|-]+$`))])
    })

    it('visits.remove cancella seduta e bozze di quella visita', async () => {
      const { store, cp, ref, refQ } = await withSession()
      await store.visits.remove(ref.visitId)
      expect(await cp.manager.get(ref.visitId)).toBeUndefined()
      expect(await store.db.chairDrafts.where('visitId').equals(ref.visitId).count()).toBe(0)
      // Ricreare una seduta per una visita cancellata in questa scheda è rifiutato.
      await expect(cp.manager.start(ref.visitId, ref.patientId)).rejects.toMatchObject({ code: 'seduta-inesistente' })
      expect(await cp.manager.get(refQ.visitId)).toBeDefined()
    })

    it('"Cancella tutto" e wipe automatico (collegare un’altra agenda) cancellano sedute e bozze', async () => {
      const a = await withSession()
      await a.store.backup.wipe()
      expect(await a.store.chairLocal.count()).toEqual({ sessions: 0, drafts: 0 })
      expect(await a.cp.isCurrent()).toBe(false)
      const b = await withSession()
      const spy = vi.spyOn(b.store.db.chairSessions, 'put').mockRejectedValue(quota())
      await expect(b.cp.manager.segments.add(b.ref, { text: 'x', source: 'tastiera' })).rejects.toBeDefined()
      spy.mockRestore()
      await b.store.backup.wipe({ snapshot: 'adopt', keepSnapshots: true })
      expect(await b.store.chairLocal.count()).toEqual({ sessions: 0, drafts: 0 })
      expect(b.cp.manager.pendingSaves()).toEqual([])
      // L'istantanea contiene la copia (cifrata): un annullamento riporta gli appunti.
      const [snap] = await b.store.backup.snapshots()
      expect(snap.reason).toBe('adopt')
      expect(new Set((await b.store.db.recoveryRows.toArray()).map((r) => r.tbl).filter((t) => t.startsWith('chair')))).toEqual(new Set(['chairNotes']))
      await b.store.backup.undoRestore(snap.id)
      await b.store.vault.unlock(PASS)
      expect((await b.store.patients.list()).length).toBe(2)
      await openChairPersistence(b.store)
      expect(await b.store.chairLocal.count()).toEqual({ sessions: 2, drafts: 2 })
    })
  })

  describe('backup, ripristino e istantanee', () => {
    async function decryptBackup(store: AgendaStore, file: { data: string; exportedAt: string }) {
      const { aad, decryptJson } = await import('../../data/crypto/crypto')
      return decryptJson<Record<string, unknown[]>>(store.vault.key(), file.data, aad('backup', file.exportedAt))
    }

    it('exportAll non contiene sedute né bozze', async () => {
      const { store } = await newStore()
      const p = await patient(store)
      const cp = await openChairPersistence(store)
      await cp.manager.start('v', p.id)
      await cp.manager.segments.add({ visitId: 'v', patientId: p.id }, { text: 'MARCATORE-BACKUP', source: 'tastiera' })
      await cp.drafts.save({ visitId: 'v', patientId: p.id }, { status: 'bozza', payload: 'MARCATORE-BOZZA' })
      const file = await store.backup.exportAll()
      const tables = await decryptBackup(store, file)
      expect(Object.keys(tables)).not.toContain('chairSessions')
      expect(Object.keys(tables)).not.toContain('chairDrafts')
      expect(JSON.stringify(tables)).not.toContain('MARCATORE')
    })

    it('un backup che contiene sedute (file manomesso) le ignora: niente scritto, nessun errore', async () => {
      const { store } = await newStore()
      const p = await patient(store)
      const file = JSON.parse(JSON.stringify(await store.backup.exportAll()))
      const { aad, encryptJson } = await import('../../data/crypto/crypto')
      const tables = await decryptBackup(store, file)
      tables.chairSessions = [{ id: 'iniettata', patientId: p.id, status: 'attiva', createdAt: 1, updatedAt: 1, owner: await store.chairLocal.owner(), payload: 'v1.x' }]
      tables.chairDrafts = [{ id: 'd', visitId: 'iniettata', patientId: p.id, version: 1, status: 'b', createdAt: 1, owner: 'x', head: 1, payload: 'v1.x' }]
      file.data = await encryptJson(store.vault.key(), tables, aad('backup', file.exportedAt))
      await store.backup.importAll(file, { passphrase: PASS })
      expect(await store.chairLocal.count()).toEqual({ sessions: 0, drafts: 0 })
    })

    it('ripristino della stessa agenda: restano le sedute dei pazienti presenti nel backup, le orfane si cancellano; annulla ripristino non le riporta', async () => {
      const { store } = await newStore()
      const p = await patient(store, 'Nel', 'Backup')
      const backup = JSON.parse(JSON.stringify(await store.backup.exportAll()))
      const q = await patient(store, 'Dopo', 'Backup')
      const cp = await openChairPersistence(store)
      for (const r of [{ visitId: 'vp', patientId: p.id }, { visitId: 'vq', patientId: q.id }]) {
        await cp.manager.start(r.visitId, r.patientId)
        await cp.manager.segments.add(r, { text: `appunto ${r.visitId}`, source: 'tastiera' })
        await cp.drafts.save(r, { status: 'bozza', payload: r.visitId })
      }
      await store.backup.importAll(backup, { passphrase: PASS })
      expect((await store.db.chairSessions.toArray()).map((s) => s.id)).toEqual(['vp'])
      expect((await store.db.chairDrafts.toArray()).map((s) => s.visitId)).toEqual(['vp'])
      expect(await cp.isCurrent()).toBe(true)
      expect(joinedText((await cp.manager.get('vp'))!)).toBe('appunto vp')
      // Annulla ripristino: Dopo torna, la sua seduta no (non è nell'istantanea).
      const [snap] = await store.backup.snapshots()
      await store.backup.undoRestore(snap.id)
      await store.vault.unlock(PASS)
      expect((await store.patients.list()).map((x) => x.firstName).sort()).toEqual(['Dopo', 'Nel'])
      expect((await store.db.chairSessions.toArray()).map((s) => s.id)).toEqual(['vp'])
      expect(joinedText((await cp.manager.get('vp'))!)).toBe('appunto vp')
    })

    it('annulla ripristino che toglie un paziente: la sua seduta (creata dopo il ripristino) si cancella', async () => {
      const { store } = await newStore()
      await patient(store, 'Prima', 'Ripristino')
      const other = await newStore()
      const op = await patient(other.store, 'Solo', 'NelBackup')
      const otherBackup = JSON.parse(JSON.stringify(await other.store.backup.exportAll()))
      await store.backup.importAll(otherBackup, { passphrase: PASS })
      const cp = await openChairPersistence(store)
      await cp.manager.start('vx', op.id)
      await cp.manager.segments.add({ visitId: 'vx', patientId: op.id }, { text: 'seduta sul backup', source: 'tastiera' })
      const [snap] = await store.backup.snapshots()
      await store.backup.undoRestore(snap.id)
      await store.vault.unlock(PASS)
      // Torna la cassaforte di prima (un'altra agenda): la seduta dell'altra agenda si cancella.
      expect(await store.chairLocal.count()).toEqual({ sessions: 0, drafts: 0 })
      expect(await cp.isCurrent()).toBe(false)
    })

    it('ripristino del backup di un’altra agenda: tutte le sedute di prima si cancellano', async () => {
      const { store } = await newStore()
      const p = await patient(store)
      const cp = await openChairPersistence(store)
      await cp.manager.start('v', p.id)
      await cp.drafts.save({ visitId: 'v', patientId: p.id }, { status: 'bozza', payload: 1 })
      const other = await newStore()
      // Stesso id paziente nell'altra agenda: non basta per tenere la seduta.
      await other.store.patients.save({ id: p.id, firstName: 'Omonimo', lastName: 'Altra', studioIds: [] })
      const backup = JSON.parse(JSON.stringify(await other.store.backup.exportAll()))
      await store.backup.importAll(backup, { passphrase: PASS })
      expect(await store.chairLocal.count()).toEqual({ sessions: 0, drafts: 0 })
      expect(await cp.isCurrent()).toBe(false)
      await expect(cp.manager.start('v2', p.id)).rejects.toMatchObject({ code: 'seduta-inesistente' })
      const cp2 = await openChairPersistence(store)
      await cp2.manager.start('v2', p.id)
      expect((await cp2.manager.list()).length).toBe(1)
    })
  })

  describe('offline, log, audio', () => {
    it('nessuna rete e nessun testo delle sedute nella console, anche con errori', async () => {
      const fetchSpy = vi.fn(() => Promise.reject(new Error('offline')))
      vi.stubGlobal('fetch', fetchSpy)
      const logs: unknown[][] = []
      for (const k of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void logs.push(a))
      const { store, dbName } = await newStore()
      const p = await patient(store)
      const cp = await openChairPersistence(store)
      const ref = { visitId: 'off', patientId: p.id }
      await cp.manager.start(ref.visitId, ref.patientId)
      await cp.manager.segments.add(ref, { text: 'SEGRETO-CLINICO tasca 6 mm su 26', source: 'tastiera' })
      await cp.manager.segments.add(ref, { text: 'SEGRETO-PERSONALE', source: 'tastiera', visibility: 'personale' })
      const spy = vi.spyOn(store.db.chairSessions, 'put').mockRejectedValue(quota())
      await cp.manager.segments.add(ref, { text: 'SEGRETO-SOSPESO', source: 'tastiera' }).catch(() => undefined)
      spy.mockRestore()
      await cp.manager.retryPending()
      await cp.drafts.save(ref, { status: 'bozza', payload: 'SEGRETO-BOZZA' })
      const store2 = await reload(store, dbName)
      const cp2 = await openChairPersistence(store2)
      expect((await cp2.manager.get(ref.visitId))!.segments.length).toBe(3)
      expect(fetchSpy).not.toHaveBeenCalled()
      expect(JSON.stringify(logs)).not.toContain('SEGRETO')
    })

    it('il codice della persistenza non usa audio né rete', async () => {
      const src = import.meta.glob(['/src/data/chairLocal.ts', '/src/domain/chair/persistence.ts', '/src/domain/chair/drafts.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
      expect(Object.keys(src).length).toBe(3)
      for (const [f, s] of Object.entries(src)) {
        expect(/getUserMedia|MediaRecorder|AudioContext|\bfetch\(|XMLHttpRequest|WebSocket|console\./.test(s), f).toBe(false)
      }
    })
  })
})

describe('Fase 2 (QA D1): due schede sulla stessa seduta', () => {
  /** Due "schede": due store sullo stesso database, entrambi sbloccati, ognuno con il suo manager. */
  async function twoTabs() {
    const { store, dbName } = await newStore()
    const p = await patient(store)
    const storeB = createDexieStore({ dbName, fastKdfForTests: true })
    await storeB.vault.unlock(PASS)
    const A = await openChairPersistence(store)
    const B = await openChairPersistence(storeB)
    const ref = { visitId: 'v-tabs', patientId: p.id }
    return { store, storeB, dbName, p, A, B, ref }
  }
  const diskTexts = async (dbName: string, visitId: string) => {
    const s = createDexieStore({ dbName, fastKdfForTests: true })
    await s.vault.unlock(PASS)
    const cp = await openChairPersistence(s)
    const out = activeSegments((await cp.manager.get(visitId))!).map((x) => x.text)
    s.db.close()
    return out
  }

  it('10 + 10 aggiunte contemporanee: ogni appunto accettato è sul disco (rebase automatico)', async () => {
    const { dbName, A, B, ref } = await twoTabs()
    await A.manager.start(ref.visitId, ref.patientId)
    const jobs: Promise<string | undefined>[] = []
    for (let i = 0; i < 10; i++) {
      jobs.push(A.manager.segments.add(ref, { id: `A${i}`, text: `A ${i}`, source: 'tastiera' }).then(() => `A ${i}`, () => undefined))
      jobs.push(B.manager.segments.add(ref, { id: `B${i}`, text: `B ${i}`, source: 'tastiera' }).then(() => `B ${i}`, () => undefined))
    }
    const accepted = (await Promise.all(jobs)).filter((x): x is string => !!x)
    expect(accepted.length).toBe(20)
    expect((await diskTexts(dbName, ref.visitId)).sort()).toEqual(accepted.sort())
  })

  it('dettatura e modifiche in due schede: niente perso; creazione contemporanea della seduta: una sola', async () => {
    const { dbName, A, B, ref } = await twoTabs()
    const [sa, sb] = await Promise.all([A.manager.start(ref.visitId, ref.patientId), B.manager.start(ref.visitId, ref.patientId)])
    expect(sa.createdAt).toBe(sb.createdAt)
    await A.manager.segments.add(ref, { id: 'x', text: 'da correggere', source: 'tastiera' })
    const runId = B.manager.beginDictationSync(ref.visitId, ref.patientId)
    const [, out] = await Promise.all([
      A.manager.segments.update(ref, 'x', 'corretto in A'),
      B.manager.deliverDictation({ text: 'dettato in B', engine: 'webspeech-local', processing: 'dichiarato-dal-browser', incomplete: false, runId, at: 1 }),
    ])
    expect(out.ok).toBe(true)
    expect((await diskTexts(dbName, ref.visitId)).sort()).toEqual(['corretto in A', 'dettato in B'])
  })

  it('annulla su una seduta cambiata dall’altra scheda: conflitto-scheda, niente sovrascritto, stato nuovo notificato', async () => {
    const { storeB, dbName, A, B, ref } = await twoTabs()
    await A.manager.start(ref.visitId, ref.patientId)
    await A.manager.segments.add(ref, { id: 'a', text: 'di A', source: 'tastiera' })
    // Gara deterministica: tra la lettura e la scrittura di B, A scrive.
    const orig = storeB.chairLocal.putSession.bind(storeB.chairLocal)
    vi.spyOn(storeB.chairLocal, 'putSession').mockImplementationOnce(async (...args) => {
      await A.manager.segments.add(ref, { id: 'a2', text: 'scritto da A durante', source: 'tastiera' })
      return orig(...args)
    })
    const seen: string[][] = []
    B.manager.subscribe(ref.visitId, (st) => seen.push(activeSegments(st).map((x) => x.text)))
    await expect(B.manager.undo(ref)).rejects.toMatchObject({ code: 'conflitto-scheda' })
    expect(await diskTexts(dbName, ref.visitId)).toEqual(['di A', 'scritto da A durante'])
    expect(seen.at(-1)).toEqual(['di A', 'scritto da A durante'])
    expect(B.manager.hasPendingSave(ref.visitId)).toBe(false)
    // Ripetuto dall'utente sullo stato nuovo: annulla l'ultima operazione (quella di A, visibile ora).
    await B.manager.undo(ref)
    expect(await diskTexts(dbName, ref.visitId)).toEqual(['di A'])
  })

  it('seduta chiusa da un’altra scheda: l’aggiunta tardiva è rifiutata (seduta-chiusa) e la seduta resta chiusa', async () => {
    const { dbName, A, B, ref } = await twoTabs()
    await A.manager.start(ref.visitId, ref.patientId)
    await A.manager.segments.add(ref, { text: 'Uno', source: 'tastiera' })
    await B.manager.get(ref.visitId)
    await Promise.all([A.manager.close(ref), B.manager.segments.add(ref, { text: 'Scritto dopo la chiusura', source: 'tastiera' }).catch((e) => e)])
    const s = createDexieStore({ dbName, fastKdfForTests: true })
    await s.vault.unlock(PASS)
    const st = (await (await openChairPersistence(s)).manager.get(ref.visitId))!
    expect(st.status).toBe('chiusa')
    expect(activeSegments(st).map((x) => x.text)).not.toContain('Scritto dopo la chiusura')
  })

  it('BroadcastChannel: l’altra scheda riceve subito lo stato nuovo (solo l’id della visita nel messaggio)', async () => {
    const { A, B, ref } = await twoTabs()
    await A.manager.start(ref.visitId, ref.patientId)
    const got: string[][] = []
    B.manager.subscribe(ref.visitId, (s) => got.push(activeSegments(s).map((x) => x.text)))
    await A.manager.segments.add(ref, { text: 'nuovo da A', source: 'tastiera' })
    for (let i = 0; i < 50 && !got.some((g) => g.includes('nuovo da A')); i++) await new Promise((r) => setTimeout(r, 10))
    expect(got.some((g) => g.includes('nuovo da A'))).toBe(true)
  })

  it('stato in sospeso (spazio pieno) in una scheda mentre l’altra scrive: al nuovo tentativo si riapplica, niente perso', async () => {
    const { store, dbName, A, B, ref } = await twoTabs()
    await A.manager.start(ref.visitId, ref.patientId)
    const spy = vi.spyOn(store.db.chairSessions, 'put').mockRejectedValue(quota())
    await expect(A.manager.segments.add(ref, { id: 'q', text: 'in sospeso in A', source: 'tastiera' })).rejects.toMatchObject({ code: 'spazio-insufficiente' })
    spy.mockRestore()
    await B.manager.segments.add(ref, { id: 'b', text: 'scritto da B', source: 'tastiera' })
    expect(await A.manager.retryPending()).toEqual({ saved: [ref.visitId], failed: [] })
    expect((await diskTexts(dbName, ref.visitId)).sort()).toEqual(['in sospeso in A', 'scritto da B'])
  })

  it('seduta cancellata in un’altra scheda: lo stato in sospeso non la ricrea', async () => {
    const { store, A, B, ref } = await twoTabs()
    await A.manager.start(ref.visitId, ref.patientId)
    const spy = vi.spyOn(store.db.chairSessions, 'put').mockRejectedValue(quota())
    await expect(A.manager.segments.add(ref, { text: 'in sospeso', source: 'tastiera' })).rejects.toMatchObject({ code: 'spazio-insufficiente' })
    spy.mockRestore()
    await B.manager.deleteSession(ref)
    const r = await A.manager.retryPending()
    expect(r.failed).toEqual([{ visitId: ref.visitId, code: 'seduta-inesistente' }])
    expect(await store.db.chairSessions.get(ref.visitId)).toBeUndefined()
  })
})

describe('LocalChairDraftRepository (Dexie): stesso comportamento della versione in memoria', () => {
  draftRepositoryContract(async () => {
    const { store } = await newStore()
    await patient(store, 'Uno', 'Contratto', 'p1')
    await patient(store, 'Due', 'Contratto', 'p2')
    const owner = (await store.chairLocal.owner())!
    return new LocalChairDraftRepository<{ text: string }>(store.chairLocal, owner)
  })

  it('bozze: paziente inesistente, spazio pieno, versioni concorrenti senza numeri doppi, ricarica', async () => {
    const { store, dbName } = await newStore()
    const p = await patient(store)
    let cp: ChairPersistence = await openChairPersistence(store)
    const ref = { visitId: 'v', patientId: p.id }
    await expect(cp.drafts.save({ visitId: 'v', patientId: 'fantasma' }, { status: 'b', payload: 1 })).rejects.toMatchObject({ code: 'seduta-inesistente' })
    const spy = vi.spyOn(store.db.chairDrafts, 'add').mockRejectedValue(quota())
    await expect(cp.drafts.save(ref, { status: 'b', payload: 1 })).rejects.toMatchObject({ code: 'spazio-insufficiente' })
    spy.mockRestore()
    expect(await cp.drafts.list(ref)).toEqual([])
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => cp.drafts.save(ref, { status: 'b', payload: i })))
    expect(all.map((d) => d.version).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    await cp.drafts.setHead(ref, all[2].id)
    const store2 = await reload(store, dbName)
    cp = await openChairPersistence(store2)
    expect((await cp.drafts.head(ref))!.id).toBe(all[2].id)
    expect((await cp.drafts.list(ref)).map((d) => d.payload)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect((await store2.db.chairDrafts.toArray()).filter((r) => r.head === 1).length).toBe(1)
  })
})
