// @vitest-environment node
/**
 * Backup, esportazione e ripristino: difetti trovati nella verifica del 23 dicembre 2026.
 * Solo dati inventati.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, VaultReplacedError, type AgendaStore } from './dexieStore'
import { freshStore } from '../test/helpers'
import { eachBackupRow } from './backupFormat'
import type { BackupFile } from './types'

let n = 0
const newName = () => `bk-${Date.now()}-${n++}`
const open = (dbName: string) => createDexieStore({ dbName, fastKdfForTests: true })
const copy = (f: BackupFile) => JSON.parse(JSON.stringify(f)) as BackupFile
const names = async (s: AgendaStore) => (await s.patients.list()).map((p) => p.firstName).sort()
const paz = (firstName: string) => ({ firstName, lastName: 'Prova', studioIds: [] })
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 5))
}
afterEach(() => vi.restoreAllMocks())

/** Due schede dello stesso dispositivo (stesso database), entrambe aperte. */
async function twoTabs() {
  const dbName = newName()
  const a = open(dbName)
  await a.vault.setUp('frase segreta di prova')
  await a.patients.save(paz('Lia'))
  const b = open(dbName)
  await b.vault.unlock('frase segreta di prova')
  return { a, b }
}
async function otherAgenda() {
  const { store } = await freshStore()
  await new Promise((r) => setTimeout(r, 3))
  await store.patients.save(paz('Altra'))
  return copy(await store.backup.exportAll())
}

describe('chiave "apri senza frase" e istantanee', () => {
  const keysOnDisk = async (s: AgendaStore) => {
    const live = (await s.db.table('vault').toArray()) as { key?: unknown }[]
    const snap = (await s.db.recoveryRows.where('snap').above('').toArray()).filter((r) => r.tbl === 'vault').map((r) => r.row as { key?: unknown })
    return [...live, ...snap].filter((r) => r.key).length
  }

  it('attivato il blocco, sul dispositivo non resta nessuna copia usabile della chiave (nemmeno nelle istantanee)', async () => {
    const { store, passphrase } = await freshStore()
    await store.patients.save(paz('Lia'))
    const file = copy(await store.backup.exportAll())
    await store.backup.importAll(file, { passphrase })
    await store.vault.setLockOnOpen(true)
    expect(await keysOnDisk(store)).toBe(0)
  })

  it('un’istantanea fatta da una versione precedente, con la chiave dentro, viene ripulita all’apertura', async () => {
    const dbName = newName()
    const old = open(dbName)
    await old.vault.setUp('frase segreta di prova')
    const row = await old.db.table('vault').get('device')
    expect(row.key).toBeTruthy()
    await old.db.recovery.put({ id: 's1', seq: 1, at: new Date().toISOString(), reason: 'import', rows: 1 })
    await old.db.recoveryRows.add({ snap: 's1', tbl: 'vault', row })
    old.db.close()
    const s = open(dbName)
    await s.vault.openFromDevice()
    expect((await s.db.recoveryRows.toArray()).filter((r) => (r.row as { key?: unknown }).key)).toHaveLength(0)
    expect(s.vault.unlocked).toBe(true) // la preferenza viva non cambia
  })

  it('annullare un ripristino non spegne il blocco attivato nel frattempo', async () => {
    const { store, passphrase } = await freshStore()
    await store.patients.save(paz('Lia'))
    await store.backup.importAll(copy(await store.backup.exportAll()), { passphrase })
    await store.vault.setLockOnOpen(true)
    const [snap] = await store.backup.snapshots()
    await store.backup.undoRestore(snap.id)
    expect(await store.vault.lockOnOpen()).toBe(true)
    expect(await store.vault.openFromDevice()).toBe(false)
  })

  it('annullare un ripristino non azzera l’attesa dopo i tentativi sbagliati', async () => {
    const { store, passphrase } = await freshStore()
    await store.patients.save(paz('Lia'))
    await store.backup.importAll(copy(await store.backup.exportAll()), { passphrase })
    const [snap] = await store.backup.snapshots()
    for (let i = 0; i < 5; i++) await store.vault.unlock('frase sbagliata!').catch(() => {})
    expect(await store.vault.waitMs()).toBeGreaterThan(0)
    await store.backup.undoRestore(snap.id)
    expect(await store.vault.waitMs()).toBeGreaterThan(0)
  })
})

