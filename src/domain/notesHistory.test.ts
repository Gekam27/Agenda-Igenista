/**
 * Fase 0 — C6: l'originale prima di "Sistema le note" resta salvato nella visita (notesHistory),
 * e "Annulla" funziona anche dopo una ricarica, ma solo se le note non sono cambiate dopo il riordino.
 *
 * API attesa (contratto, "Persistent original"): helper puri in src/domain/notesHistory.ts
 *   applyTidy({ notes, notesHistory }, tidied, now: Date) → { notes, notesHistory }
 *   undoTidy({ notes, notesHistory }) → { notes, notesHistory }, oppure null/undefined se l'annullamento non è possibile.
 * Voce: { text, at: ISO, reason: 'prima-del-riordino', afterHash? } — la più recente in fondo, al massimo 10.
 * Scelte dei test: `now` è un Date e `at` è now.toISOString().
 */
import { describe, expect, it } from 'vitest'
import { applyTidy, undoTidy } from './notesHistory'
import { tidyNotes } from './tidyNotes'
import type { Visit } from '../data/types'
import { freshStore } from '../test/helpers'
import { createDexieStore } from '../data/dexieStore'
import { createSyncEngine } from '../sync/engine'
import { FakeCloud } from '../sync/fakeRemote'

type History = NonNullable<Visit['notesHistory']>
type Doc = { notes: string; notesHistory?: History }

const NOW = new Date('2026-12-21T10:00:00.000Z')
const later = (min: number) => new Date(NOW.getTime() + min * 60_000)
const ORIGINAL = 'nessun sanguinamento. Sanguinamento al sondaggio diffuso. tasche di cinque millimetri zona 36'

/** Annullamento rifiutato: null/undefined, oppure nessun cambiamento. */
function refused(r: Doc | null | undefined, before: Doc) {
  if (r == null) return true
  return r.notes === before.notes && JSON.stringify(r.notesHistory ?? []) === JSON.stringify(before.notesHistory ?? [])
}

/** Simula salvataggio e ricarica: solo dati, niente stato in memoria. */
const reload = <T,>(x: T): T => JSON.parse(JSON.stringify(x))

describe('applyTidy', () => {
  it('salva il testo prima del riordino e mette il testo ordinato nelle note', () => {
    const tidied = tidyNotes(ORIGINAL)
    const r = applyTidy({ notes: ORIGINAL }, tidied, NOW)
    expect(r.notes).toBe(tidied)
    expect(r.notesHistory).toHaveLength(1)
    expect(r.notesHistory![0]).toMatchObject({ text: ORIGINAL, at: '2026-12-21T10:00:00.000Z', reason: 'prima-del-riordino' })
  })

  it('funziona con una visita vecchia senza notesHistory e non modifica l’oggetto ricevuto', () => {
    const v: Doc = { notes: 'placca abbondante' }
    const copy = reload(v)
    applyTidy(v, tidyNotes(v.notes), NOW)
    expect(v).toEqual(copy)
    const withHist: Doc = { notes: 'b', notesHistory: [{ text: 'a', at: NOW.toISOString(), reason: 'prima-del-riordino' }] }
    const copy2 = reload(withHist)
    applyTidy(withHist, 'B', later(1))
    expect(withHist).toEqual(copy2)
  })

  it('la voce più recente va in fondo', () => {
    let v: Doc = { notes: 'prima versione' }
    v = applyTidy(v, 'Prima versione', NOW)
    v = { ...v, notes: 'seconda versione scritta a mano' }
    v = applyTidy(v, 'Seconda versione scritta a mano', later(5))
    expect(v.notesHistory!.map((h) => h.text)).toEqual(['prima versione', 'seconda versione scritta a mano'])
    expect(v.notesHistory!.map((h) => h.at)).toEqual([NOW.toISOString(), later(5).toISOString()])
  })

  it('al massimo 10 voci: si scartano le più vecchie', () => {
    let v: Doc = { notes: 'testo 0' }
    for (let i = 0; i < 12; i++) {
      v = applyTidy(v, `Ordinato ${i}`, later(i))
      v = { ...v, notes: `testo ${i + 1}` }
    }
    expect(v.notesHistory).toHaveLength(10)
    expect(v.notesHistory!.map((h) => h.text)).toEqual(Array.from({ length: 10 }, (_, k) => `testo ${k + 2}`))
  })

  it('non aggiunge una voce identica all’ultima', () => {
    let v: Doc = { notes: 'placca abbondante' }
    v = applyTidy(v, 'Placca abbondante (1)', NOW)
    v = { ...v, notes: 'placca abbondante' } // riportato a mano al testo di prima
    v = applyTidy(v, 'Placca abbondante (2)', later(1))
    expect(v.notesHistory).toHaveLength(1)
    expect(v.notesHistory![0].text).toBe('placca abbondante')
    expect(v.notes).toBe('Placca abbondante (2)')
  })
})

