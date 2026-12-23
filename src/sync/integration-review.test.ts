// @vitest-environment node
/** Verifica di integrazione (dic. 2026): moduli aperti durante la sincronizzazione, orologi, file rifiutati. Dati inventati. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `int-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const tick = () => new Promise((r) => setTimeout(r, 3))
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
async function syncAll(cloud: FakeCloud, devs: Dev[], rounds = 2) {
  for (let i = 0; i < rounds; i++) for (const d of devs) await sync(d, cloud)
}
const VISIT = { date: '2026-12-19', studioId: 's', treatmentTypeId: 't' }
async function setup() {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
  const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  const v = await store.visits.save({ ...VISIT, patientId: p.id, notes: 'base' } as never)
  await a.engine.link(cloud.remote())
  const b = await device(cloud, passphrase)
  await sync(b, cloud)
  return { cloud, a, b, p, v, passphrase }
}
/** Esegue fn con l'orologio di quel telefono spostato. */
async function skewed<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const real = Date
  class D extends real {
    constructor(...x: unknown[]) {
      if (x.length) super(...(x as [number]))
      else super(real.now() + ms)
    }
    static now() {
      return real.now() + ms
    }
  }
  globalThis.Date = D as DateConstructor
  try {
    return await fn()
  } finally {
    globalThis.Date = real
  }
}
const openLost = async (d: Dev) => (await d.store.conflicts.list()).map((c) => c.lost?.notes)
afterEach(() => vi.restoreAllMocks())

describe('modulo aperto mentre arriva una versione nuova', () => {
  it('M1: il salvataggio non cancella in silenzio la modifica arrivata dall altro telefono', async () => {
    const { cloud, a, b, v } = await setup()
    const form = (await a.store.visits.get(v.id))!
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v.id))!, notes: 'B: allergia al lattice' })
    await syncAll(cloud, [b, a], 1)
    await tick()
    await a.store.visits.save({ ...form, notes: 'A: scritto nel modulo aperto' })
    await syncAll(cloud, [a, b])
    for (const d of [a, b]) {
      expect((await d.store.visits.get(v.id))!.notes).toBe('A: scritto nel modulo aperto')
      expect(await openLost(d)).toEqual(['B: allergia al lattice'])
    }
  })

  it('M2: salvataggi automatici ripetuti dallo stesso modulo, già inviati: nessun conflitto finto', async () => {
    const { cloud, a, b, v } = await setup()
    const form = (await a.store.visits.get(v.id))!
    for (const t of ['uno', 'due', 'tre']) {
      await tick()
      await a.store.visits.save({ ...form, notes: t })
      await syncAll(cloud, [a, b], 1)
    }
    for (const d of [a, b]) {
      expect((await d.store.visits.get(v.id))!.notes).toBe('tre')
      expect(await d.store.conflicts.count()).toBe(0)
    }
  })

  it('M3: salvataggi automatici dopo la versione arrivata: un solo conflitto', async () => {
    const { cloud, a, b, v } = await setup()
    const form = (await a.store.visits.get(v.id))!
    await a.store.visits.save({ ...form, notes: 'uno' })
    await syncAll(cloud, [a, b])
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v.id))!, notes: 'B' })
    await syncAll(cloud, [b, a], 1)
    for (const t of ['due', 'tre']) {
      await tick()
      await a.store.visits.save({ ...form, notes: t })
      await syncAll(cloud, [a, b])
    }
    for (const d of [a, b]) {
      expect((await d.store.visits.get(v.id))!.notes).toBe('tre')
      expect(await openLost(d)).toEqual(['B'])
    }
  })

  it('M4: modulo del paziente, stesso caso', async () => {
    const { cloud, a, b, p } = await setup()
    const form = (await a.store.patients.get(p.id))!
    await tick()
    await b.store.patients.save({ ...(await b.store.patients.get(p.id))!, allergies: 'lattice' })
    await syncAll(cloud, [b, a], 1)
    await tick()
    await a.store.patients.save({ ...form, phone: '1' })
    await syncAll(cloud, [a, b])
    for (const d of [a, b]) expect((await d.store.conflicts.list()).map((c) => c.lost?.allergies)).toEqual(['lattice'])
  })

  it('M5: versione arrivata con lo stesso contenuto che si salva: nessun conflitto', async () => {
    const { cloud, a, b, v } = await setup()
    const form = (await a.store.visits.get(v.id))!
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v.id))!, notes: 'uguale' })
    await syncAll(cloud, [b, a], 1)
    await a.store.visits.save({ ...form, notes: 'uguale' })
    await syncAll(cloud, [a, b])
    expect(await a.store.conflicts.count()).toBe(0)
  })

  it('M6: la versione arriva tra la lettura e la scrittura, da un telefono con l orologio avanti: nessuna divergenza', async () => {
    const { cloud, a, b, v } = await setup()
    await skewed(3_600_000, async () => b.store.visits.save({ ...(await b.store.visits.get(v.id))!, notes: 'B avanti' }))
    await sync(b, cloud)
    const form = (await a.store.visits.get(v.id))!
    const get = a.store.db.visits.get.bind(a.store.db.visits)
    let once = true
    vi.spyOn(a.store.db.visits, 'get').mockImplementation((async (id: string) => {
      const r = await get(id)
      if (once && id === v.id) {
        once = false
        await sync(a, cloud)
      }
      return r
    }) as never)
    await a.store.visits.save({ ...form, notes: 'A' })
    vi.restoreAllMocks()
    await syncAll(cloud, [a, b])
    expect((await a.store.visits.get(v.id))!.notes).toBe('A')
    expect((await b.store.visits.get(v.id))!.notes).toBe('A')
    expect(await openLost(b)).toEqual(['B avanti'])
  })
})