describe('due schede aperte e dati sostituiti con quelli di un’altra agenda', () => {
  it('la scheda rimasta indietro non scrive righe illeggibili e si blocca', async () => {
    const { a, b } = await twoTabs()
    const file = await otherAgenda()
    await a.backup.importAll(file, { passphrase: 'frase segreta di prova' })
    await b.patients.save(paz('Fantasma')).catch(() => {})
    expect(await names(a)).toEqual(['Altra'])
    await until(() => !b.vault.unlocked)
    expect(b.vault.unlocked).toBe(false)
  })

  it('nessuna scrittura con la chiave vecchia, anche se l’avviso tra schede non arriva', async () => {
    const real = globalThis.BroadcastChannel
    vi.stubGlobal('BroadcastChannel', undefined)
    const { a, b } = await twoTabs()
    vi.stubGlobal('BroadcastChannel', real)
    const img = new Blob([new Uint8Array([1, 2])], { type: 'image/jpeg' })
    const p = (await b.patients.list())[0]
    const ph = await b.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img, thumb: img })
    await a.backup.importAll(await otherAgenda(), { passphrase: 'frase segreta di prova' })
    await expect(b.patients.save(paz('Fantasma'))).rejects.toThrow()
    await expect(b.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img, thumb: img })).rejects.toThrow()
    await expect(b.photos.update(ph)).rejects.toThrow()
    await expect(b.docs.save({ title: 'x', category: 'altro', file: img, fileName: 'x' } as never)).rejects.toThrow()
    expect(await a.db.photos.count()).toBe(0)
    expect(await a.db.docs.count()).toBe(0)
    expect(await names(a)).toEqual(['Altra'])
  })

  it('nessuna cancellazione con la chiave vecchia: i dati nuovi restano e in coda non va nessuna lapide', async () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const { a, b } = await twoTabs()
    vi.unstubAllGlobals()
    const p = (await b.patients.list())[0]
    const v = await b.visits.save({ patientId: p.id, date: '2026-12-14', studioId: 's', treatmentTypeId: 't', notes: 'nota' } as never)
    // L'altra agenda ha gli stessi id (per esempio un ripristino della stessa cartella con una chiave nuova).
    const rows = { patients: await a.db.patients.toArray(), visits: await a.db.visits.toArray() }
    await a.backup.importAll(await otherAgenda(), { passphrase: 'frase segreta di prova' })
    await a.db.patients.bulkPut(rows.patients)
    await a.db.visits.bulkPut(rows.visits)
    const queue = await a.db.outbox.toArray()
    await expect(b.visits.remove(v.id)).rejects.toThrow(VaultReplacedError)
    await until(() => !b.vault.unlocked)
    await b.vault.unlock('frase segreta di prova')
    // Sbloccata sull'agenda nuova la cancellazione vale; con la chiave vecchia no.
    await b.visits.remove(v.id)
    expect(await a.db.visits.get(v.id)).toBeUndefined()
    expect(await a.db.patients.get(p.id)).toBeTruthy()
    expect(await a.db.outbox.count()).toBe(queue.length + 1)
  })

  it('stessa cosa cancellando un paziente: niente lapide e niente tolto dalle copie di recupero', async () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const { a, b } = await twoTabs()
    vi.unstubAllGlobals()
    const p = (await b.patients.list())[0]
    await a.backup.importAll(await otherAgenda(), { passphrase: 'frase segreta di prova' })
    const queue = await a.db.outbox.toArray()
    const kept = await a.db.recoveryRows.count()
    expect(kept).toBeGreaterThan(0)
    await expect(b.patients.remove(p.id)).rejects.toThrow(VaultReplacedError)
    expect(await a.db.outbox.toArray()).toEqual(queue)
    expect(await a.db.recoveryRows.count()).toBe(kept)
    expect(await names(a)).toEqual(['Altra'])
  })

  it('la scheda rimasta indietro non produce un backup che nessuno potrà mai aprire', async () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const { a, b } = await twoTabs()
    vi.unstubAllGlobals()
    await a.backup.importAll(await otherAgenda(), { passphrase: 'frase segreta di prova' })
    await expect(b.backup.exportAll()).rejects.toThrow()
  })

  it('stessa agenda ripristinata in una scheda: l’altra continua a lavorare', async () => {
    const { a, b } = await twoTabs()
    await a.backup.importAll(copy(await a.backup.exportAll()), { passphrase: 'frase segreta di prova' })
    await new Promise((r) => setTimeout(r, 30))
    expect(b.vault.unlocked).toBe(true)
    await b.patients.save(paz('Nuova'))
    expect(await names(a)).toEqual(['Lia', 'Nuova'])
  })
})