describe('undoTidy', () => {
  it('annulla: ripristina l’originale e toglie la voce', () => {
    const v0: Doc = { notes: ORIGINAL }
    const v1 = applyTidy(v0, tidyNotes(ORIGINAL), NOW)
    const r = undoTidy(v1)
    expect(r).toBeTruthy()
    expect(r!.notes).toBe(ORIGINAL)
    expect(r!.notesHistory ?? []).toEqual([])
  })

  it('funziona anche dopo una ricarica (solo dati salvati)', () => {
    const v1 = reload(applyTidy({ notes: ORIGINAL }, tidyNotes(ORIGINAL), NOW))
    const r = undoTidy(v1)
    expect(r?.notes).toBe(ORIGINAL)
  })

  it('rifiutato se le note sono cambiate dopo il riordino', () => {
    const v1 = applyTidy({ notes: ORIGINAL }, tidyNotes(ORIGINAL), NOW)
    const edited: Doc = { ...v1, notes: `${v1.notes}\n- aggiunta a mano` }
    expect(refused(undoTidy(edited), edited)).toBe(true)
    expect(refused(undoTidy(reload(edited)), edited)).toBe(true)
  })

  it('rifiutato senza storia (visita vecchia o mai riordinata)', () => {
    const a: Doc = { notes: 'placca' }
    const b: Doc = { notes: 'placca', notesHistory: [] }
    expect(refused(undoTidy(a), a)).toBe(true)
    expect(refused(undoTidy(b), b)).toBe(true)
  })

  it('dopo due riordini, un annullamento torna al testo prima del secondo; il secondo annullamento è rifiutato', () => {
    let v: Doc = { notes: 'uno' }
    v = applyTidy(v, 'Uno', NOW)
    v = { ...v, notes: 'Uno e due' }
    v = applyTidy(v, 'Uno e due (ordinato)', later(1))
    const u1 = undoTidy(v)!
    expect(u1.notes).toBe('Uno e due')
    expect(u1.notesHistory!.map((h) => h.text)).toEqual(['uno'])
    // "Uno e due" non è il risultato del primo riordino ("Uno"): non si può tornare indietro di nuovo.
    expect(refused(undoTidy(u1), u1)).toBe(true)
  })

  it('annullare non tocca le altre voci né il loro contenuto', () => {
    let v: Doc = { notes: 'a' }
    v = applyTidy(v, 'A', NOW)
    v = { ...v, notes: 'b' }
    v = applyTidy(v, 'B', later(1))
    const u = undoTidy(v)!
    expect(u.notesHistory).toEqual([v.notesHistory![0]])
  })
})

