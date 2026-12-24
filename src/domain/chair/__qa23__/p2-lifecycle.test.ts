// @vitest-environment node
/**
 * QA Fase 2 — cancellazione coerente (paziente, visita, lapide PR 42, cancellazione arrivata dal cloud), cancella
 * tutto, backup e ripristino (anche con una seduta aperta), annulla ripristino (PR 44), cambio di account.
 * Contratto: FASI2-3-CONTRATTO.md, Fase 2 punti 2, 6, 7.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSyncEngine, type SyncEngine } from '../../../sync/engine'
import { FakeCloud } from '../../../sync/fakeRemote'
import { aad, decryptJson, encryptJson } from '../../../data/crypto/crypto'
import type { BackupFile } from '../../../data/types'
import { createDexieStore } from '../../../data/dexieStore'
import { CHAIR_TABLES, PASSPHRASE, Qa, codeOf, live, openEnv, quotaError, settle, type QaEnv } from './adapter'
import { failWrites, seedRef } from './fixtures'

const qa = new Qa(import.meta.glob(['../*.ts', '../organize/**/*.ts', '../../../data/**/*.ts', '!../**/*.test.ts', '!../../../data/**/*.test.ts', '!../../../data/index.ts']))

afterEach(() => vi.restoreAllMocks())
const tick = () => new Promise((r) => setTimeout(r, 3))

const chairRows = async (env: QaEnv) => [...(await env.rows('chairSessions')), ...(await env.rows('chairDrafts'))]
const rowsOfPatient = async (env: QaEnv, patientId: string) => (await chairRows(env)).filter((r) => r.patientId === patientId)

async function draftFor(env: QaEnv, ref: { visitId: string; patientId: string }, version = 1) {
  const d = await env.drafts()
  await d.save(ref, { id: `d-${ref.visitId}-${version}`, visitId: ref.visitId, patientId: ref.patientId, version, status: 'in_corso', items: [], createdAt: version })
}

async function decryptBackupTables(env: QaEnv, file: BackupFile): Promise<Record<string, unknown[]>> {
  return decryptJson(env.store.vault.key(), file.data, aad('backup', file.exportedAt))
}

