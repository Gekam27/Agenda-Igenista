/// <reference types="vite/client" />
/**
 * QA Fasi 2 e 3 (Agente 3): ADATTATORE unico tra gli scenari QA e il codice degli Agenti 1 (persistenza) e 2
 * (motore di riorganizzazione). Scritto dal contratto (docs/in-poltrona/FASI2-3-CONTRATTO.md) PRIMA del codice.
 *
 * Dove il contratto lascia aperto un nome o una firma, la scelta è isolata QUI: dopo l'unione dei rami si corregge
 * questo file e basta. Gli scenari usano solo le facciate `QaMgr`, `QaDrafts`, `QaChair`, `QaEngine` e `QaEnv`.
 *
 * Guardia degli import (src/domain/chair/testing/importGuard.ts): questo file NON è un test, quindi non importa
 * nulla dal motore degli appunti e non nomina i suoi tipi. I moduli arrivano dai file di test, che li caricano
 * con `import.meta.glob` pigro (QA_GLOB, da copiare identico in testa a ogni file di test) e li passano a `Qa`.
 * Finché i moduli della Fase 2/3 non esistono il progetto compila lo stesso e gli scenari falliscono con un
 * messaggio chiaro "QA23: esportazione assente".
 *
 * ASSUNZIONI (P = persistenza / Fase 2, M = motore / Fase 3). Tutte da verificare all'unione.
 *  P1  Il repository Dexie si chiama `DexieChairRepository` (classe) o `createDexieChairRepository` (fabbrica) e
 *      riceve lo store (`AgendaStore`) come unico argomento. In alternativa lo store espone `store.chair` con un
 *      manager già pronto (`store.chair.manager` / `store.chair.sessions`, o `store.chair` stesso se ha
 *      `segments.add` e `start`): in quel caso si usa quello (un solo manager per database, niente cache doppie).
 *  P2  Il manager è la classe della Fase 1 (esportazione il cui nome finisce per "SessionManager"), costruita con
 *      `{ repo, now, newId }`; firme dei comandi invariate rispetto alla Fase 1 (SessionRef ovunque).
 *  P3  Nuovi metodi del manager: `unfinished()`, `discard(ref)`, `retryPending()`; lo stato "salvataggio in
 *      sospeso" si legge da uno fra `salvataggioInSospeso` (booleano, funzione(visitId), Set o array di visitId),
 *      `pendingSave(visitId)`, `hasPendingSave(visitId)`, `isPending(visitId)`, `saveState(visitId)`.
 *  P4  Voce di `unfinished()`: `{ visitId, patientId, status, … }` con un conteggio degli appunti (prima chiave
 *      numerica fra count/segments/appunti/notes…) e un'indicazione dell'età: una chiave/valore che contiene
 *      "avviso"/"warn" (≥ 7 giorni) o "elimin"/"delete" (≥ 30 giorni). Vedi `normalizeUnfinished`.
 *  P5  Repository delle bozze (Fase 2, payload opaco): `DexieChairDraftRepository` / `ChairDraftRepository` /
 *      `createChairDraftRepository` (con lo store) o `store.chair.drafts`; metodi save|put, list|byVisit,
 *      latest|last, previous|prev, next, remove|removeVisit|deleteForVisit.
 *  P6  Tabelle Dexie `chairSessions` e `chairDrafts` (nomi del contratto), colonne in chiaro solo
 *      `id, patientId, status, updatedAt, owner` (+ `visitId, version` per le bozze, `createdAt` ammesso),
 *      payload `v1.` cifrato con AAD `aad(tabella, id)`.
 *  M1  API per Codex su `store.chair` (contratto Fase 3 §9, architettura §9.1): `compose(visitId)`,
 *      `draft.moveItem(draftId, itemId, section)`, `draft.editItem(draftId, itemId, text)`,
 *      `draft.addItem(draftId, { section, text })`, `draft.removeItem(draftId, itemId)`, `draft.undo(visitId)`,
 *      `draft.redo(visitId)`, `approve(draftId, { applyFields })`, `amend(visitId, { draftId, reason })`,
 *      `applyField(visitId, field)`, `outputs(visitId)`, `approvalStatus(visitId)`; ultima bozza con
 *      `draft.current(visitId)` | `draft.latest(visitId)` | `currentDraft(visitId)`. Se `store.chair` manca si cerca
 *      una fabbrica `createChairApi` / `createChairService` / `ChairService` costruita con lo store.
 *  M2  Bozza `{ id, version, parentId?, status, items, warnings }`; voce `{ id, section, text, display?, sources:
 *      [{ segmentId, segmentVersion, span: [a, b] }], flags: [{ kind, … }], origin, proposedField? }` con i nomi di
 *      sezione e di flag del contratto ('fonte-cambiata' per le voci manuali la cui fonte è cambiata).
 *  M3  Motore puro in organize/: `organize(segmenti attivi)` (anche async) che restituisce le voci o una bozza con
 *      `items`; `validateDraft(segmenti, voci)` che restituisce `{ ok, errors }` (o lancia). Vedi `QaEngine`.
 *  M4  `ApprovedNote` nella Visit come `visit.approvedNote` (architettura §5.3), con `version`, `sections`,
 *      `sourceFingerprint`, `appliedFields`, `amends`, `hash`; `Visit.notes` = testo approvato.
 *  M5  `approvalStatus` restituisce una stringa o `{ status, sections }`: 'da-riapprovare' quando le fonti cambiano.
 *  M6  `outputs` restituisce `{ notaStudio, riepilogoPaziente, promemoriaPersonali, campiStrutturati, daMonitorare }`.
 *  M7  L'approvazione può essere rifiutata finché ci sono voci da risolvere (architettura §9.2 inv. 4): `approveAll`
 *      prova prima così com'è, poi sposta le voci 'da_classificare' (non personali) in 'osservazioni' e riprova.
 */