describe('data dell’ultimo backup', () => {
  it('preparare il file non basta: il backup conta solo quando è stato consegnato', async () => {
    const { store } = await freshStore()
    const file = await store.backup.exportAll()
    expect((await store.settings.get()).lastBackupAt).toBeUndefined()
    await store.backup.markExported(file.exportedAt)
    expect((await store.settings.get()).lastBackupAt).toBe(file.exportedAt)
  })

  it('dopo un ripristino l’ultimo backup è quello appena ripristinato, non quello prima ancora', async () => {
    const { store, passphrase } = await freshStore()
    await store.settings.save({ ...(await store.settings.get()), lastBackupAt: '2026-01-01T10:00:00.000Z' })
    const file = copy(await store.backup.exportAll())
    const other = open(newName())
    await other.backup.importAll(file, { passphrase })
    expect((await other.settings.get()).lastBackupAt).toBe(file.exportedAt)
  })

  it('un altro telefono non risulta iscritto alla notifica ad app chiusa solo perché lo era quello del backup', async () => {
    const { store, passphrase } = await freshStore()
    await store.settings.save({ ...(await store.settings.get()), pushMorning: true, userName: 'Prova' })
    const file = copy(await store.backup.exportAll())
    const other = open(newName())
    await other.backup.importAll(file, { passphrase })
    expect((await other.settings.get()).pushMorning).toBeFalsy()
    expect((await other.settings.get()).userName).toBe('Prova')
    // Sullo stesso telefono l'iscrizione c'è ancora.
    await store.backup.importAll(file, { passphrase })
    expect((await store.settings.get()).pushMorning).toBe(true)
  })
})

describe('file rovinati o incompleti', () => {
  const broken: [string, (f: BackupFile) => unknown][] = [
    ['null', () => null],
    ['senza cassaforte', (f) => ({ ...f, vault: undefined })],
    ['senza dati', (f) => ({ ...f, data: undefined })],
    ['dati tagliati', (f) => ({ ...f, data: f.data.slice(0, f.data.length / 2) })],
    ['data del file cambiata', (f) => ({ ...f, exportedAt: '2020-01-01T00:00:00.000Z' })],
    ['un carattere cambiato', (f) => ({ ...f, data: f.data.slice(0, 60) + (f.data[60] === 'A' ? 'B' : 'A') + f.data.slice(61) })],
    ['caratteri non validi', (f) => ({ ...f, data: 'v1.@@@@' })],
  ]
  it.each(broken)('%s: messaggio comprensibile, nessun dato toccato, nessuna istantanea', async (_n, spoil) => {
    const { store, passphrase } = await freshStore()
    await store.patients.save(paz('Lia'))
    const file = copy(await store.backup.exportAll())
    await expect(store.backup.importAll(spoil(file) as BackupFile, { passphrase })).rejects.toThrow(/backup|Parametri di sicurezza/i)
    expect(await names(store)).toEqual(['Lia'])
    expect(await store.backup.snapshots()).toHaveLength(0)
  })

  it('frase sbagliata: lo dice, senza confonderla con un file rovinato', async () => {
    const { store } = await freshStore()
    const file = copy(await store.backup.exportAll())
    await expect(store.backup.importAll(file, { passphrase: 'un’altra frase' })).rejects.toThrow('Frase segreta non corretta.')
  })
})

describe('file .agenda scritto a pezzi', () => {
  it('stesso formato di prima: si ripristina, foto comprese, e non contiene nomi in chiaro', async () => {
    const { store, passphrase } = await freshStore()
    const p = await store.patients.save(paz('Serafina-Prova'))
    const bytes = crypto.getRandomValues(new Uint8Array(50_001))
    const ph = await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: new Blob([bytes], { type: 'image/jpeg' }), thumb: new Blob([new Uint8Array([1])]) })
    await store.docs.save({ title: 'Doc', category: 'altro', date: '2026-12-14', file: new Blob([new Uint8Array([5, 6])], { type: 'application/pdf' }), fileName: 'x.pdf' } as never)
    const { blob, exportedAt } = await store.backup.exportFile()
    const text = await blob.text()
    expect(text).not.toContain('Serafina-Prova')
    const file = JSON.parse(text) as BackupFile
    expect(Object.keys(file)).toEqual(['app', 'format', 'version', 'exportedAt', 'vault', 'data'])
    expect(file.exportedAt).toBe(exportedAt)
    const other = open(newName())
    await other.backup.importAll(blob, { passphrase }) // il file così com'è
    expect(await names(other)).toEqual(['Serafina-Prova'])
    expect(new Uint8Array(await (await other.photos.image(ph.id))!.arrayBuffer())).toEqual(bytes)
    expect(await other.docs.list()).toHaveLength(1)
  })

  it('agenda vuota: il file è valido e si ripristina', async () => {
    const { store, passphrase } = await freshStore()
    const file = JSON.parse(await (await store.backup.exportFile()).blob.text()) as BackupFile
    const other = open(newName())
    await other.backup.importAll(file, { passphrase })
    expect(await other.backup.isEmpty()).toBe(true)
  })
})