describe('Fase 2 · cancellazione del paziente', () => {
  it('patients.remove cancella sedute e bozze di QUEL paziente; l\'omonimo resta intatto', async () => {
    const env = await openEnv(qa)
    const a = await seedRef(env.store, 0)
    const b = await seedRef(env.store, 1) // stesso nome e cognome
    for (const x of [a, b]) {
      await env.m.start(x.ref)
      await env.m.add(x.ref, { text: `Appunto di ${x.ref.patientId}` })
      await draftFor(env, x.ref)
    }
    await env.store.patients.remove(a.ref.patientId)
    expect(await rowsOfPatient(env, a.ref.patientId)).toEqual([])
    expect((await rowsOfPatient(env, b.ref.patientId)).length).toBe(2)
    expect(live(await env.m.get(b.ref.visitId)).map((s) => s.text)).toEqual([`Appunto di ${b.ref.patientId}`])
  })

  it('paziente cancellato con la seduta aperta: il comando successivo fallisce e la seduta NON risorge', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Prima della cancellazione' })
    await env.store.patients.remove(ref.patientId)
    expect(await codeOf(() => env.m.add(ref, { text: 'Dopo la cancellazione' }))).toBeTruthy()
    await settle(() => env.m.retryPending())
    expect(await rowsOfPatient(env, ref.patientId)).toEqual([])
    expect((await env.m.unfinished()).map((u) => u.visitId)).not.toContain(ref.visitId)
    expect(await (await env.reload()).m.get(ref.visitId)).toBeUndefined()
  })

  it('cancellazione mentre un autosalvataggio è in corso: nessuna resurrezione', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    const jobs = [0, 1, 2, 3, 4].map((i) => settle(() => env.m.add(ref, { text: `In corsa ${i}` })))
    await env.store.patients.remove(ref.patientId)
    await Promise.all(jobs)
    await settle(() => env.m.retryPending())
    await tick()
    expect(await rowsOfPatient(env, ref.patientId)).toEqual([])
  })

  it('paziente cancellato con salvataggio in sospeso (quota): retryPending non riscrive la seduta', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    const fault = failWrites(env.store, ['chairSessions'], quotaError)
    await settle(() => env.m.add(ref, { text: 'In sospeso' }))
    fault.heal()
    await env.store.patients.remove(ref.patientId)
    await settle(() => env.m.retryPending())
    expect(await rowsOfPatient(env, ref.patientId)).toEqual([])
  })

  it('percorso con lapide (PR 42): paziente con dati già sincronizzati, cancellato → sedute e bozze locali cancellate', async () => {
    const env = await openEnv(qa)
    const cloud = new FakeCloud()
    const engine = createSyncEngine(env.store, { allowTestKdf: true })
    const { ref } = await seedRef(env.store)
    await engine.link(cloud.remote())
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Appunto' })
    await draftFor(env, ref)
    await engine.sync(cloud.remote())
    await env.store.patients.remove(ref.patientId)
    await engine.sync(cloud.remote())
    expect(await rowsOfPatient(env, ref.patientId)).toEqual([])
  })

  it('cancellazione arrivata dal cloud (altro telefono): le sedute locali del paziente spariscono', async () => {
    const a = await openEnv(qa)
    const cloud = new FakeCloud()
    const ea: SyncEngine = createSyncEngine(a.store, { allowTestKdf: true })
    const { ref } = await seedRef(a.store)
    await ea.link(cloud.remote())
    // Telefono B con la stessa agenda.
    const bStore = createDexieStore({ dbName: `qa23-b-${Date.now()}`, fastKdfForTests: true })
    const eb = createSyncEngine(bStore, { allowTestKdf: true })
    await eb.adoptRemoteVault(cloud.remote())
    await bStore.vault.unlock(PASSPHRASE)
    await eb.sync(cloud.remote())
    // A apre la seduta e B la riceve; poi B cancella il paziente.
    await a.m.start(ref)
    await a.m.add(ref, { text: 'Seduta su A' })
    await draftFor(a, ref)
    await ea.sync(cloud.remote())
    await eb.sync(cloud.remote())
    await bStore.patients.remove(ref.patientId)
    await eb.sync(cloud.remote())
    await ea.sync(cloud.remote())
    expect(await a.store.patients.get(ref.patientId)).toBeUndefined()
    // Giro 2 (contratto, "Fase 2 — come è stata implementata"): subito invisibile, righe tolte dalla pulizia
    // alla prossima apertura o al prossimo elenco.
    expect(await a.m.get(ref.visitId)).toBeUndefined()
    expect((await a.m.unfinished()).map((u) => u.visitId)).not.toContain(ref.visitId)
    expect(await rowsOfPatient(a, ref.patientId)).toEqual([])
  })
})

describe('Fase 2 · cancellazione della visita e "cancella tutto"', () => {
  it('visits.remove cancella seduta e bozze di quella visita; l\'altra visita dello stesso paziente resta', async () => {
    const env = await openEnv(qa)
    const a = await seedRef(env.store, 0, '2026-12-01')
    const v2 = await env.store.visits.save({ patientId: a.ref.patientId, date: '2026-12-22', notes: '' } as never)
    const r2 = { visitId: v2.id, patientId: a.ref.patientId }
    for (const r of [a.ref, r2]) {
      await env.m.start(r)
      await env.m.add(r, { text: 'Appunto' })
      await draftFor(env, r)
    }
    await env.store.visits.remove(a.ref.visitId)
    const rows = await chairRows(env)
    expect(rows.filter((r) => r.id === a.ref.visitId || r.visitId === a.ref.visitId)).toEqual([])
    expect(rows.filter((r) => r.id === r2.visitId || r.visitId === r2.visitId)).toHaveLength(2)
  })

  it('backup.wipe() (cancella tutto) svuota le tabelle della seduta', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Da cancellare' })
    await draftFor(env, ref)
    await env.store.backup.wipe()
    for (const t of CHAIR_TABLES) expect(await env.store.db.table(t).count(), t).toBe(0)
  })

  it('wipe automatico con istantanea (adopt): tabelle di lavoro MAI nell\'istantanea; annulla le riporta dalla loro copia', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'kvwipeadopt' })
    await draftFor(env, ref)
    await env.store.backup.wipe({ snapshot: 'adopt', keepSnapshots: true })
    for (const t of CHAIR_TABLES) expect(await env.store.db.table(t).count(), t).toBe(0)
    const snapRows = await env.rows('recoveryRows')
    expect(snapRows.length).toBeGreaterThan(0)
    expect(snapRows.filter((r) => (CHAIR_TABLES as readonly string[]).includes(String(r.tbl)))).toEqual([])
    const [snap] = await env.store.backup.snapshots()
    await env.store.backup.undoRestore(snap.id)
    await env.store.vault.unlock(PASSPHRASE)
    expect(await env.store.patients.get(ref.patientId)).toBeTruthy() // i dati sincronizzabili tornano
    const env2 = await env.reload()
    expect(live(await env2.m.get(ref.visitId)).map((s) => s.text)).toEqual(['kvwipeadopt'])
    expect(await env2.store.db.table('chairDrafts').count()).toBe(1)
  })
})