describe('record cancellato altrove con il modulo aperto', () => {
  it('T1: visita cancellata da un telefono con l orologio avanti, poi salvata qui: resta uguale ovunque', async () => {
    const { cloud, a, b, v } = await setup()
    const form = (await a.store.visits.get(v.id))!
    await skewed(3_600_000, () => b.store.visits.remove(v.id))
    await syncAll(cloud, [b, a], 1)
    await a.store.visits.save({ ...form, notes: 'scritta dopo' })
    await syncAll(cloud, [a, b])
    expect((await a.store.visits.get(v.id))?.notes).toBe('scritta dopo')
    expect((await b.store.visits.get(v.id))?.notes).toBe('scritta dopo')
  })

  it('T2: seduta nuova per un paziente cancellato altrove: errore chiaro, mai una seduta invisibile', async () => {
    const { cloud, a, b, p } = await setup()
    await b.store.patients.remove(p.id)
    await syncAll(cloud, [b, a])
    await expect(a.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova' } as never)).rejects.toThrow(/cancellato/)
    expect(await a.store.db.visits.count()).toBe(0)
  })
})

describe('invio', () => {
  it('I1: un file che il cloud rifiuta (troppo grande) non blocca il resto della sincronizzazione', async () => {
    const { cloud, a, b, p } = await setup()
    const doc = await a.store.docs.save({ title: 'Grande', category: 'altro', date: '2026-12-01', file: new Blob([new Uint8Array(2000)]), fileName: 'g.pdf' } as never)
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: '333' })
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'da B' } as never)
    await sync(b, cloud)
    const r = cloud.remote()
    const put = r.putBlob
    r.putBlob = async (path, bytes) => {
      if (bytes.length > 1000) throw new Error('The object exceeded the maximum allowed size')
      return put(path, bytes)
    }
    const res = await a.engine.sync(r)
    await sync(b, cloud)
    expect((await b.store.patients.get(p.id))!.phone).toBe('333')
    expect((await a.store.visits.byPatient(p.id)).map((x) => x.notes)).toContain('da B')
    // Il documento resta qui e in coda, ed è segnalato.
    expect(await a.store.docs.get(doc.id)).toBeTruthy()
    expect(await a.store.db.outbox.get(['docs', doc.id])).toBeTruthy()
    expect(res.rejected).toBe(1)
  })

  it('I2: ricollegare e modificare prima dell invio: nessun conflitto finto sugli altri telefoni', async () => {
    const { cloud, a, b, v } = await setup()
    await syncAll(cloud, [a, b])
    await a.engine.unlink()
    const r = cloud.remote()
    // Cade la rete dopo il collegamento, prima che parta qualsiasi riga.
    const getVault = r.getVault
    let calls = 0
    r.getVault = async () => {
      if (calls++) throw new Error('rete')
      return getVault()
    }
    await a.engine.link(r).catch(() => undefined)
    await tick()
    await a.store.visits.save({ ...(await a.store.visits.get(v.id))!, notes: 'dopo' })
    await syncAll(cloud, [a, b])
    expect((await b.store.visits.get(v.id))!.notes).toBe('dopo')
    expect(await b.store.conflicts.count()).toBe(0)
  })

  it('I3: la rete cade dopo la prima tabella: mai una seduta di un paziente sconosciuto sugli altri telefoni', async () => {
    const { cloud, a, b } = await setup()
    const p = await a.store.patients.save({ firstName: 'Nuovo', lastName: 'Paziente', studioIds: [] })
    await a.store.visits.save({ ...VISIT, patientId: p.id, notes: 'prima seduta' } as never)
    const r = cloud.remote()
    const push = r.push
    let calls = 0
    r.push = async (recs) => {
      if (calls++) throw new Error('rete')
      return push(recs)
    }
    await expect(a.engine.sync(r)).rejects.toThrow('rete')
    await sync(b, cloud)
    const orphans = []
    for (const v of await b.store.visits.range('2000-01-01', '2100-01-01')) if (!(await b.store.patients.get(v.patientId))) orphans.push(v.notes)
    expect(orphans).toEqual([])
  })

  it('I4: paziente cancellato mentre parte la sua modifica: la lapide porta comunque l elenco dei dati', async () => {
    const { cloud, a, b, p } = await setup()
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: '1' })
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova su B' } as never)
    const r = cloud.remote()
    // La cancellazione arriva dopo che il giro ha letto la coda e prima che legga la riga.
    const toArray = a.store.db.outbox.toArray.bind(a.store.db.outbox)
    let reads = 0
    vi.spyOn(a.store.db.outbox, 'toArray').mockImplementation((async () => {
      const all = await toArray()
      if (++reads === 3) await a.store.patients.remove(p.id)
      return all
    }) as never)
    await a.engine.sync(r)
    expect(reads).toBeGreaterThanOrEqual(3)
    vi.restoreAllMocks()
    await syncAll(cloud, [b, a, b], 2)
    for (const d of [a, b]) {
      expect(await d.store.patients.get(p.id)).toBeTruthy()
      expect((await d.store.visits.byPatient(p.id)).map((v) => v.notes)).toEqual(['nuova su B'])
    }
  })

  it('I5: ciò che il cloud rifiuta non fa ripartire subito un altro giro, e una sostituzione più piccola parte', async () => {
    const { cloud, a } = await setup()
    const base = { title: 'Grande', category: 'altro', date: '2026-12-01', fileName: 'g.pdf' }
    const doc = await a.store.docs.save({ ...base, file: new Blob([new Uint8Array(2000)]) } as never)
    const r = cloud.remote()
    const put = r.putBlob
    let tries = 0
    r.putBlob = async (path, bytes) => {
      if (bytes.length > 1000) {
        tries++
        throw new Error('The object exceeded the maximum allowed size')
      }
      return put(path, bytes)
    }
    await a.engine.sync(r)
    await a.engine.sync(r)
    expect(tries).toBe(1)
    expect(await a.engine.pendingCount()).toBe(1)
    expect(await a.engine.sendableCount()).toBe(0)
    await a.store.docs.save({ ...base, id: doc.id, file: new Blob([new Uint8Array(10)]) } as never)
    expect((await a.engine.sync(r)).rejected).toBeUndefined()
    expect(await a.engine.pendingCount()).toBe(0)
  })

  it('I6: una riga troppo grande in mezzo a un blocco: le altre partono', async () => {
    const { cloud, a, p } = await setup()
    await a.store.visits.save({ ...VISIT, patientId: p.id, notes: 'x'.repeat(5000) } as never)
    await a.store.visits.save({ ...VISIT, patientId: p.id, notes: 'piccola' } as never)
    const r = cloud.remote()
    const push = r.push
    r.push = async (recs) => {
      if (recs.some((x) => x.payload.length > 4000)) throw new Error('new row for relation "records" violates check constraint "records_payload_check"')
      return push(recs)
    }
    expect((await a.engine.sync(r)).rejected).toBe(1)
    expect([...cloud.records.values()].filter((x) => x.tbl === 'visits')).toHaveLength(2)
    expect(await a.engine.pendingCount()).toBe(1)
  })
})