import { createDexieStore, type AgendaStore } from '../../../data/dexieStore'
import { aad, decryptJson } from '../../../data/crypto/crypto'
import type { SegmentSource, Visibility } from '../types'

// ---------------------------------------------------------------------------------------------
// Caricamento pigro dei moduli
// ---------------------------------------------------------------------------------------------

/** Mappa restituita da import.meta.glob (pigro) nel file di test. */
export type Loaders = Record<string, () => Promise<unknown>>
// oxlint-disable-next-line typescript/no-explicit-any
type Obj = Record<string, any>
type Fn = (...args: unknown[]) => unknown

export const SECTIONS = [
  'prestazioni',
  'osservazioni',
  'riferito',
  'indici',
  'domiciliari',
  'monitorare',
  'richiamo',
  'da_classificare',
  'personali',
] as const
export type QaSection = (typeof SECTIONS)[number]
export const CLINICAL_SECTIONS = SECTIONS.filter((s) => s !== 'personali')

export const CHAIR_TABLES = ['chairSessions', 'chairDrafts'] as const

function isClass(f: unknown): boolean {
  return typeof f === 'function' && /^class[\s{]/.test(Function.prototype.toString.call(f))
}
function make(f: unknown, ...args: unknown[]): Obj {
  if (isClass(f)) return new (f as new (...a: unknown[]) => Obj)(...args)
  return (f as Fn)(...args) as Obj
}
function fnOf(obj: Obj | undefined, names: string[]): Fn | undefined {
  if (!obj) return undefined
  for (const n of names) if (typeof obj[n] === 'function') return (obj[n] as Fn).bind(obj)
  return undefined
}
function must(obj: Obj | undefined, names: string[], what: string): Fn {
  const f = fnOf(obj, names)
  if (!f) throw new Error(`QA23 adapter: ${what}: nessun metodo fra ${names.join(', ')} (chiavi: ${obj ? Object.keys(obj).join(', ') : 'oggetto assente'})`)
  return f
}

export class Qa {
  readonly loaders: Loaders
  private cache?: Promise<Array<[string, Obj]>>
  constructor(loaders: Loaders) {
    this.loaders = loaders
  }

  /** Tutti i moduli caricati (quelli che non si caricano vengono saltati con un avviso nel messaggio d'errore). */
  modules(): Promise<Array<[string, Obj]>> {
    this.cache ??= Promise.all(
      Object.entries(this.loaders).map(async ([k, l]): Promise<[string, Obj]> => {
        try {
          return [k, (await l()) as Obj]
        } catch (e) {
          return [k, { __loadError: String(e) }]
        }
      }),
    )
    return this.cache
  }

  /** Prima esportazione con uno dei nomi (in ordine di preferenza), in qualunque modulo; undefined se assente. */
  async tryFind(names: (string | RegExp)[]): Promise<unknown> {
    const mods = await this.modules()
    for (const n of names) {
      for (const [, m] of mods) {
        if (typeof n === 'string') {
          if (m[n] !== undefined) return m[n]
        } else {
          for (const k of Object.keys(m)) if (n.test(k)) return m[k]
        }
      }
    }
    return undefined
  }

  async find(names: (string | RegExp)[], what: string): Promise<unknown> {
    const x = await this.tryFind(names)
    if (x === undefined) {
      const files = (await this.modules()).map(([k]) => k.replace(/^.*\/(src|chair)\//, '')).join(', ')
      throw new Error(`QA23: esportazione assente per ${what} (cercati: ${names.join(', ')}). Moduli visti: ${files}`)
    }
    return x
  }
}

// ---------------------------------------------------------------------------------------------
// Forme normalizzate
// ---------------------------------------------------------------------------------------------

export interface Ref {
  visitId: string
  patientId: string
}
export interface QaVersionLike {
  text: string
  visibility?: Visibility
}
export interface QaSeg {
  id: string
  visitId: string
  patientId: string
  seq: number
  text: string
  deleted: boolean
  visibility: Visibility
  /** Cronologia (versions della Fase 1). */
  history: QaVersionLike[]
}
export interface QaSess {
  visitId: string
  patientId: string
  status: 'attiva' | 'in-pausa' | 'chiusa'
  segments: QaSeg[]
  undo: unknown[]
  redo: unknown[]
  raw: Obj
}
export function toSess(raw: unknown): QaSess | undefined {
  if (!raw) return undefined
  const r = raw as Obj
  return {
    visitId: r.visitId,
    patientId: r.patientId,
    status: r.status,
    undo: r.undo ?? [],
    redo: r.redo ?? [],
    raw: r,
    segments: ((r.segments ?? []) as Obj[]).map((s) => ({
      id: s.id,
      visitId: s.visitId,
      patientId: s.patientId,
      seq: s.seq,
      text: s.text,
      deleted: !!s.deleted,
      visibility: s.visibility,
      history: (s['versions'] ?? []) as QaVersionLike[],
    })),
  }
}
/** Appunti attivi in ordine. */
export function live(s: QaSess | undefined): QaSeg[] {
  return (s?.segments ?? []).filter((x) => !x.deleted).sort((a, b) => a.seq - b.seq)
}

export interface QaUnfinished {
  visitId: string
  patientId: string
  status?: string
  count?: number
  level: 'nessuno' | 'avviso' | 'eliminazione'
  raw: Obj
}
export function normalizeUnfinished(raw: Obj): QaUnfinished {
  let level: QaUnfinished['level'] = 'nessuno'
  let count: number | undefined
  const visit = (o: Obj, depth: number) => {
    for (const [k, v] of Object.entries(o)) {
      const key = k.toLowerCase()
      if (count === undefined && typeof v === 'number' && /count|segment|appunt|notes|numero/.test(key)) count = v
      if (count === undefined && Array.isArray(v) && /segment|appunt/.test(key)) count = v.length
      const elim = /elimin|delete|purge|scart/
      const warn = /avviso|warn|stale|vecchi/
      if (v === true && elim.test(key)) level = 'eliminazione'
      else if (v === true && warn.test(key) && level === 'nessuno') level = 'avviso'
      if (typeof v === 'string' && /remind|promemoria|level|livello|eta|age|stato|alert/.test(key)) {
        if (elim.test(v)) level = 'eliminazione'
        else if (warn.test(v) && level === 'nessuno') level = 'avviso'
      }
      if (v && typeof v === 'object' && !Array.isArray(v) && depth < 2) visit(v as Obj, depth + 1)
    }
  }
  visit(raw, 0)
  const sess = raw.session as Obj | undefined
  return {
    visitId: raw.visitId ?? sess?.visitId,
    patientId: raw.patientId ?? sess?.patientId,
    status: raw.status ?? sess?.status,
    count,
    level,
    raw,
  }
}

// ---------------------------------------------------------------------------------------------
// Manager (Fase 1 + Fase 2)
// ---------------------------------------------------------------------------------------------

export interface AddInput {
  id?: string
  text: string
  source?: SegmentSource
  visibility?: Visibility
}

export interface QaMgr {
  start(ref: Ref): Promise<QaSess>
  get(visitId: string): Promise<QaSess | undefined>
  list(): Promise<QaSess[]>
  add(ref: Ref, input: AddInput): Promise<QaSeg>
  update(ref: Ref, id: string, text: string): Promise<unknown>
  remove(ref: Ref, id: string): Promise<unknown>
  restore(ref: Ref, id: string): Promise<unknown>
  reorder(ref: Ref, ids: string[]): Promise<unknown>
  setVisibility(ref: Ref, id: string, v: Visibility): Promise<unknown>
  pause(ref: Ref): Promise<unknown>
  resume(ref: Ref): Promise<unknown>
  close(ref: Ref): Promise<unknown>
  undo(ref: Ref): Promise<unknown>
  redo(ref: Ref): Promise<unknown>
  notesForVisit(visitId: string): Promise<string>
  unfinished(): Promise<QaUnfinished[]>
  discard(ref: Ref): Promise<unknown>
  retryPending(): Promise<unknown>
  pending(visitId: string): Promise<boolean>
  raw: Obj
}

function wrapManager(m: Obj): QaMgr {
  const seg = m.segments as Obj
  return {
    raw: m,
    start: async (r) => toSess(await must(m, ['start'], 'start')(r.visitId, r.patientId)) as QaSess,
    get: async (v) => toSess(await must(m, ['get'], 'get')(v)),
    list: async () => ((await must(m, ['list'], 'list')()) as unknown[]).map((x) => toSess(x) as QaSess),
    add: async (r, input) => {
      const out = (await must(seg, ['add'], 'segments.add')(r, { source: 'tastiera', ...input })) as Obj
      const s = out && Array.isArray(out.segments) ? (toSess(out) as QaSess).segments.at(-1) : undefined
      if (s) return s
      return { ...(out as QaSeg), history: (out?.['versions'] ?? []) as QaVersionLike[] }
    },
    update: async (r, id, text) => must(seg, ['update'], 'segments.update')(r, id, text),
    remove: async (r, id) => must(seg, ['remove'], 'segments.remove')(r, id),
    restore: async (r, id) => must(seg, ['restore'], 'segments.restore')(r, id),
    reorder: async (r, ids) => must(seg, ['reorder'], 'segments.reorder')(r, ids),
    setVisibility: async (r, id, v) => must(seg, ['setVisibility'], 'segments.setVisibility')(r, id, v),
    pause: async (r) => must(m, ['pause'], 'pause')(r),
    resume: async (r) => must(m, ['resume'], 'resume')(r),
    close: async (r) => must(m, ['close'], 'close')(r),
    undo: async (r) => must(m, ['undo'], 'undo')(r),
    redo: async (r) => must(m, ['redo'], 'redo')(r),
    notesForVisit: async (v) => String(await must(m, ['notesForVisit'], 'notesForVisit')(v)),
    unfinished: async () => ((await must(m, ['unfinished', 'listUnfinished'], 'unfinished')()) as Obj[]).map(normalizeUnfinished),
    discard: async (r) => must(m, ['discard', 'discardSession'], 'discard')(r),
    retryPending: async () => must(m, ['retryPending', 'retry', 'flushPending'], 'retryPending')(),
    pending: async (visitId) => {
      const v = m.salvataggioInSospeso
      if (typeof v === 'boolean') return v
      if (typeof v === 'function') return !!(await (v as Fn).call(m, visitId))
      if (v instanceof Set) return v.has(visitId)
      if (Array.isArray(v)) return v.includes(visitId)
      if (v && typeof v === 'object') return !!(v as Obj)[visitId]
      const f = fnOf(m, ['pendingSave', 'hasPendingSave', 'isPending', 'isSavePending'])
      if (f) return !!(await f(visitId))
      const st = fnOf(m, ['saveState', 'status', 'persistence'])
      if (st) {
        const o = (await st(visitId)) as Obj | undefined
        return !!(o?.salvataggioInSospeso ?? o?.pending)
      }
      throw new Error('QA23 adapter: stato salvataggioInSospeso non leggibile dal manager')
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Ambiente: store Dexie vero (fake-indexeddb) + manager persistente; ricarica = nuovo store sullo stesso DB
// ---------------------------------------------------------------------------------------------

export interface QaClock {
  now: () => number
  advance(ms: number): void
  set(ms: number): void
}
export function clock(start = Date.UTC(2026, 11, 22, 9, 0, 0)): QaClock {
  let t = start
  return { now: () => t, advance: (ms) => void (t += ms), set: (ms) => void (t = ms) }
}

export const PASSPHRASE = 'frase segreta di prova qa23'
let dbCounter = 0

export interface QaEnv {
  qa: Qa
  store: AgendaStore
  dbName: string
  clock: QaClock
  m: QaMgr
  /** API per Codex della Fase 3 (store.chair o fabbrica), caricata alla prima richiesta. */
  chair(): Promise<QaChair>
  drafts(): Promise<QaDrafts>
  /** Chiusura accidentale: nuovo store sullo STESSO database, sblocco con la frase, nuovo manager. */
  reload(): Promise<QaEnv>
  /** Righe grezze di una tabella Dexie (vuoto se la tabella non esiste). */
  rows(table: string): Promise<Obj[]>
  /** Decifra il payload di una riga di una tabella cifrata (AAD tabella:id:v1). */
  decrypt(table: string, row: Obj): Promise<Obj>
}

export interface EnvOptions {
  dbName?: string
  clock?: QaClock
  /** false = non configura la cassaforte (database esistente: la sblocca). */
  fresh?: boolean
}

async function buildManager(qa: Qa, store: AgendaStore, c: QaClock): Promise<QaMgr> {
  const ns = (store as unknown as Obj).chair as Obj | undefined
  for (const cand of [ns?.manager, ns?.sessions, ns?.session, ns]) {
    if (cand && typeof cand.start === 'function' && typeof cand.segments?.add === 'function') return wrapManager(cand)
  }
  const Repo = await qa.find(['DexieChairRepository', 'createDexieChairRepository', 'createChairRepository'], 'repository Dexie delle sedute (P1)')
  const repo = make(Repo, store)
  const M = await qa.find([/SessionManager$/], 'manager delle sedute (P2)')
  let n = 0
  const newId = () => `qa23-${Math.random().toString(36).slice(2, 8)}-${++n}`
  return wrapManager(make(M, { repo, now: c.now, newId }))
}

export async function openEnv(qa: Qa, opts: EnvOptions = {}): Promise<QaEnv> {
  const dbName = opts.dbName ?? `qa23-${Date.now()}-${dbCounter++}`
  const c = opts.clock ?? clock()
  const store = createDexieStore({ dbName, fastKdfForTests: true })
  if (opts.fresh === false) await store.vault.unlock(PASSPHRASE)
  else await store.vault.setUp(PASSPHRASE)
  const m = await buildManager(qa, store, c)
  let chairP: Promise<QaChair> | undefined
  let draftsP: Promise<QaDrafts> | undefined
  const env: QaEnv = {
    qa,
    store,
    dbName,
    clock: c,
    m,
    chair: () => (chairP ??= buildChair(qa, store, m)),
    drafts: () => (draftsP ??= buildDrafts(qa, store)),
    reload: () => openEnv(qa, { dbName, clock: c, fresh: false }),
    rows: async (table) => {
      const t = store.db.tables.find((x) => x.name === table)
      return t ? ((await t.toArray()) as Obj[]) : []
    },
    decrypt: async (table, row) => decryptJson<Obj>(store.vault.key(), String(row.payload), aad(table, String(row.id))),
  }
  return env
}

// ---------------------------------------------------------------------------------------------
// Repository delle bozze (Fase 2, payload opaco)
// ---------------------------------------------------------------------------------------------

export interface QaDrafts {
  save(draft: Obj): Promise<unknown>
  list(visitId: string): Promise<Obj[]>
  latest(visitId: string): Promise<Obj | undefined>
  previous(visitId: string, version: number): Promise<Obj | undefined>
  next(visitId: string, version: number): Promise<Obj | undefined>
  removeVisit(visitId: string): Promise<unknown>
  raw: Obj
}

async function buildDrafts(qa: Qa, store: AgendaStore): Promise<QaDrafts> {
  const ns = (store as unknown as Obj).chair as Obj | undefined
  let r: Obj | undefined = ns?.drafts && fnOf(ns.drafts, ['save', 'put']) ? (ns.drafts as Obj) : undefined
  if (!r) {
    const D = await qa.find(['DexieChairDraftRepository', 'ChairDraftRepository', 'createChairDraftRepository', 'DexieDraftRepository', 'createDraftRepository'], 'repository delle bozze (P5)')
    r = make(D, store)
  }
  const repo = r
  return {
    raw: repo,
    save: async (d) => must(repo, ['save', 'put', 'add'], 'drafts.save')(d),
    list: async (v) => ((await must(repo, ['list', 'byVisit', 'listByVisit', 'versions'], 'drafts.list')(v)) ?? []) as Obj[],
    latest: async (v) => (await must(repo, ['latest', 'last', 'current', 'head'], 'drafts.latest')(v)) as Obj | undefined,
    previous: async (v, n) => (await must(repo, ['previous', 'prev', 'before'], 'drafts.previous')(v, n)) as Obj | undefined,
    next: async (v, n) => (await must(repo, ['next', 'after'], 'drafts.next')(v, n)) as Obj | undefined,
    removeVisit: async (v) => must(repo, ['removeVisit', 'removeForVisit', 'deleteForVisit', 'remove', 'delete', 'clear'], 'drafts.remove')(v),
  }
}

// ---------------------------------------------------------------------------------------------
// Fase 3: voci, bozze, nota approvata, uscite
// ---------------------------------------------------------------------------------------------

export interface QaSource {
  segmentId: string
  segmentVersion?: number
  span: [number, number]
}
export interface QaFlag {
  kind: string
  [k: string]: unknown
}
export interface QaItem {
  id: string
  section: QaSection
  text: string
  display?: string
  sources: QaSource[]
  flags: QaFlag[]
  origin: string
  proposedField?: { field: string; value: unknown }
  raw: Obj
}
export interface QaDraft {
  id: string
  version: number
  parentId?: string
  status?: string
  items: QaItem[]
  warnings: unknown[]
  raw: Obj
}
export function toItem(raw: Obj): QaItem {
  const sources = ((raw.sources ?? []) as Obj[]).map((s) => ({
    segmentId: s.segmentId,
    segmentVersion: s.segmentVersion,
    span: (Array.isArray(s.span) ? s.span : [s.span?.start ?? s.start, s.span?.end ?? s.end]) as [number, number],
  }))
  return {
    id: raw.id,
    section: raw.section,
    text: raw.text,
    display: raw.display,
    sources,
    flags: (raw.flags ?? []) as QaFlag[],
    origin: raw.origin,
    proposedField: raw.proposedField,
    raw,
  }
}
export function toDraft(raw: unknown): QaDraft {
  const r = raw as Obj
  if (!r || !Array.isArray(r.items)) throw new Error(`QA23 adapter: bozza senza items (${JSON.stringify(r)?.slice(0, 200)})`)
  return { id: r.id, version: r.version, parentId: r.parentId, status: r.status, items: (r.items as Obj[]).map(toItem), warnings: r.warnings ?? [], raw: r }
}

export interface QaApproved {
  version: number
  text?: string
  sections: { section: string; lines: string[] }[]
  approvedAt?: string
  fromDraftId?: string
  sourceFingerprint?: string
  appliedFields: string[]
  amends?: number
  hash?: string
  raw: Obj
}
export function toApproved(raw: unknown): QaApproved {
  const r = raw as Obj
  const sections = ((r?.sections ?? []) as Obj[]).map((s) => ({
    section: s.section,
    lines: (s.lines ?? (s.items as Obj[] | undefined)?.map((i) => i.text) ?? []) as string[],
  }))
  return {
    version: r?.version,
    text: r?.text,
    sections,
    approvedAt: r?.approvedAt,
    fromDraftId: r?.fromDraftId,
    sourceFingerprint: r?.sourceFingerprint,
    appliedFields: (r?.appliedFields ?? []) as string[],
    amends: r?.amends,
    hash: r?.hash,
    raw: r,
  }
}

export interface QaOutputs {
  notaStudio: string
  riepilogoPaziente: string
  promemoriaPersonali: string
  campiStrutturati: string
  daMonitorare: string
  raw: Obj
}
const asText = (v: unknown): string => (typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v))
export function toOutputs(raw: unknown): QaOutputs {
  const r = (raw ?? {}) as Obj
  return {
    notaStudio: asText(r.notaStudio),
    riepilogoPaziente: asText(r.riepilogoPaziente),
    promemoriaPersonali: asText(r.promemoriaPersonali),
    campiStrutturati: asText(r.campiStrutturati),
    daMonitorare: asText(r.daMonitorare),
    raw: r,
  }
}

export interface QaStatus {
  status: string
  sections: string[]
  raw: unknown
}
export function toStatus(raw: unknown): QaStatus {
  if (typeof raw === 'string') return { status: raw, sections: [], raw }
  const r = (raw ?? {}) as Obj
  const sections = (r.sections ?? r.changedSections ?? r.affectedSections ?? r.sezioni ?? []) as unknown[]
  return {
    status: String(r.status ?? r.state ?? r.stato ?? 'sconosciuto'),
    sections: sections.map((s) => (typeof s === 'string' ? s : String((s as Obj).section))),
    raw,
  }
}

export interface QaChair {
  compose(ref: Ref): Promise<QaDraft>
  current(ref: Ref): Promise<QaDraft | undefined>
  moveItem(draft: QaDraft, itemId: string, section: QaSection): Promise<QaDraft>
  editItem(draft: QaDraft, itemId: string, text: string): Promise<QaDraft>
  addItem(draft: QaDraft, section: QaSection, text: string): Promise<QaDraft>
  removeItem(draft: QaDraft, itemId: string): Promise<QaDraft>
  undo(ref: Ref): Promise<QaDraft>
  redo(ref: Ref): Promise<QaDraft>
  approve(draft: QaDraft, applyFields?: string[]): Promise<QaApproved>
  amend(ref: Ref, draft: QaDraft, reason: string): Promise<QaApproved>
  applyField(ref: Ref, field: string): Promise<unknown>
  outputs(ref: Ref): Promise<QaOutputs>
  approvalStatus(ref: Ref): Promise<QaStatus>
  raw: Obj
}

async function buildChair(qa: Qa, store: AgendaStore, m: QaMgr): Promise<QaChair> {
  let c = (store as unknown as Obj).chair as Obj | undefined
  if (!c || typeof c.compose !== 'function') {
    const F = await qa.find(['createChairApi', 'createChairService', 'ChairService', 'ChairApi', 'createChairEngine'], 'API store.chair della Fase 3 (M1)')
    c = make(F, store, m.raw)
  }
  const api = c
  const d = (api.draft ?? api.drafts ?? api) as Obj
  const draftOut = async (p: unknown) => toDraft(await p)
  return {
    raw: api,
    compose: (r) => draftOut(must(api, ['compose'], 'compose')(r.visitId)),
    current: async (r) => {
      const out = await must(d, ['current', 'latest', 'get'], 'draft.current')(r.visitId)
      return out ? toDraft(out) : undefined
    },
    moveItem: (dr, id, s) => draftOut(must(d, ['moveItem'], 'draft.moveItem')(dr.id, id, s)),
    editItem: (dr, id, t) => draftOut(must(d, ['editItem'], 'draft.editItem')(dr.id, id, t)),
    addItem: (dr, s, t) => draftOut(must(d, ['addItem'], 'draft.addItem')(dr.id, { section: s, text: t })),
    removeItem: (dr, id) => draftOut(must(d, ['removeItem'], 'draft.removeItem')(dr.id, id)),
    undo: (r) => draftOut(must(d, ['undo'], 'draft.undo')(r.visitId)),
    redo: (r) => draftOut(must(d, ['redo'], 'draft.redo')(r.visitId)),
    approve: async (dr, applyFields = []) => toApproved(await must(api, ['approve'], 'approve')(dr.id, { applyFields })),
    amend: async (r, dr, reason) => toApproved(await must(api, ['amend'], 'amend')(r.visitId, { draftId: dr.id, reason })),
    applyField: (r, f) => Promise.resolve(must(api, ['applyField'], 'applyField')(r.visitId, f)),
    outputs: async (r) => toOutputs(await must(api, ['outputs'], 'outputs')(r.visitId)),
    approvalStatus: async (r) => toStatus(await must(api, ['approvalStatus'], 'approvalStatus')(r.visitId)),
  }
}

/** Approva; se rifiutata per voci da risolvere sposta le voci 'da_classificare' cliniche in 'osservazioni' e riprova (M7). */
export async function approveAll(chair: QaChair, draft: QaDraft, applyFields: string[] = []): Promise<QaApproved> {
  try {
    return await chair.approve(draft, applyFields)
  } catch (first) {
    let d = draft
    for (const it of draft.items.filter((i) => i.section === 'da_classificare')) d = await chair.moveItem(d, it.id, 'osservazioni')
    if (d === draft) throw first
    return chair.approve(d, applyFields)
  }
}

// ---------------------------------------------------------------------------------------------
// Motore puro (organize/)
// ---------------------------------------------------------------------------------------------

export interface QaEngine {
  /** Voci della bozza per gli appunti attivi della seduta (oggetto seduta della Fase 1). */
  organize(session: unknown): Promise<QaItem[]>
  /** Validatore: { ok, errors }; un'eccezione conta come rifiuto. */
  validate(session: unknown, items: Obj[]): Promise<{ ok: boolean; errors: string[] }>
}

export async function loadEngine(qa: Qa): Promise<QaEngine> {
  const org = (await qa.find(['organize', 'organizeSegments', 'organizeSession', 'classifySegments', 'composeItems', 'composeDraft'], 'organizzatore L1 (M3)')) as Fn
  const val = (await qa.find(['validateDraft', 'validateItems'], 'validateDraft (M3)')) as Fn
  const segsOf = (s: unknown) =>
    (((s as Obj).segments ?? []) as Obj[]).filter((x) => !x.deleted).sort((a, b) => a.seq - b.seq)
  const wantsSession = /session|draft/i.test(org.name)
  return {
    organize: async (s) => {
      const out = (await org(wantsSession ? s : segsOf(s))) as Obj
      const items = Array.isArray(out) ? out : (out?.items as Obj[])
      if (!Array.isArray(items)) throw new Error('QA23 adapter: organize non ha restituito voci')
      return items.map(toItem)
    },
    validate: async (s, items) => {
      try {
        const r = (await val(segsOf(s), items)) as Obj | boolean | undefined
        if (typeof r === 'boolean') return { ok: r, errors: [] }
        if (r && typeof r === 'object' && 'ok' in r) return { ok: !!r.ok, errors: ((r.errors ?? []) as unknown[]).map(String) }
        return { ok: true, errors: [] }
      } catch (e) {
        return { ok: false, errors: [String((e as Error)?.message ?? e)] }
      }
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Utilità comuni
// ---------------------------------------------------------------------------------------------

/** Codice d'errore (ChairError o simili) di una promessa rifiutata; undefined se riesce. */
export async function codeOf(fn: () => unknown): Promise<string | undefined> {
  try {
    await fn()
    return undefined
  } catch (e) {
    const code = (e as { code?: unknown })?.code
    return typeof code === 'string' ? code : `eccezione:${(e as Error)?.name ?? 'Error'}`
  }
}

/** Esito di una promessa: valore o errore, senza lanciare. */
export async function settle<T>(p: Promise<T> | (() => Promise<T>)): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await (typeof p === 'function' ? p() : p) }
  } catch (error) {
    return { ok: false, error }
  }
}

/** Errore di quota come lo lancia IndexedDB (DOMException QuotaExceededError). */
export function quotaError(): Error {
  try {
    return new DOMException('The quota has been exceeded.', 'QuotaExceededError')
  } catch {
    const e = new Error('QuotaExceededError: quota exceeded')
    e.name = 'QuotaExceededError'
    return e
  }
}
export function abortError(): Error {
  try {
    return new DOMException('The transaction was aborted.', 'AbortError')
  } catch {
    const e = new Error('AbortError')
    e.name = 'AbortError'
    return e
  }
}