describe('persistenza nel livello dati (payload cifrato, nessuna modifica di schema)', () => {
  const MARK = 'ZZ-ORIGINALE-SEGRETO'

  it('salvare e rileggere una visita conserva notesHistory; una visita vecchia resta valida', async () => {
    const { store } = await freshStore()
    const p = await store.patients.save({ firstName: 'Prova', lastName: 'Sintetica', studioIds: [] })
    const hist: History = [{ text: `${MARK} placca`, at: NOW.toISOString(), reason: 'prima-del-riordino' }]
    const v = await store.visits.save({ patientId: p.id, date: '2026-12-21', notes: '**Quadro clinico**\n- Placca', notesHistory: hist })
    expect((await store.visits.get(v.id))?.notesHistory).toEqual(hist)
    const old = await store.visits.save({ patientId: p.id, date: '2026-12-20', notes: 'testo libero' })
    expect((await store.visits.get(old.id))?.notesHistory).toBeUndefined()
    expect((await store.visits.get(old.id))?.notes).toBe('testo libero')
  })

  it('backup .agenda: cifrato (il testo originale non si legge) e ripristinato intatto', async () => {
    const { store, passphrase } = await freshStore()
    const p = await store.patients.save({ firstName: 'Prova', lastName: 'Sintetica', studioIds: [] })
    const hist: History = [{ text: `${MARK} tasche 5 mm`, at: NOW.toISOString(), reason: 'prima-del-riordino' }]
    const v = await store.visits.save({ patientId: p.id, date: '2026-12-21', notes: 'Tasche 5 mm', notesHistory: hist })
    const file = await store.backup.exportAll()
    const text = JSON.stringify(file)
    expect(text).not.toContain(MARK)
    expect(text).not.toContain('notesHistory')
    const other = createDexieStore({ dbName: `nh-restore-${Date.now()}`, fastKdfForTests: true })
    await other.backup.importAll(JSON.parse(text), { passphrase })
    expect((await other.visits.get(v.id))?.notesHistory).toEqual(hist)
  })

  it('sincronizzazione cifrata: il cloud non legge la storia; l’altro telefono la riceve intatta, anche dopo una modifica', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    const p = await store.patients.save({ firstName: 'Prova', lastName: 'Sintetica', studioIds: [] })
    const hist: History = [{ text: `${MARK} nessun sanguinamento`, at: NOW.toISOString(), reason: 'prima-del-riordino', afterHash: 'x' }]
    const v = await store.visits.save({ patientId: p.id, date: '2026-12-21', notes: 'Nessun sanguinamento', notesHistory: hist })
    await a.link(cloud.remote())
    const dump = JSON.stringify([...cloud.records.values(), cloud.vault])
    expect(dump).not.toContain(MARK)
    expect(dump).not.toContain('notesHistory')

    const b = createDexieStore({ dbName: `nh-sync-b-${Date.now()}`, fastKdfForTests: true })
    const bEngine = createSyncEngine(b, { allowTestKdf: true })
    await bEngine.adoptRemoteVault(cloud.remote())
    await b.vault.unlock(passphrase)
    await bEngine.sync(cloud.remote())
    expect((await b.visits.get(v.id))?.notesHistory).toEqual(hist)

    // il secondo telefono riordina di nuovo: la storia nuova torna sul primo
    const onB = (await b.visits.get(v.id))!
    const next = applyTidy(onB, tidyNotes(onB.notes), later(5))
    await b.visits.save({ ...onB, ...next })
    await bEngine.sync(cloud.remote())
    await a.sync(cloud.remote())
    expect((await store.visits.get(v.id))?.notesHistory).toEqual(next.notesHistory)
    expect(next.notesHistory).toHaveLength(2)
  })

  it('cancellare il paziente cancella anche la storia delle note', async () => {
    const { store } = await freshStore()
    const p = await store.patients.save({ firstName: 'Prova', lastName: 'Sintetica', studioIds: [] })
    const v = await store.visits.save({
      patientId: p.id, date: '2026-12-21', notes: 'x',
      notesHistory: [{ text: MARK, at: NOW.toISOString(), reason: 'prima-del-riordino' }],
    })
    await store.patients.remove(p.id)
    expect(await store.visits.get(v.id)).toBeUndefined()
  })
})