describe('trovati dalla revisione indipendente', () => {
  it('R-L: l app si blocca mentre un salvataggio è in corso: il testo si salva lo stesso', async () => {
    const { a, v, passphrase } = await setup()
    const form = (await a.store.visits.get(v.id))!
    const get = a.store.db.visits.get.bind(a.store.db.visits)
    vi.spyOn(a.store.db.visits, 'get').mockImplementation((async (id: string) => {
      const r = await get(id)
      a.store.vault.lock()
      return r
    }) as never)
    await a.store.visits.save({ ...form, notes: 'ultima frase' })
    vi.restoreAllMocks()
    await a.store.vault.unlock(passphrase)
    expect((await a.store.visits.get(v.id))!.notes).toBe('ultima frase')
  })
  it('R-A: visita nuova da In poltrona, salvataggi automatici con l ultima versione salvata: la modifica di B resta', async () => {
    const { cloud, a, b, p } = await setup()
    // Come Chair.tsx persist(): modulo senza id, poi id e updatedAt dell'ultimo salvataggio.
    const form = { ...VISIT, patientId: p.id, notes: 'uno' }
    const v = await a.store.visits.save({ ...form, id: undefined } as never)
    await syncAll(cloud, [a, b], 1)
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v.id))!, notes: 'B: allergia' })
    await syncAll(cloud, [b, a], 1)
    await a.store.visits.save({ ...form, notes: 'uno due', id: v.id, updatedAt: v.updatedAt } as never)
    await syncAll(cloud, [a, b])
    expect(await openLost(b)).toEqual(['B: allergia'])
  })

  it('R-B: didascalia riscritta da un app vecchia che copia ver: non passa per nostra', async () => {
    const { a, p } = await setup()
    const ph = await a.store.photos.add({ patientId: p.id, kind: 'altro', date: '2026-12-19', caption: 'base', image: new Blob(['x']), thumb: new Blob(['y']) } as never)
    // L'app vecchia riscrive la riga tenendo ver/anc/verAt (docs/CONFLITTI-CLINICI.md).
    const row = (await a.store.db.photos.get(ph.id))! as never as Record<string, unknown>
    const sec = await import('../data/crypto/crypto')
    const old = await sec.decryptJson<Record<string, unknown>>(a.store.vault.key(), row.payload as string, sec.aad('photos', ph.id))
    const payload = await sec.encryptJson(a.store.vault.key(), { ...old, caption: 'da app vecchia' }, sec.aad('photos', ph.id))
    await a.store.db.photos.put({ ...row, payload, updatedAt: new Date(Date.now() + 5).toISOString() } as never)
    expect((await a.store.photos.get(ph.id))!.caption).toBe('da app vecchia')
    await a.store.photos.update({ ...ph, caption: 'dal modulo' } as never)
    expect((await a.store.conflicts.list()).map((c) => c.lost?.caption)).toEqual(['da app vecchia'])
  })

  it('R-C: un altra scrittura della stessa scheda assorbe la versione di B, poi salva il modulo aperto', async () => {
    const { cloud, a, b, v } = await setup()
    const form = (await a.store.visits.get(v.id))!
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v.id))!, notes: 'B: allergia' })
    await syncAll(cloud, [b, a], 1)
    await a.store.visits.save({ ...(await a.store.visits.get(v.id))!, plaqueIndex: 20 }) // es. applyField
    await a.store.visits.save({ ...form, notes: 'A modulo' })
    await syncAll(cloud, [a, b])
    expect(await openLost(b)).toEqual(['B: allergia'])
  })

  it('R-D: S14 dopo un invio caduto: la perdita è dichiarata', async () => {
    const { cloud, a, b, p } = await setup()
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova' } as never)
    await tick()
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, allergies: 'mai arrivata' })
    const r = cloud.remote()
    r.push = async () => { throw new Error('Failed to fetch') }
    await expect(a.engine.sync(r)).rejects.toThrow()
    await a.store.patients.remove(p.id)
    await syncAll(cloud, [a, b, a, b], 2)
    expect((await b.store.patients.get(p.id))!.allergies).toBeUndefined()
    expect((await b.store.conflicts.list()).map((c) => [c.tbl, c.unsentEdit])).toEqual([['patients', true]])
  })

  it('R-F: file sostituito con uno più piccolo durante un giro: può partire subito', async () => {
    const { cloud, a } = await setup()
    const base = { title: 'G', category: 'altro', date: '2026-12-01', fileName: 'g.pdf' }
    const doc = await a.store.docs.save({ ...base, file: new Blob([new Uint8Array(2000)]) } as never)
    const r = cloud.remote(), put = r.putBlob
    r.putBlob = async (x, y) => { if (y.length > 1000) throw new Error('exceeded the maximum allowed size'); return put(x, y) }
    const pull = r.pull
    let once = true
    r.pull = async (...x) => { if (once) { once = false; await a.store.docs.save({ ...base, id: doc.id, file: new Blob(['s']) } as never) } return pull(...x) }
    await a.engine.sync(r)
    expect(await a.engine.pendingCount()).toBe(1)
    expect(await a.engine.sendableCount()).toBe(1)
  })

  it('R-G: l approvazione arriva mentre un salvataggio automatico è in corso: la nota approvata resta', async () => {
    const { a, v } = await setup()
    const form = (await a.store.visits.get(v.id))!
    const approvedNote = { version: 1, hash: 'h', text: 'NOTA', sections: [], appliedFields: [], fromDraftId: 'd', sourceFingerprint: 'f', approvedAt: 'x' }
    const get = a.store.db.visits.get.bind(a.store.db.visits)
    let calls = 0
    vi.spyOn(a.store.db.visits, 'get').mockImplementation((async (id: string) => {
      const r = await get(id)
      if (++calls === 1) await a.store.visits.save({ ...form, notes: 'NOTA', approvedNote } as never)
      return r
    }) as never)
    await a.store.visits.save({ ...form, notes: 'autosave' })
    vi.restoreAllMocks()
    expect((await a.store.visits.get(v.id))!.approvedNote).toBeTruthy()
  })
})