describe('Fase 2 · backup e ripristino', () => {
  it('il backup .agenda non contiene le tabelle della seduta né alcun testo degli appunti', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Clinico kvbackupclin' })
    await env.m.add(ref, { text: 'Personale zqbackuppers', visibility: 'personale' })
    await draftFor(env, ref)
    const file = await env.store.backup.exportAll()
    const tables = await decryptBackupTables(env, file)
    for (const t of CHAIR_TABLES) expect(Object.keys(tables)).not.toContain(t)
    const all = JSON.stringify(tables)
    expect(all).not.toContain('kvbackupclin')
    expect(all).not.toContain('zqbackuppers')
    // anche righe cifrate delle sedute non devono esserci (stesso id della visita in un'altra tabella sì, payload no)
    const chairPayloads = (await chairRows(env)).map((r) => String(r.payload))
    for (const p of chairPayloads) expect(all).not.toContain(p)
  })

  it('un backup che contiene chairSessions/chairDrafts (manomesso): rifiutato, oppure le righe vengono ignorate', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    const file = await env.store.backup.exportAll()
    const key = env.store.vault.key()
    const tables = await decryptBackupTables(env, file)
    const fake = { id: ref.visitId, patientId: ref.patientId, status: 'attiva', updatedAt: 1, owner: 'x', payload: await encryptJson(key, { kvinjected: true }, aad('chairSessions', ref.visitId)) }
    tables.chairSessions = [fake]
    tables.chairDrafts = [{ ...fake, id: 'd-inj', visitId: ref.visitId, version: 1 }]
    const tampered: BackupFile = { ...file, data: await encryptJson(key, tables, aad('backup', file.exportedAt)) }
    const r = await settle(() => env.store.backup.importAll(tampered, { passphrase: PASSPHRASE }))
    if (r.ok) await env.store.vault.unlock(PASSPHRASE).catch(() => undefined)
    const all = JSON.stringify(await chairRows(env))
    expect(all).not.toContain(fake.payload)
    expect((await chairRows(env)).map((x) => x.id)).not.toContain('d-inj')
  })

  it('ripristino di un backup della stessa agenda: le sedute dei pazienti presenti restano, le orfane spariscono', async () => {
    const env = await openEnv(qa)
    const kept = await seedRef(env.store, 0)
    const file = await env.store.backup.exportAll()
    await tick()
    const orphan = await seedRef(env.store, 2) // creato DOPO il backup: dopo il ripristino non esiste più
    for (const x of [kept, orphan]) {
      await env.m.start(x.ref)
      await env.m.add(x.ref, { text: `Seduta ${x.ref.patientId}` })
    }
    await env.store.backup.importAll(file, { passphrase: PASSPHRASE })
    if (!env.store.vault.unlocked) await env.store.vault.unlock(PASSPHRASE)
    expect(await env.store.patients.get(orphan.ref.patientId)).toBeUndefined()
    expect(await rowsOfPatient(env, orphan.ref.patientId)).toEqual([])
    const env2 = await env.reload()
    expect(live(await env2.m.get(kept.ref.visitId)).map((s) => s.text)).toEqual([`Seduta ${kept.ref.patientId}`])
  })

  it('ripristino con una seduta APERTA del paziente che sparisce: i comandi successivi falliscono, nessuna resurrezione', async () => {
    const env = await openEnv(qa)
    await seedRef(env.store, 0)
    const file = await env.store.backup.exportAll()
    await tick()
    const orphan = await seedRef(env.store, 2)
    await env.m.start(orphan.ref)
    await env.m.add(orphan.ref, { text: 'Aperta durante il ripristino' })
    await env.store.backup.importAll(file, { passphrase: PASSPHRASE })
    if (!env.store.vault.unlocked) await env.store.vault.unlock(PASSPHRASE)
    await settle(() => env.m.add(orphan.ref, { text: 'Dopo il ripristino' }))
    await settle(() => env.m.retryPending())
    expect(await rowsOfPatient(env, orphan.ref.patientId)).toEqual([])
  })

  it('annulla ripristino (PR 44): i dati tornano, le sedute locali cancellate dal ripristino no (documentato); nessuna istantanea le contiene', async () => {
    const env = await openEnv(qa)
    await seedRef(env.store, 0)
    const file = await env.store.backup.exportAll()
    await tick()
    const orphan = await seedRef(env.store, 2)
    await env.m.start(orphan.ref)
    await env.m.add(orphan.ref, { text: 'kvundorestore' })
    await draftFor(env, orphan.ref)
    await env.store.backup.importAll(file, { passphrase: PASSPHRASE })
    expect((await env.rows('recoveryRows')).filter((r) => (CHAIR_TABLES as readonly string[]).includes(String(r.tbl)))).toEqual([])
    const [snap] = (await env.store.backup.snapshots()).filter((s) => s.reason === 'import')
    await env.store.backup.undoRestore(snap.id)
    await env.store.vault.unlock(PASSPHRASE)
    expect(await env.store.patients.get(orphan.ref.patientId)).toBeTruthy()
    expect(await rowsOfPatient(env, orphan.ref.patientId)).toEqual([])
    expect(await env.m.get(orphan.ref.visitId)).toBeUndefined()
  })

  it('ripristino da un backup di UN\'ALTRA agenda (altra chiave): nessuna seduta precedente resta leggibile o visibile', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store, 0)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'kvaltraagenda' })
    const other = await openEnv(qa)
    await seedRef(other.store, 3)
    const file = await other.store.backup.exportAll()
    await env.store.backup.importAll(file, { passphrase: PASSPHRASE })
    if (!env.store.vault.unlocked) await env.store.vault.unlock(PASSPHRASE)
    const env2 = await env.reload()
    expect(await env2.m.unfinished()).toEqual([])
    expect(await env2.m.get(ref.visitId)).toBeUndefined()
  })
})