describe('lettura a pezzi', () => {
  const rows = (v: unknown, text = JSON.stringify(v)) => {
    const out: Record<string, unknown[]> = {}
    eachBackupRow(new TextEncoder().encode(text), (t) => void (out[t] ??= []), (t, r) => void out[t].push(r))
    return out
  }
  it('stesso risultato di JSON.parse con virgolette, barre, accenti, parentesi nel testo e tabelle vuote', () => {
    const v = {
      a: [{ id: '1', x: 'dice "ok" \\\\', y: '}],[{', z: ['à', { q: [] }] }, { id: '2', x: '\\' }],
      vuota: [],
      'con "virgolette"': [{ e: '🦷\u2028\n' }],
    }
    expect(rows(v)).toEqual(v)
    expect(rows(v, JSON.stringify(v, null, 2))).toEqual(v)
    expect(rows({})).toEqual({})
  })
  it.each(['', '{', '[]', '{"a":{}}', '{"a":[{"id":"1"}', '{"a":[{"id":"1}]}', '{"a":[1]}', '{"a":[]}x', '{"a":[{} {}]}'])('contenuto non valido %j: errore', (t) => {
    expect(() => rows(null, t)).toThrow()
  })
  it('un file tagliato a metà, o che non è un backup, viene rifiutato con un messaggio chiaro', async () => {
    const { store, passphrase } = await freshStore()
    await store.patients.save(paz('Lia'))
    const { blob } = await store.backup.exportFile()
    for (const cut of [0.3, 0.6, 0.99]) await expect(store.backup.importAll(blob.slice(0, Math.floor(blob.size * cut)), { passphrase })).rejects.toThrow(/backup/)
    await expect(store.backup.importAll(new Blob(['ciao']), { passphrase })).rejects.toThrow('non è un backup')
    await expect(store.backup.importAll(new Blob([]), { passphrase })).rejects.toThrow('non è un backup')
    expect(await names(store)).toEqual(['Lia'])
  })
  it('un file risalvato da un altro programma (spazi e ordine diversi) si apre lo stesso', async () => {
    const { store, passphrase } = await freshStore()
    await store.patients.save(paz('Lia'))
    const { data, ...rest } = await store.backup.exportAll()
    const other = open(newName())
    await other.backup.importAll(new Blob([JSON.stringify({ data, ...rest }, null, 2)]), { passphrase })
    expect(await names(other)).toEqual(['Lia'])
  })
})

describe('blocco all’apertura', () => {
  it('collegare un’altra agenda del cloud non spegne il blocco scelto su questo telefono', async () => {
    const { store } = await freshStore()
    await store.patients.save(paz('Lia'))
    await store.vault.setLockOnOpen(true)
    await store.backup.wipe({ snapshot: 'adopt', keepSnapshots: true })
    expect(await store.vault.lockOnOpen()).toBe(true)
    // "Cancella tutto" invece riparte da zero.
    await store.backup.wipe()
    expect(await store.db.table('vault').count()).toBe(0)
  })

  it('attivato in una scheda, vale subito anche nelle altre già aperte', async () => {
    const { a, b } = await twoTabs()
    expect(b.vault.requireUnlock).toBe(false)
    await a.vault.setLockOnOpen(true)
    await until(() => b.vault.requireUnlock)
    expect(b.vault.requireUnlock).toBe(true)
    expect(b.vault.unlocked).toBe(true)
  })
})

describe('dalla revisione indipendente', () => {
  it('la notifica ad app chiusa resta segnata dopo un annullamento e dopo il collegamento a un’altra agenda', async () => {
    const { store, passphrase } = await freshStore()
    await store.patients.save(paz('Lia'))
    const file = copy(await store.backup.exportAll())
    await store.backup.importAll(file, { passphrase }) // l'istantanea non ha impostazioni salvate
    await store.settings.save({ ...(await store.settings.get()), pushMorning: true })
    await store.backup.undoRestore((await store.backup.snapshots())[0].id)
    expect((await store.settings.get()).pushMorning).toBe(true)
    await store.backup.wipe({ snapshot: 'adopt', keepSnapshots: true })
    expect((await store.settings.get()).pushMorning).toBe(true)
  })

  it('una scheda ferma alla schermata iniziale si accorge che l’agenda è stata creata altrove', async () => {
    const dbName = newName()
    const a = open(dbName)
    const b = open(dbName)
    await b.vault.refresh()
    let told = 0
    b.vault.onChange(() => void told++)
    await a.vault.setUp('frase segreta di prova')
    await until(() => told > 0)
    expect(told).toBeGreaterThan(0)
    expect(b.vault.unlocked).toBe(false)
  })

  it('file che il telefono non riesce a leggere: messaggio in italiano, senza dirlo rovinato', async () => {
    const { store, passphrase } = await freshStore()
    const bad = new Blob(['x'])
    bad.slice = () => Object.assign(new Blob(['x']), { text: () => Promise.reject(new DOMException('nope', 'NotReadableError')) })
    await expect(store.backup.importAll(bad, { passphrase })).rejects.toThrow('non si riesce a leggere')
  })
})