describe('salvataggio in corso mentre i dati del telefono vengono sostituiti', () => {
  const file = () => new Blob([new Uint8Array(2000)], { type: 'image/jpeg' })
  const saves: Record<string, (s: AgendaStore, p: string) => Promise<unknown>> = {
    studio: (s) => s.studios.save({ name: 'Studio in gara', color: '#112233', weekdays: [] }),
    foto: (s, p) => s.photos.add({ patientId: p, kind: 'intraorale', date: '2026-12-19', image: file(), thumb: file() }),
    documento: (s) => s.docs.save({ title: 'Polizza', category: 'altro', date: '2026-12-19', file: file() }),
  }
  it.each(Object.keys(saves))('V1: %s, altra agenda adottata: nessuna riga illeggibile', async (what) => {
    const other = await setup()
    for (let i = 0; i < 6; i++) {
      const { store } = await freshStore()
      const engine = createSyncEngine(store, { allowTestKdf: true })
      const p = await store.patients.save({ firstName: 'Ada', lastName: 'Prova', studioIds: [] })
      const adopting = engine.adoptRemoteVault(other.cloud.remote())
      const saving = new Promise((r) => setTimeout(r, i)).then(() => saves[what](store, p.id)).catch(() => undefined)
      await Promise.all([adopting, saving])
      await store.vault.unlock(other.passphrase)
      await expect(store.studios.list()).resolves.toEqual([])
      await expect(store.photos.byPatient(p.id)).resolves.toEqual([])
      await expect(store.docs.list()).resolves.toEqual([])
    }
  })

  it('V2: "Cancella tutto" durante un salvataggio non lascia dati', async () => {
    const { store } = await freshStore()
    const saving = store.studios.save({ name: 'X', color: '#112233', weekdays: [] }).catch(() => undefined)
    await Promise.all([store.backup.wipe(), saving])
    expect(await store.db.studios.count()).toBe(0)
  })

  it('V3: un semplice blocco a metà salvataggio non perde il testo, neanche dopo il cambio frase', async () => {
    const { store, passphrase } = await freshStore()
    const p = await store.patients.save({ firstName: 'Ada', lastName: 'Prova', studioIds: [] })
    await store.vault.changePassphrase(passphrase, 'una frase del tutto nuova')
    const saving = store.visits.save({ ...VISIT, patientId: p.id, notes: 'ultime parole' } as never)
    store.vault.lock()
    const v = await saving
    await store.vault.unlock('una frase del tutto nuova')
    expect((await store.visits.get(v.id))!.notes).toBe('ultime parole')
  })
})
