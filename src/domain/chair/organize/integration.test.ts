// @vitest-environment node
/**
 * Fase 3 sopra la persistenza REALE della Fase 2 (Dexie cifrato, fake-indexeddb): composizione, approvazione,
 * ricarica, backup, sincronizzazione (coda), cancellazioni. Verificato in simulazione, non su dispositivi fisici.
 */
import { describe, expect, it } from 'vitest'
import { createDexieStore, type AgendaStore } from '../../../data/dexieStore'
import { aad, decryptJson } from '../../../data/crypto/crypto'
import { openChairPersistence } from '../persistence'
import { openChairComposer } from './composer'
import { DraftError } from './types'

const PASS = 'frase segreta di prova'
const PERSONAL = 'MARCATORE-PERSONALE'
let n = 0

async function env() {
  const dbName = `chair-p3-${Date.now()}-${n++}`
  const store = createDexieStore({ dbName, fastKdfForTests: true })
  await store.vault.setUp(PASS)
  const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  const visit = await store.visits.save({ patientId: p.id, date: '2026-12-22', notes: 'Testo di prima.' })
  const cp = await openChairPersistence(store)
  const ref = { visitId: visit.id, patientId: p.id }
  await cp.manager.start(visit.id, p.id)
  for (const text of ['Sensibilità al freddo settore inferiore.', 'Controllare il 36 alla prossima seduta.', 'Non utilizza lo scovolino.', 'Indice di placca diciotto per cento.', 'Richiamo tra quattro mesi.'])
    await cp.manager.segments.add(ref, { text, source: 'tastiera' })
  await cp.manager.segments.add(ref, { text: `${PERSONAL} ritirare la fattura`, source: 'tastiera', visibility: 'personale' })
  return { store, dbName, cp, ref, composer: openChairComposer(cp, store) }
}

async function reload(old: AgendaStore, dbName: string) {
  old.db.close()
  const store = createDexieStore({ dbName, fastKdfForTests: true })
  await store.vault.unlock(PASS)
  return store
}

describe('Fase 3 con la persistenza della Fase 2', () => {
  it('bozza cifrata; approvazione nella visita (sincronizzata) senza personali; ricarica identica', async () => {
    const { store, dbName, cp, ref, composer } = await env()
    const d = await composer.compose(ref)
    // bozza cifrata a riposo
    expect(JSON.stringify(await store.db.chairDrafts.toArray())).not.toMatch(/Sensibilit|MARCATORE|scovolino/)
    const note = await composer.approve(ref, d.id, { applyFields: ['plaqueIndex'] })
    const v = (await store.visits.get(ref.visitId))!
    expect(v.notes).toBe(note.text)
    expect(v.approvedNote?.hash).toBe(note.hash)
    expect(v.plaqueIndex).toBe(18)
    expect(v.notesHistory?.[0]).toMatchObject({ text: 'Testo di prima.', reason: 'prima-dell-approvazione' })
    expect(JSON.stringify(v)).not.toContain(PERSONAL)
    // la visita va in coda per la sincronizzazione (cifrata), le tabelle di lavoro delle bozze mai: solo la loro copia cifrata
    const outbox = await store.db.outbox.toArray()
    expect(outbox.some((e) => e.tbl === 'visits' && e.id === ref.visitId)).toBe(true)
    expect(outbox.filter((e) => e.tbl.startsWith('chair')).map((e) => [e.tbl, e.id])).toEqual([['chairNotes', ref.visitId]])
    // backup: la visita e la copia cifrata sì, bozze e sedute di lavoro no
    const file = await store.backup.exportAll()
    const tables = await decryptJson<Record<string, unknown[]>>(store.vault.key(), file.data, aad('backup', file.exportedAt))
    expect(Object.keys(tables)).not.toContain('chairDrafts')
    expect(Object.keys(tables)).not.toContain('chairSessions')
    expect(JSON.stringify(tables)).not.toMatch(/Sensibilit|MARCATORE|scovolino/)
    expect(tables.visits).toHaveLength(1) // la visita (righe cifrate) con la nota approvata, già verificata sopra
    // ricarica: stessa bozza approvata, stessi output, stato approvata
    const store2 = await reload(store, dbName)
    const cp2 = await openChairPersistence(store2)
    const c2 = openChairComposer(cp2, store2)
    expect((await c2.current(ref))!.status).toBe('approvata')
    expect((await c2.approvalStatus(ref)).state).toBe('approvata')
    const out = (await c2.outputs(ref))!
    expect(out.promemoriaPersonali.text).toContain(PERSONAL)
    expect(out.notaStudio.text).not.toContain(PERSONAL)
    expect(cp).toBeDefined()
  })

  it('invalidazione dopo modifica, persistita; cancellazione della visita porta via le bozze', async () => {
    const { store, cp, ref, composer } = await env()
    const d = await composer.compose(ref)
    await composer.approve(ref, d.id)
    const seg = (await cp.manager.get(ref.visitId))!.segments[0]
    await cp.manager.segments.update(ref, seg.id, 'Sensibilità al caldo settore inferiore.')
    expect(await composer.approvalStatus(ref)).toMatchObject({ state: 'da-riapprovare', sections: ['riferito'] })
    await store.visits.remove(ref.visitId)
    expect(await store.db.chairDrafts.where('visitId').equals(ref.visitId).count()).toBe(0)
    await expect(composer.approvalStatus(ref)).rejects.toBeInstanceOf(DraftError)
  })

  it('rete di sicurezza: un modulo caricato prima dell\'approvazione e salvato dopo non cancella la nota (Chair.tsx/VisitForm)', async () => {
    const { store, ref, composer } = await env()
    const form = (await store.visits.get(ref.visitId))! // caricato all'apertura della pagina
    const d = await composer.compose(ref)
    const note = await composer.approve(ref, d.id, { applyFields: ['plaqueIndex'] })
    await store.visits.save({ ...form }) // autosalvataggio del modulo vecchio
    let v = (await store.visits.get(ref.visitId))!
    expect(v.approvedNote?.hash).toBe(note.hash)
    expect(v.notes).toBe(note.text)
    expect(v.plaqueIndex).toBe(18)
    expect((await composer.approvalStatus(ref)).state).toBe('approvata')
    // modifica a mano sul modulo vecchio: resta, la nota resta, lo stato lo segnala
    await store.visits.save({ ...form, notes: 'Testo di prima. E una riga nuova.' })
    v = (await store.visits.get(ref.visitId))!
    expect(v.notes).toBe('Testo di prima. E una riga nuova.')
    expect(v.approvedNote?.hash).toBe(note.hash)
    expect(await composer.approvalStatus(ref)).toMatchObject({ state: 'da-riapprovare', reasons: ['note-modificate'] })
    expect((await composer.outputs(ref))!.notesDivergent).toBe(true)
  })
})