describe('Fase 2 · cambi di account e scollegamento', () => {
  it('collegare un altro account (agenda diversa nel cloud) sostituisce i dati: le sedute precedenti spariscono', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'kvaccountvecchio' })
    await draftFor(env, ref)
    // Un'altra agenda già nel cloud di un altro account.
    const otherCloud = new FakeCloud()
    const other = await openEnv(qa)
    await seedRef(other.store, 3)
    await createSyncEngine(other.store, { allowTestKdf: true }).link(otherCloud.remote('user-2'))
    const engine = createSyncEngine(env.store, { allowTestKdf: true })
    await engine.adoptRemoteVault(otherCloud.remote('user-2'))
    await env.store.vault.unlock(PASSPHRASE)
    await engine.sync(otherCloud.remote('user-2'))
    for (const t of CHAIR_TABLES) expect(await env.store.db.table(t).count(), t).toBe(0)
    const env2 = await env.reload()
    expect(await env2.m.unfinished()).toEqual([])
  })

  it('scollegamento dal cloud: niente va nel cloud, nessun errore; le sedute restano solo locali (mai di un altro owner)', async () => {
    const env = await openEnv(qa)
    const cloud = new FakeCloud()
    const engine = createSyncEngine(env.store, { allowTestKdf: true })
    const { ref } = await seedRef(env.store)
    await engine.link(cloud.remote())
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Prima dello scollegamento' })
    await engine.sync(cloud.remote())
    await engine.unlink()
    await env.m.add(ref, { text: 'Dopo lo scollegamento' })
    expect([...cloud.records.values()].filter((r) => (CHAIR_TABLES as readonly string[]).includes(r.tbl))).toEqual([])
    const env2 = await env.reload()
    const owners = new Set((await env2.rows('chairSessions')).map((r) => r.owner))
    expect(owners.size).toBeLessThanOrEqual(1)
  })

  it('blocco e sblocco con la stessa frase (logout locale): le sedute tornano identiche', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Prima del blocco' })
    await env.m.pause(ref)
    env.store.vault.lock()
    await env.store.vault.unlock(PASSPHRASE)
    const s = await env.m.get(ref.visitId)
    expect(s?.status).toBe('in-pausa')
    expect(live(s).map((x) => x.text)).toEqual(['Prima del blocco'])
  })
})
