// @vitest-environment node
/**
 * Appunti In poltrona non approvati: copia cifrata tra dispositivi, nel backup e nel ripristino.
 * Contratto: docs/in-poltrona/BOZZE-PROTETTE.md. Dati inventati, cloud in memoria.
 */
import Dexie from 'dexie'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { openChairComposer } from '../domain/chair/organize/composer'
import { openChairPersistence, type ChairPersistence } from '../domain/chair/persistence'
import { activeSegments } from '../domain/chair/session'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

const PASS = 'frase segreta di prova'
let n = 0
interface Dev {
  store: AgendaStore
  engine: SyncEngine
  cp: ChairPersistence
}
const ref = (v: { id: string; patientId: string }) => ({ visitId: v.id, patientId: v.patientId })
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
async function syncAll(cloud: FakeCloud, devs: Dev[], rounds = 2) {
  for (let i = 0; i < rounds; i++) for (const d of devs) await sync(d, cloud)
}
async function joinDevice(cloud: FakeCloud): Promise<Dev> {
  const store = createDexieStore({ dbName: `notes-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(PASS)
  await engine.sync(cloud.remote())
  return { store, engine, cp: await openChairPersistence(store) }
}
async function setup() {
  const { store } = await freshStore()
  const cloud = new FakeCloud()
  const engine = createSyncEngine(store, { allowTestKdf: true })
  const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  const v = await store.visits.save({ date: '2026-12-19', studioId: 's', treatmentTypeId: 't', patientId: p.id, notes: '' } as never)
  await engine.link(cloud.remote())
  await engine.sync(cloud.remote())
  const a: Dev = { store, engine, cp: await openChairPersistence(store) }
  const b = await joinDevice(cloud)
  return { cloud, a, b, p, v, r: ref(v) }
}
const add = (d: Dev, r: { visitId: string; patientId: string }, text: string, more = {}) => d.cp.manager.segments.add(r, { text, source: 'tastiera', ...more })
const texts = async (d: Dev, visitId: string) => {
  const s = await d.cp.manager.get(visitId)
  return s && activeSegments(s).map((x) => x.text)
}
const queue = async (d: Dev) => (await d.store.db.outbox.toArray()).map((e) => `${e.tbl}:${e.id}`)
const openConflicts = async (d: Dev) => (await d.store.conflicts.list()).filter((c) => c.status === 'open')

afterEach(() => vi.restoreAllMocks())

describe('appunti non approvati su un altro dispositivo', () => {
  it('appunti e bozza arrivano cifrati sull’altro dispositivo; la nota della visita resta vuota fino all’approvazione', async () => {
    const { cloud, a, b, v, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'Sanguinamento al sondaggio SEGRETO')
    await add(a, r, 'Chiamare il fornitore SEGRETO', { visibility: 'personale' })
    const ca = openChairComposer(a.cp, a.store)
    const d = await ca.compose(r)
    await syncAll(cloud, [a, b])
    expect(await texts(b, v.id)).toEqual(['Sanguinamento al sondaggio SEGRETO', 'Chiamare il fornitore SEGRETO'])
    const cb = openChairComposer(b.cp, b.store)
    expect((await cb.current(r))?.items).toEqual((await ca.current(r))?.items)
    expect((await b.store.visits.get(v.id))?.notes).toBe('')
    expect((await b.store.visits.get(v.id))?.approvedNote).toBeUndefined()
    // Nel cloud, in coda e sul disco nessun testo leggibile.
    expect(JSON.stringify([...cloud.records.values()])).not.toContain('SEGRETO')
    for (const x of [a, b]) expect(JSON.stringify([await x.store.db.chairNotes.toArray(), await x.store.db.outbox.toArray()])).not.toContain('SEGRETO')
    // Iniziata sul primo, approvata sul secondo: la nota definitiva passa dalla visita, senza il personale.
    await cb.approve(r, (await cb.current(r))!.id)
    await syncAll(cloud, [b, a])
    const va = await a.store.visits.get(v.id)
    expect(va?.notes).toContain('Sanguinamento')
    expect(va?.notes).not.toContain('fornitore')
    expect((await ca.current(r))?.status).toBe('approvata')
    expect((await ca.approvalStatus(r)).state).toBe('approvata')
    expect(d.status).not.toBe('approvata')
    expect([...(await queue(a)), ...(await queue(b))]).toEqual([])
  })

  it('scritti su due dispositivi senza rete: si sommano, senza conflitti da scegliere e senza giri infiniti', async () => {
    const { cloud, a, b, v, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await b.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'da A')
    await add(b, r, 'da B')
    await syncAll(cloud, [a, b], 3)
    expect((await texts(a, v.id))?.sort()).toEqual(['da A', 'da B'])
    expect(await texts(b, v.id)).toEqual(await texts(a, v.id))
    expect([...(await openConflicts(a)), ...(await openConflicts(b))]).toEqual([])
    const rev = Math.max(...[...cloud.records.values()].map((x) => x.rev))
    await syncAll(cloud, [a, b], 3)
    expect(Math.max(...[...cloud.records.values()].map((x) => x.rev))).toBe(rev)
    expect([...(await queue(a)), ...(await queue(b))]).toEqual([])
  })

  it('lo stesso appunto corretto in due modi: restano entrambi i testi, uno da controllare', async () => {
    const { cloud, a, b, v, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'Tasca 4 mm', { id: 's1' })
    await syncAll(cloud, [a, b])
    await a.cp.manager.segments.update(r, 's1', 'Tasca 5 mm')
    await b.cp.manager.segments.update(r, 's1', 'Tasca 6 mm')
    await syncAll(cloud, [a, b], 3)
    for (const d of [a, b]) {
      expect((await texts(d, v.id))?.sort()).toEqual(['Tasca 5 mm', 'Tasca 6 mm'])
      expect(activeSegments((await d.cp.manager.get(v.id))!).filter((x) => x.incomplete)).toHaveLength(1)
    }
  })

  it('chi sta scrivendo non si accorge della copia: annulla e ripristina funzionano ancora dopo la sincronizzazione', async () => {
    const { cloud, a, b, v, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'uno')
    await add(a, r, 'due')
    await a.cp.manager.undo(r)
    await syncAll(cloud, [a, b])
    await a.cp.manager.redo(r)
    expect(await texts(a, v.id)).toEqual(['uno', 'due'])
    await syncAll(cloud, [a, b])
    expect(await texts(b, v.id)).toEqual(['uno', 'due'])
  })

  it('20 semi: due dispositivi scrivono, correggono, cancellano e sincronizzano a caso; alla fine sono uguali e nessun testo è perso', async () => {
    const { cloud, a, b, p } = await setup()
    const devs = [a, b]
    for (let seed = 1; seed <= 20; seed++) {
      let s = seed * 7919
      const rnd = (k: number) => {
        s = (s * 1103515245 + 12345) % 2147483648
        return Math.floor((s / 2147483648) * k)
      }
      const v = await a.store.visits.save({ date: '2026-12-20', studioId: 's', treatmentTypeId: 't', patientId: p.id, notes: '' } as never)
      const r = ref(v)
      await syncAll(cloud, devs, 1)
      const written: string[] = []
      for (let k = 0; k < 14; k++) {
        const d = devs[rnd(2)]
        await d.cp.manager.start(r.visitId, r.patientId)
        const live = activeSegments((await d.cp.manager.get(v.id))!)
        const roll = rnd(10)
        const text = `t${seed}-${k}`
        if (roll < 4 || !live.length) {
          await add(d, r, text)
          written.push(text)
        } else if (roll < 6) {
          await d.cp.manager.segments.update(r, live[rnd(live.length)].id, text)
          written.push(text)
        } else if (roll < 7) await d.cp.manager.segments.remove(r, live[rnd(live.length)].id)
        else await sync(d, cloud)
      }
      await syncAll(cloud, devs, 3)
      const [sa, sb] = [(await a.cp.manager.get(v.id))!, (await b.cp.manager.get(v.id))!]
      expect(activeSegments(sa).map((x) => x.text), `seme ${seed}`).toEqual(activeSegments(sb).map((x) => x.text))
      const all = new Set(sa.segments.flatMap((x) => x.versions.map((y) => y.text)))
      for (const t of written) expect(all.has(t), `seme ${seed}: perso ${t}`).toBe(true)
      expect([...(await queue(a)), ...(await queue(b))], `seme ${seed}`).toEqual([])
    }
  }, 60_000)
})

describe('cancellazioni', () => {
  it('visita cancellata conoscendo i suoi appunti: spariscono ovunque, anche la copia', async () => {
    const { cloud, a, b, v, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'uno')
    await syncAll(cloud, [a, b])
    await b.store.visits.remove(v.id)
    await syncAll(cloud, [b, a])
    for (const d of [a, b]) {
      expect(await d.store.visits.get(v.id)).toBeUndefined()
      expect(await d.cp.manager.get(v.id)).toBeUndefined()
      expect(await d.store.db.chairNotes.count()).toBe(0)
      expect(await openConflicts(d)).toEqual([])
    }
  })

  it('visita cancellata senza vedere gli ultimi appunti: torna con loro e chiede; confermando sparisce ovunque', async () => {
    const { cloud, a, b, v, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'mai arrivato a B')
    await b.store.visits.remove(v.id)
    await syncAll(cloud, [b, a], 3)
    for (const d of [a, b]) {
      expect(await d.store.visits.get(v.id)).toBeTruthy()
      expect(await texts(d, v.id)).toEqual(['mai arrivato a B'])
      expect((await openConflicts(d)).map((c) => [c.tbl, c.kind])).toEqual([['visits', 'deleted-elsewhere']])
    }
    await b.store.conflicts.resolve((await openConflicts(b))[0].id, 'apply-lost')
    expect(await b.store.chairLocal.count()).toEqual({ sessions: 0, drafts: 0 }) // subito, anche senza rete
    await syncAll(cloud, [b, a], 3)
    for (const d of [a, b]) {
      expect(await d.store.visits.get(v.id)).toBeUndefined()
      expect(await d.cp.manager.get(v.id)).toBeUndefined()
      expect(await d.store.db.chairNotes.count()).toBe(0)
    }
  })

  it('paziente cancellato: gli appunti conosciuti spariscono ovunque, quelli mai visti lo fanno tornare', async () => {
    const { cloud, a, b, p, v, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'conosciuto')
    await syncAll(cloud, [a, b])
    await add(a, r, 'nuovo')
    await b.store.patients.remove(p.id)
    await syncAll(cloud, [b, a], 3)
    expect(await b.store.patients.get(p.id)).toBeTruthy()
    expect(await texts(b, v.id)).toEqual(['conosciuto', 'nuovo'])
    // Ora li conoscono tutti e due: la seconda cancellazione è definitiva.
    await b.store.patients.remove(p.id)
    await syncAll(cloud, [b, a], 3)
    for (const d of [a, b]) {
      expect(await d.store.patients.get(p.id)).toBeUndefined()
      expect(await d.store.db.chairNotes.count()).toBe(0)
      expect(await d.store.chairLocal.count()).toEqual({ sessions: 0, drafts: 0 })
    }
    // Nel cloud resta solo la lapide della copia, senza paziente né testo.
    expect([...cloud.records.values()].filter((x) => x.tbl === 'chairNotes').every((x) => x.deleted)).toBe(true)
  })

  it('seduta eliminata: sparisce anche altrove; se altrove c’erano appunti non visti restano', async () => {
    const { cloud, a, b, v, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'uno')
    await syncAll(cloud, [a, b])
    await a.cp.manager.deleteSession(r)
    await syncAll(cloud, [a, b])
    expect(await b.cp.manager.get(v.id)).toBeUndefined()
    expect(await b.store.visits.get(v.id)).toBeTruthy()

    await b.cp.manager.start(r.visitId, r.patientId)
    await add(b, r, 'due')
    await syncAll(cloud, [b, a])
    expect(await texts(a, v.id)).toEqual(['due'])
    await add(b, r, 'tre')
    await a.cp.manager.deleteSession(r)
    await syncAll(cloud, [a, b], 3)
    for (const d of [a, b]) expect(await texts(d, v.id)).toEqual(['due', 'tre'])
  })
})

describe('backup e ripristino', () => {
  it('persi tutti i dispositivi: il backup su un dispositivo nuovo riporta appunti e bozza', async () => {
    const { a, v, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'Placca abbondante')
    await add(a, r, 'promemoria', { visibility: 'personale' })
    const items = (await openChairComposer(a.cp, a.store).compose(r)).items
    const file = JSON.parse(JSON.stringify(await a.store.backup.exportAll()))
    const store = createDexieStore({ dbName: `notes-new-${Date.now()}-${n++}`, fastKdfForTests: true })
    await store.backup.importAll(file, { passphrase: PASS })
    if (!store.vault.unlocked) await store.vault.unlock(PASS)
    const cp = await openChairPersistence(store)
    const s = (await cp.manager.get(v.id))!
    expect(activeSegments(s).map((x) => [x.text, x.visibility])).toEqual([['Placca abbondante', 'clinico'], ['promemoria', 'personale']])
    expect((await openChairComposer(cp, store).current(r))?.items).toEqual(items)
  })

  for (const choice of ['backup', 'cloud'] as const)
    it(`ripristino di un backup vecchio con la sync attiva, scelta "${choice}": gli appunti più nuovi non si perdono`, async () => {
      const { cloud, a, b, v, r } = await setup()
      await a.cp.manager.start(r.visitId, r.patientId)
      await add(a, r, 'prima del backup')
      const file = JSON.parse(JSON.stringify(await a.store.backup.exportAll()))
      await add(a, r, 'dopo il backup')
      await syncAll(cloud, [a, b])
      await add(b, r, 'su B, senza rete')
      await a.store.backup.importAll(file, { passphrase: PASS })
      if (!a.store.vault.unlocked) await a.store.vault.unlock(PASS)
      await a.engine.resolveRestore(cloud.remote(), choice)
      await syncAll(cloud, [a, b], 3)
      a.cp = await openChairPersistence(a.store)
      for (const d of [a, b]) expect((await texts(d, v.id))?.sort(), choice).toEqual(['dopo il backup', 'prima del backup', 'su B, senza rete'])
    })

  it('aggiornamento dell’app dalla v9: le sedute già presenti ricevono la copia e partono verso il cloud', async () => {
    const { cloud, a, b, v, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'scritto con l’app vecchia')
    // Il database com'era: senza copie, senza i loro segni.
    const old = Object.fromEntries(
      a.store.db.tables.filter((t) => t.name !== 'chairNotes').map((t) => [t.name, [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(', ')]),
    )
    const rows: Record<string, unknown[]> = {}
    for (const t of Object.keys(old)) rows[t] = await a.store.db.table(t).toArray()
    rows.chairSessions = (rows.chairSessions as Record<string, unknown>[]).map(({ noteVer: _v, noteDirty: _d, ...x }) => x)
    rows.outbox = (rows.outbox as { tbl: string }[]).filter((x) => x.tbl !== 'chairNotes')
    const dbName = `notes-v9-${Date.now()}`
    const db = new Dexie(dbName)
    db.version(9).stores(old)
    await db.open()
    for (const [t, list] of Object.entries(rows)) await db.table(t).bulkPut(list)
    db.close()
    const store = createDexieStore({ dbName, fastKdfForTests: true })
    await store.vault.unlock(PASS)
    const engine = createSyncEngine(store, { allowTestKdf: true })
    const up: Dev = { store, engine, cp: await openChairPersistence(store) }
    expect(await texts(up, v.id)).toEqual(['scritto con l’app vecchia'])
    await syncAll(cloud, [up, b])
    expect(await texts(b, v.id)).toEqual(['scritto con l’app vecchia'])
  })
})

describe('la copia non mette mai a rischio la scrittura', () => {
  it('se la copia non si riesce a scrivere l’appunto è salvo lo stesso, e la copia si rifà da sola', async () => {
    const { cloud, a, b, v, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    const spy = vi.spyOn(a.store.db.chairNotes, 'put').mockRejectedValue(new Error('disco'))
    await add(a, r, 'salvo')
    spy.mockRestore()
    expect(await texts(a, v.id)).toEqual(['salvo'])
    await syncAll(cloud, [a, b])
    expect(await texts(b, v.id)).toEqual(['salvo'])
  })

  it('QA D1, due schede sulla stessa seduta: ogni appunto accettato è anche nella copia e arriva all’altro dispositivo', async () => {
    const { cloud, a, b, v, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    const tab = createDexieStore({ dbName: a.store.db.name, fastKdfForTests: true })
    await tab.vault.unlock(PASS)
    const cp2 = await openChairPersistence(tab)
    const jobs = Array.from({ length: 16 }, (_, i) => (i % 2 ? a.cp : cp2).manager.segments.add(r, { id: `x${i}`, text: `x${i}`, source: 'tastiera' }).then(() => `x${i}`, () => ''))
    const accepted = (await Promise.all(jobs)).filter(Boolean).sort()
    expect(accepted).toHaveLength(16)
    await syncAll(cloud, [a, b])
    expect((await texts(b, v.id))?.sort()).toEqual(accepted)
    tab.db.close()
  })

  it('bozze eliminate qui: una copia più vecchia non le riporta', async () => {
    const { cloud, a, b, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'Placca abbondante')
    await openChairComposer(a.cp, a.store).compose(r)
    await syncAll(cloud, [a, b])
    await a.store.chairLocal.deleteDrafts(r.visitId)
    await add(b, r, 'altro')
    await syncAll(cloud, [b, a], 3)
    expect(await a.cp.drafts.head(r)).toBeUndefined()
  })

  it('una copia illeggibile o di un’app più nuova resta com’è e non ferma la sincronizzazione', async () => {
    const { cloud, a, b, v, r, p } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'uno')
    await syncAll(cloud, [a, b])
    await b.store.db.chairNotes.update(v.id, { payload: 'v1.rotto', ver: 'x', anc: [] })
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: '333' })
    await syncAll(cloud, [a, b])
    expect((await b.store.patients.get(p.id))?.phone).toBe('333')
    expect(await texts(b, v.id)).toEqual(['uno'])
  })
})

describe('ripristino, app non aggiornate e spazio pieno', () => {
  const copyFile = async (d: Dev) => JSON.parse(JSON.stringify(await d.store.backup.exportAll()))
  const restore = async (d: Dev, file: never) => {
    await d.store.backup.importAll(file, { passphrase: PASS })
    if (!d.store.vault.unlocked) await d.store.vault.unlock(PASS)
    await new Promise((x) => setTimeout(x, 5))
  }

  for (const what of ['paziente', 'visita', 'seduta'] as const)
    it(`${what} eliminato altrove, poi "vince il backup": gli appunti tornano su tutti i dispositivi`, async () => {
      const { cloud, a, b, p, v, r } = await setup()
      await b.cp.manager.start(r.visitId, r.patientId)
      await add(b, r, 'uno')
      await syncAll(cloud, [b, a])
      const file = await copyFile(b)
      if (what === 'paziente') await a.store.patients.remove(p.id)
      else if (what === 'visita') await a.store.visits.remove(v.id)
      else await a.cp.manager.deleteSession(r)
      await syncAll(cloud, [a, b])
      await restore(b, file as never)
      await b.engine.resolveRestore(cloud.remote(), 'backup')
      await syncAll(cloud, [b, a], 3)
      for (const d of [a, b]) expect(await texts(d, v.id)).toEqual(['uno'])
    })

  for (const what of ['paziente', 'seduta'] as const)
    for (const older of [false, true])
      it(`${what} eliminato altrove conoscendo tutto, poi "vince il cloud"${older ? ' con un backup più vecchio dell’ultimo appunto' : ''}: non torna`, async () => {
        const { cloud, a, b, p, v, r } = await setup()
        await a.cp.manager.start(r.visitId, r.patientId)
        await add(a, r, 'uno')
        await syncAll(cloud, [a, b])
        const file = await copyFile(a)
        if (older) {
          await add(a, r, 'due')
          await syncAll(cloud, [a, b])
        }
        await restore(a, file as never)
        if (what === 'paziente') await b.store.patients.remove(p.id)
        else await b.cp.manager.deleteSession(r)
        await sync(b, cloud)
        await a.engine.resolveRestore(cloud.remote(), 'cloud')
        await syncAll(cloud, [a, b], 3)
        for (const d of [a, b]) {
          expect(await (await openChairPersistence(d.store)).manager.get(v.id)).toBeUndefined()
          expect(!!(await d.store.patients.get(p.id))).toBe(what === 'seduta')
          expect(await openConflicts(d)).toEqual([])
        }
      })

  it('spazio pieno: il backup si esporta lo stesso', async () => {
    const { a, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    vi.spyOn(a.store.db.chairNotes, 'put').mockRejectedValue(Object.assign(new Error('x'), { name: 'QuotaExceededError' }))
    await add(a, r, 'uno')
    await expect(a.store.backup.exportAll()).resolves.toBeTruthy()
  })

  it('paziente eliminato da un’app che non conosce la copia: non torna, e la copia se ne va', async () => {
    const { cloud, a, b, p, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'uno')
    await syncAll(cloud, [a, b])
    await b.store.patients.remove(p.id)
    // La cancellazione come la scrive la versione di prima: nell'elenco niente appunti, in coda niente copia.
    await b.store.db.outbox.toCollection().modify((e) => {
      if (e.tbl === 'visits') delete e.children
      else if (e.children) e.children = e.children.filter((c) => !c.startsWith('chairNotes:'))
    })
    await b.store.db.outbox.filter((e) => e.tbl === 'chairNotes').delete()
    await syncAll(cloud, [b, a], 3)
    expect(await a.store.patients.get(p.id)).toBeUndefined()
    expect(await a.store.db.chairNotes.count()).toBe(0)
    expect(await a.store.chairLocal.count()).toEqual({ sessions: 0, drafts: 0 })
    expect([...cloud.records.values()].filter((x) => x.tbl === 'chairNotes' && !x.deleted)).toEqual([])
  })

  it('paziente eliminato in una scheda rimasta alla versione di prima: la copia si toglie alla prossima apertura', async () => {
    const { store } = await freshStore()
    const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
    const v = await store.visits.save({ date: '2026-12-20', studioId: 's', treatmentTypeId: 't', patientId: p.id, notes: '' } as never)
    const cp = await openChairPersistence(store)
    await cp.manager.start(v.id, p.id)
    await cp.manager.segments.add(ref(v), { text: 'uno', source: 'tastiera' })
    const copy = (await store.db.chairNotes.get(v.id))!
    await store.patients.remove(p.id)
    await store.db.chairNotes.put(copy)
    await openChairPersistence(store)
    expect(await store.db.chairNotes.count()).toBe(0)
  })

  it('aggiornamento dalla v9: via dalla coda le cancellazioni di una tabella che non conosceva, e il cloud si rilegge', async () => {
    const { cloud, a, b, v, r } = await setup()
    await b.cp.manager.start(r.visitId, r.patientId)
    await add(b, r, 'uno')
    await sync(b, cloud)
    // A è ancora alla v9: ha già passato quel record, saltandolo.
    const schema = Object.fromEntries(a.store.db.tables.filter((t) => t.name !== 'chairNotes').map((t) => [t.name, [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(', ')]))
    const dbName = `notes-v9q-${Date.now()}`
    const db = new Dexie(dbName)
    db.version(9).stores(schema)
    await db.open()
    for (const t of Object.keys(schema)) await db.table(t).bulkPut(await a.store.db.table(t).toArray())
    await db.table('syncMeta').update('sync', { cursor: Math.max(...[...cloud.records.values()].map((x) => x.rev)) })
    await db.table('outbox').put({ tbl: 'chairNotes', id: v.id, at: new Date(Date.now() + 1000).toISOString() })
    db.close()
    const store = createDexieStore({ dbName, fastKdfForTests: true })
    await store.vault.unlock(PASS)
    const up: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }), cp: await openChairPersistence(store) }
    await syncAll(cloud, [up, b])
    for (const d of [up, b]) expect(await texts(d, v.id)).toEqual(['uno'])
  })
})

describe('"Solo personale" quando due bozze si uniscono', () => {
  it('voce corretta a mano su un appunto che altrove è diventato personale: non resta fra le cliniche', async () => {
    const { cloud, a, b, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    await add(a, r, 'Tartaro sui denti inferiori')
    const s = await add(a, r, 'Paziente nervosa per il marito SEGRETO')
    const ca = openChairComposer(a.cp, a.store)
    const cb = openChairComposer(b.cp, b.store)
    const d = await ca.compose(r)
    await syncAll(cloud, [a, b])
    await ca.draft.editItem(r, d.id, d.items.find((i) => i.text.includes('SEGRETO'))!.id, 'Nervosa per il marito SEGRETO')
    await b.cp.manager.segments.setVisibility(r, s.id, 'personale')
    await cb.compose(r)
    await syncAll(cloud, [a, b], 3)
    for (const c of [ca, cb]) {
      for (const x of [(await c.current(r))!, await c.compose(r)]) {
        expect(x.items.filter((i) => i.section !== 'personali').map((i) => i.text).join()).not.toContain('SEGRETO')
        expect(x.items.some((i) => i.section === 'personali' && i.text.includes('SEGRETO'))).toBe(true)
      }
    }
  })

  it('appunto diventato personale nell’unione, senza una nuova versione: la bozza si ricompone', async () => {
    const { cloud, a, b, r } = await setup()
    await a.cp.manager.start(r.visitId, r.patientId)
    const s = await add(a, r, 'Paziente nervosa per il marito')
    await syncAll(cloud, [a, b])
    await b.cp.manager.segments.setVisibility(r, s.id, 'personale')
    await new Promise((x) => setTimeout(x, 5))
    await a.cp.manager.segments.update(r, s.id, 'Paziente molto nervosa per il marito')
    const ca = openChairComposer(a.cp, a.store)
    const d = await ca.compose(r)
    await ca.draft.editItem(r, d.id, d.items[0].id, 'Nervosa per il marito')
    await syncAll(cloud, [b, a, b])
    for (const c of [ca, openChairComposer(b.cp, b.store)]) {
      const x = await c.compose(r)
      expect(x.items.filter((i) => i.section !== 'personali')).toEqual([])
    }
  })
})
