/**
 * In poltrona v2, Fase 2 — archivio LOCALE e CIFRATO delle sedute e delle versioni di bozza.
 *
 * Contratto: docs/in-poltrona/FASI2-3-CONTRATTO.md ("Fase 2" e "Fase 2 — come è stata implementata").
 *
 * Il livello dati NON conosce il contenuto: conserva un valore opaco (`data`) per seduta e per versione di bozza.
 * La seduta vera (appunti, cronologia, pile di annullamento) la interpreta il dominio
 * (`src/domain/chair/persistence.ts`, che passa sempre da `normalizeSession`).
 *
 * Regole:
 * - due tabelle Dexie v8, `chairSessions` e `chairDrafts`, cifrate riga per riga come le altre (AES-256-GCM,
 *   AAD `tabella:id:v1`, DEK della cassaforte). In chiaro solo id, paziente, visita, stato, date, numero di
 *   versione, testa e `owner`;
 * - SOLO LOCALI: mai nella coda della sincronizzazione, mai nei backup `.agenda`, mai nelle istantanee di
 *   ripristino (vedi LOCAL_ONLY_TABLES in dexieStore.ts). Ciò che viaggia è la loro COPIA (`chairNotes`, una riga per
 *   seduta, vedi src/domain/chair/copy.ts e docs/in-poltrona/BOZZE-PROTETTE.md), tenuta pari da `reconcile`;
 * - `owner` = identità della cassaforte locale (`vault:<createdAt del record della cassaforte>`): uguale per la
 *   stessa agenda su ogni dispositivo e dopo il ripristino del suo backup, diversa per un'altra agenda. Righe di
 *   un altro owner non si leggono mai (e si cancellano quando i dati locali vengono sostituiti);
 * - una seduta è visibile solo se il suo paziente esiste ancora su questo dispositivo;
 * - con la cassaforte bloccata ogni operazione lancia `LockedError`.
 */
import Dexie from 'dexie'
import type { AgendaDB } from './dexieStore'
import { aad, decryptJson, encryptJson } from './crypto/crypto'
import type { Vault } from './crypto/vault'
import type { Lineage } from './dexieStore'
import { nextStamp } from './util'
import { continueCopy, copyOfSaved, joinCopies, parseNoteCopy, sameCopy, sameNotes, type DraftCopy, type NoteCopy } from '../domain/chair/copy'

/** Una seduta come la vede il livello dati: poche colonne e il contenuto opaco. */
export interface ChairSessionRecord {
  /** = visitId. */
  visitId: string
  patientId: string
  status: string
  /** ms epoch. */
  createdAt: number
  /** ms epoch. */
  updatedAt: number
  /**
   * Revisione della riga (1, 2, 3…; 0 per righe senza revisione): cresce a ogni scrittura. Serve alla concorrenza
   * ottimistica tra schede (vedi putSession). Ignorata in ingresso.
   */
  rev?: number
  /** La seduta intera (opaca qui): cifrata a riposo. */
  data: unknown
}

/** Una versione di bozza come la vede il livello dati. */
export interface ChairDraftRecord {
  id: string
  visitId: string
  patientId: string
  /** 1, 2, 3… per visita (assegnato dall'archivio). */
  version: number
  parentId?: string
  status: string
  /** ms epoch. */
  createdAt: number
  /** true per la versione corrente della visita (al massimo una). */
  head: boolean
  /** Contenuto della bozza (opaco qui): cifrato a riposo. */
  data: unknown
}

/** Cosa è stato cancellato: elenco di visite, o tutto (cancellazione totale, cambio di agenda). */
export type ChairDeletion = { visitIds: string[] } | { all: true }

/** Archivio locale delle sedute (DataStore.chairLocal). */
export interface ChairLocalStore {
  /** Identità della cassaforte attuale (undefined se non c'è una cassaforte). Non serve lo sblocco. */
  owner(): Promise<string | undefined>
  /**
   * La seduta della visita, se è dell'owner attuale, leggibile e del paziente ancora presente.
   * `expectOwner`: se l'owner attuale è un altro → {@link ChairOwnerChangedError}.
   */
  getSession(visitId: string, expectOwner?: string): Promise<ChairSessionRecord | undefined>
  /**
   * Crea o sostituisce la seduta e restituisce la nuova revisione. Rifiuta: paziente non più presente, visita
   * cancellata in questa scheda o seduta cancellata altrove ({@link ChairRecordGoneError}), owner cambiato
   * ({@link ChairOwnerChangedError}), riga cambiata da un'altra scheda ({@link ChairConflictError}), spazio pieno
   * (errore originale, riconoscibile con {@link isQuotaError}). In ogni rifiuto niente è stato scritto.
   * `expectRev`: `null` = la riga non deve esistere; un numero = la revisione letta; `undefined` = nessun controllo.
   */
  putSession(rec: ChairSessionRecord, expectOwner?: string, expectRev?: number | null): Promise<number>
  /** Le sedute visibili (dell'owner attuale, paziente presente); `unreadable` = righe che non si decifrano. */
  listSessions(expectOwner?: string): Promise<{ records: ChairSessionRecord[]; unreadable: number }>
  /** Cancella definitivamente la seduta e tutte le sue versioni di bozza. */
  deleteSession(visitId: string): Promise<void>
  /** Versioni di bozza della visita (owner attuale), per numero crescente. */
  listDrafts(visitId: string, expectOwner?: string): Promise<ChairDraftRecord[]>
  getDraft(id: string, expectOwner?: string): Promise<ChairDraftRecord | undefined>
  /** Aggiunge una versione: numero = ultima + 1, diventa la testa. Stessi rifiuti di putSession. */
  addDraft(rec: Omit<ChairDraftRecord, 'version' | 'head'>, expectOwner?: string): Promise<ChairDraftRecord>
  setDraftHead(visitId: string, id: string, expectOwner?: string): Promise<void>
  setDraftStatus(id: string, status: string, expectOwner?: string): Promise<void>
  /** Cancella tutte le versioni della visita; restituisce quante erano. */
  deleteDrafts(visitId: string): Promise<number>
  /**
   * Pulizia: cancella righe di altri owner e sedute (con le bozze) di pazienti cancellati da un altro dispositivo
   * (lapide della sincronizzazione). Chiamata all'avvio del manager e dopo ogni modifica arrivata da fuori.
   */
  purge(): Promise<{ sessions: number; drafts: number }>
  /**
   * Riallinea sedute locali e copie di sicurezza (tutte, o solo una visita): ciò che è nuovo qui entra nella copia,
   * ciò che è arrivato da backup o sincronizzazione entra nella seduta, senza perdere testo da nessuna parte.
   * Restituisce quante sedute locali sono cambiate. Una copia illeggibile si lascia com'è.
   */
  reconcile(visitId?: string): Promise<number>
  /** Avvisa quando una copia di sicurezza è cambiata qui (c'è qualcosa da sincronizzare). */
  onCopyChange(listener: () => void): () => void
  /** Righe presenti (tutti gli owner): per diagnostica e test. */
  count(): Promise<{ sessions: number; drafts: number }>
  /** Avvisa (in questa scheda) quando sedute vengono cancellate da fuori del manager. */
  onDeleted(listener: (d: ChairDeletion) => void): () => void
  /**
   * Avvisa quando un'ALTRA scheda ha scritto o cancellato una seduta (BroadcastChannel, dove esiste). Il messaggio
   * porta solo l'id della visita, mai testo.
   */
  onExternalChange(listener: (visitId: string) => void): () => void
}

/** La seduta è stata scritta da un'altra scheda dopo la lettura: niente è stato scritto. */
export class ChairConflictError extends Error {
  constructor() {
    super("La seduta è stata modificata in un'altra scheda.")
    this.name = 'ChairConflictError'
  }
}

/** Il paziente della seduta non c'è più, o la visita è stata cancellata: niente è stato scritto. */
export class ChairRecordGoneError extends Error {
  constructor() {
    super('La seduta non esiste più (paziente o visita cancellati).')
    this.name = 'ChairRecordGoneError'
  }
}

/** I dati locali sono stati sostituiti (un'altra agenda): niente è stato letto né scritto. */
export class ChairOwnerChangedError extends Error {
  constructor() {
    super("I dati di questo dispositivo appartengono ora a un'altra agenda.")
    this.name = 'ChairOwnerChangedError'
  }
}

/** Spazio pieno (QuotaExceededError diretto, dentro una transazione abortita o con messaggio "quota"). */
export function isQuotaError(e: unknown): boolean {
  const o = e as { name?: string; message?: string; inner?: unknown; failures?: unknown[] } | undefined
  const all = [o, o?.inner, (o?.inner as { inner?: unknown } | undefined)?.inner, ...(o?.failures ?? [])]
  return all.some((x) => {
    const y = x as { name?: string; message?: string; code?: number } | undefined
    return y?.name === 'QuotaExceededError' || y?.code === 22 || /quota/i.test(y?.message ?? '')
  })
}

/** owner per un record della cassaforte. */
export function ownerOf(vaultRecord: { createdAt?: string } | undefined): string | undefined {
  return vaultRecord?.createdAt ? `vault:${vaultRecord.createdAt}` : undefined
}

// ---------------------------------------------------------------------------------------------------
// Righe Dexie
// ---------------------------------------------------------------------------------------------------

export interface ChairSessionRow {
  id: string
  patientId: string
  status: string
  createdAt: number
  updatedAt: number
  owner: string
  /** Revisione (concorrenza ottimistica tra schede); assente = 0. Non indicizzata (nessuna nuova versione Dexie). */
  rev?: number
  /** Versione (`ver`) della copia di sicurezza da cui la seduta discende. Vedi {@link copyInStep}. */
  noteVer?: string
  /** Appunti o bozza cambiati dopo quella copia. */
  noteDirty?: true
  /** Altre versioni della copia con gli stessi appunti di adesso (dopo un ripristino). Valgono senza `noteDirty`. */
  noteSame?: string[]
  /** Versioni di bozza scartate: solo gli id, così una copia vecchia non le riporta. */
  dropped?: string[]
  payload: string
}

/** La seduta e la copia (di versione `ver`) dicono la stessa cosa. */
export const copyInStep = (s: Pick<ChairSessionRow, 'noteVer' | 'noteDirty'>, ver: string | undefined) => !!ver && s.noteVer === ver && !s.noteDirty

/**
 * Chi ha cancellato conosceva tutti gli appunti che ci sono qui? `has` = conosceva questa versione della copia.
 * `ver` = versione della copia di qui, se c'è.
 */
export function notesKnown(s: ChairSessionRow | undefined, ver: string | undefined, has: (ver: string) => boolean): boolean {
  if (s && (s.noteDirty || !s.noteVer || ![s.noteVer, ...(s.noteSame ?? [])].some(has))) return false
  return !ver || has(ver) || s?.noteVer === ver
}

/** Copia di sicurezza di una seduta (tabella `chairNotes`, sincronizzata e nei backup): vedi copy.ts. */
export interface ChairNoteRow {
  id: string
  createdAt: string
  updatedAt: string
  patientId: string
  date: string
  payload: string
  ver?: string
  anc?: string[]
  verAt?: string
  [plain: string]: unknown
}

export interface ChairDraftRow {
  id: string
  visitId: string
  patientId: string
  version: number
  status: string
  createdAt: number
  owner: string
  /** 1 = testa della visita. */
  head: 0 | 1
  payload: string
}

/** Schema delle tabelle (Dexie v8). */
export const CHAIR_STORES = {
  chairSessions: 'id, patientId, status, updatedAt, owner',
  chairDrafts: 'id, visitId, patientId, [visitId+version], status, owner',
} as const

interface SessionSecret {
  owner: string
  data: unknown
}
interface DraftSecret {
  owner: string
  parentId?: string
  data: unknown
}

/**
 * Pulizia da eseguire DENTRO una transazione che comprende chairSessions, chairDrafts, patients e vault (es. una
 * transazione su db.tables). Cancella le righe di un owner diverso da quello della cassaforte presente e, con
 * `orphans`, le sedute (con le loro bozze) il cui paziente non c'è più. Restituisce le visite cancellate.
 */
export async function reconcileChairIn(db: AgendaDB, o: { orphans: boolean; graves?: boolean }): Promise<string[]> {
  const owner = ownerOf((await db.vault.get('vault')) as { createdAt?: string } | undefined)
  const gone = new Set<string>()
  const foreignSessions = owner ? await db.chairSessions.where('owner').notEqual(owner).toArray() : await db.chairSessions.toArray()
  for (const s of foreignSessions) gone.add(s.id)
  if (o.orphans || o.graves) {
    for (const s of await db.chairSessions.toArray()) {
      if (gone.has(s.id)) continue
      const missing = !(await db.patients.get(s.patientId))
      if (!missing) continue
      if (o.orphans || (o.graves && (await db.graves.get(['patients', s.patientId])))) gone.add(s.id)
    }
  }
  const ids = [...gone]
  if (ids.length) {
    await db.chairSessions.bulkDelete(ids)
    await db.chairDrafts.where('visitId').anyOf(ids).delete()
  }
  // Bozze di un altro owner (anche senza seduta).
  if (owner) await db.chairDrafts.where('owner').notEqual(owner).delete()
  else await db.chairDrafts.clear()
  return ids
}

/** Cancella sedute e bozze di un paziente: DENTRO la transazione di patients.remove. */
export async function deletePatientChairIn(db: AgendaDB, patientId: string): Promise<string[]> {
  const ids = (await db.chairSessions.where('patientId').equals(patientId).primaryKeys()) as string[]
  await db.chairSessions.where('patientId').equals(patientId).delete()
  await db.chairDrafts.where('patientId').equals(patientId).delete()
  return ids
}

/** Cancella seduta e bozze di una visita: DENTRO la transazione di visits.remove. */
export async function deleteVisitChairIn(db: AgendaDB, visitId: string): Promise<void> {
  await db.chairSessions.delete(visitId)
  await db.chairDrafts.where('visitId').equals(visitId).delete()
}

// ---------------------------------------------------------------------------------------------------
// Implementazione Dexie
// ---------------------------------------------------------------------------------------------------

export interface ChairLocalDeps {
  db: AgendaDB
  vault: Vault
  /** Nome del database: canale `<dbName>-chair` per avvisare le altre schede. */
  dbName?: string
  /** Mette in coda per il cloud la copia di una visita; dentro la transazione della scrittura. */
  track(id: string, at: string): Promise<unknown>
  /** Discendenza della nuova versione della copia; dentro la transazione della scrittura (con outbox). */
  line(id: string, at: string, prev: Lineage | undefined): Promise<{ ver: string; anc: string[]; verAt: string }>
  /** L'ora dopo cui deve stare la prossima versione della copia. */
  floor(id: string, cur: ChairNoteRow | undefined): Promise<string | undefined>
  /** Cancella la copia di una visita qui e (in coda) altrove; dentro la transazione della cancellazione. */
  dropCopy(visitId: string): Promise<void>
}

/** Archivio locale sopra Dexie. Le cancellazioni fatte dallo store chiamano `emitDeleted`. */
export function createChairLocal({ db, vault, dbName, track, line, floor, dropCopy }: ChairLocalDeps): ChairLocalStore & {
  emitDeleted(d: ChairDeletion): void
} {
  const listeners = new Set<(d: ChairDeletion) => void>()
  const external = new Set<(visitId: string) => void>()
  const copyListeners = new Set<() => void>()
  const channel = dbName && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(`${dbName}-chair`) : null
  if (channel) {
    channel.onmessage = (ev: MessageEvent) => {
      const v = (ev.data as { v?: unknown } | undefined)?.v
      if (typeof v === 'string') emitExternal(v)
    }
  }
  function emitExternal(visitId: string) {
    for (const l of [...external]) {
      try {
        l(visitId)
      } catch {
        // Un ascoltatore difettoso non blocca gli altri.
      }
    }
  }
  /** Solo l'id della visita, mai testo. */
  const broadcast = (visitId: string) => {
    try {
      channel?.postMessage({ v: visitId })
    } catch {
      // Canale chiuso: le altre schede rileggono comunque al prossimo conflitto.
    }
  }
  /** Visite cancellate in questa scheda: una scrittura in ritardo (salvataggio in sospeso) non le fa risorgere. */
  const deletedVisits = new Set<string>()

  function emitDeleted(d: ChairDeletion) {
    if ('visitIds' in d) for (const v of d.visitIds) deletedVisits.add(v)
    for (const l of [...listeners]) {
      try {
        l(d)
      } catch {
        // Un ascoltatore difettoso non blocca le cancellazioni.
      }
    }
  }

  async function currentOwner(expect?: string): Promise<string> {
    vault.key() // bloccata → LockedError
    const owner = ownerOf((await db.vault.get('vault')) as { createdAt?: string } | undefined)
    if (!owner) throw new ChairOwnerChangedError()
    if (expect !== undefined && expect !== owner) throw new ChairOwnerChangedError()
    return owner
  }

  async function decodeSession(row: ChairSessionRow, owner: string): Promise<ChairSessionRecord | undefined> {
    if (row.owner !== owner) return undefined
    const secret = await decryptJson<SessionSecret>(vault.key(), row.payload, aad('chairSessions', row.id))
    // Il payload deve dichiarare lo stesso owner della colonna in chiaro (riga copiata o manomessa: illeggibile).
    if (secret.owner !== owner) throw new Error('Seduta di un altro proprietario.')
    return { visitId: row.id, patientId: row.patientId, status: row.status, createdAt: row.createdAt, updatedAt: row.updatedAt, rev: row.rev ?? 0, data: secret.data }
  }

  async function decodeDraft(row: ChairDraftRow, owner: string): Promise<ChairDraftRecord | undefined> {
    if (row.owner !== owner) return undefined
    const secret = await decryptJson<DraftSecret>(vault.key(), row.payload, aad('chairDrafts', row.id))
    if (secret.owner !== owner) throw new Error('Bozza di un altro proprietario.')
    return {
      id: row.id,
      visitId: row.visitId,
      patientId: row.patientId,
      version: row.version,
      ...(secret.parentId !== undefined ? { parentId: secret.parentId } : {}),
      status: row.status,
      createdAt: row.createdAt,
      head: row.head === 1,
      data: secret.data,
    }
  }

  const patientExists = async (patientId: string) => !!(await db.patients.get(patientId))

  async function draftRows(visitId: string, owner: string): Promise<ChairDraftRow[]> {
    const rows = await db.chairDrafts.where('[visitId+version]').between([visitId, Dexie.minKey], [visitId, Dexie.maxKey]).toArray()
    return rows.filter((r) => r.owner === owner)
  }

  /** La seduta non è più pari alla copia; dentro una transazione con chairSessions. */
  async function staleIn(visitId: string) {
    const s = await db.chairSessions.get(visitId)
    if (s) await db.chairSessions.put({ ...s, noteDirty: true })
  }

  /** Aggiorna la copia dopo una scrittura già riuscita: se non riesce, resta da riallineare e si riprova dopo. */
  async function copySoon(visitId: string) {
    await local.reconcile(visitId).catch(() => undefined)
  }

  /**
   * Rende pari la seduta (con la sua bozza corrente) e la sua copia. Cifrare è fuori dalla transazione: se intanto
   * una delle due cambia si ricomincia. true se la seduta o la bozza di qui sono cambiate.
   */
  async function reconcileVisit(id: string, owner: string): Promise<boolean> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const key = vault.key()
      const [s, copy, all, visit, patient] = await db.transaction('r', [db.chairSessions, db.chairNotes, db.chairDrafts, db.visits, db.patients], async () => {
        const s0 = await db.chairSessions.get(id)
        const c0 = await db.chairNotes.get(id)
        return [s0, c0, await draftRows(id, owner), await db.visits.get(id), await db.patients.get((s0 ?? c0)?.patientId ?? '')] as const
      })
      if ((!s && !copy) || (s && s.owner !== owner) || !patient) return false
      if (s && copy && s.patientId !== copy.patientId) throw new Error('Copia degli appunti di un altro paziente.')
      if (s && copy && copyInStep(s, copy.ver)) return false
      // Copia arrivata prima della sua visita: si aspetta la visita, senza la quale la seduta non si apre.
      if (!s && !visit) return false

      const patientId = (s ?? copy)!.patientId
      const headRow = all.find((d) => d.head === 1) ?? all.at(-1)
      let mine: NoteCopy | undefined
      if (s) {
        const h = headRow && (await decodeDraft(headRow, owner))
        const draft: DraftCopy | undefined = h && { id: h.id, version: h.version, ...(h.parentId !== undefined ? { parentId: h.parentId } : {}), status: h.status, createdAt: h.createdAt, data: h.data }
        mine = copyOfSaved((await decodeSession(s, owner))!.data, draft, [...all.map((d) => d.id), ...(s.dropped ?? [])])
      }
      const theirs = copy && parseNoteCopy((await decryptJson<{ copy?: unknown }>(key, copy.payload, aad('chairNotes', id))).copy, id, patientId)
      // Copia ferma da quando la seduta le era pari: la seduta è la sua continuazione, non c'è niente da unire.
      const next = !mine || !theirs ? (mine ?? theirs)! : s!.noteVer && s!.noteVer === copy!.ver ? continueCopy(mine, theirs) : joinCopies(mine, theirs)

      const newSession = !mine || !sameNotes(mine, next)
      const newDraft = next.draft && !all.some((d) => d.id === next.draft!.id) ? next.draft : undefined
      const newStatus = !newDraft && next.draft && headRow?.id === next.draft.id && headRow.status !== next.draft.status ? next.draft.status : undefined
      const newCopy = !theirs || !sameCopy(theirs, next)

      const at0 = await floor(id, copy)
      const at = nextStamp(at0)
      const secret = async (data: unknown) => encryptJson(key, { owner, data } satisfies SessionSecret, aad('chairSessions', id))
      const sessionPayload = newSession ? await secret(next.session) : s!.payload
      const draftPayload =
        newDraft && (await encryptJson(key, { owner, ...(newDraft.parentId !== undefined ? { parentId: newDraft.parentId } : {}), data: newDraft.data } satisfies DraftSecret, aad('chairDrafts', newDraft.id)))
      const copyPayload = newCopy ? await encryptJson(key, { copy: next }, aad('chairNotes', id)) : ''

      const done = await db.transaction('rw', [db.chairSessions, db.chairNotes, db.chairDrafts, db.patients, db.vault, db.outbox, db.graves], async () => {
        if (ownerOf((await db.vault.get('vault')) as { createdAt?: string } | undefined) !== owner) throw new ChairOwnerChangedError()
        const s1 = await db.chairSessions.get(id)
        const c1 = await db.chairNotes.get(id)
        const drafts1 = await draftRows(id, owner)
        const shape = (rows: readonly ChairDraftRow[]) => rows.map((d) => `${d.id} ${d.head} ${d.status}`).join()
        if (!!s1 !== !!s || s1?.payload !== s?.payload || s1?.dropped?.length !== s?.dropped?.length || c1?.ver !== copy?.ver || c1?.payload !== copy?.payload) return false
        if (shape(drafts1) !== shape(all) || (await floor(id, c1)) !== at0) return false
        if (!(await db.patients.get(patientId))) return false
        let ver = copy?.ver
        const same = s?.noteVer && !s.noteDirty && !newSession && !newDraft && !newStatus ? [s.noteVer, ...(s.noteSame ?? [])] : []
        if (newCopy) {
          const l = await line(id, at, copy)
          await db.chairNotes.put({
            id,
            createdAt: copy?.createdAt ?? at,
            updatedAt: at,
            patientId,
            date: copy?.date ?? (visit?.date as string | undefined) ?? new Date(next.session.createdAt).toISOString().slice(0, 10),
            payload: copyPayload,
            ...l,
          })
          await track(id, at)
          ver = l.ver
        }
        await db.chairSessions.put({
          id,
          patientId,
          status: next.session.status,
          createdAt: next.session.createdAt,
          updatedAt: next.session.updatedAt,
          owner,
          // La revisione cresce solo se gli appunti cambiano: chi li sta scrivendo non deve accorgersi della copia.
          rev: (s?.rev ?? 0) + (newSession ? 1 : 0),
          ...(ver ? { noteVer: ver } : {}),
          ...(same.length ? { noteSame: same.slice(0, 16) } : {}),
          ...(s?.dropped ? { dropped: s.dropped } : {}),
          payload: sessionPayload,
        })
        if (newDraft) {
          await db.chairDrafts.where('visitId').equals(id).modify({ head: 0 })
          await db.chairDrafts.put({
            id: newDraft.id,
            visitId: id,
            patientId,
            version: Math.max(newDraft.version, (drafts1.at(-1)?.version ?? 0) + 1),
            status: newDraft.status,
            createdAt: newDraft.createdAt,
            owner,
            head: 1,
            payload: draftPayload!,
          })
        } else if (newStatus) await db.chairDrafts.update(headRow!.id, { status: newStatus })
        return true
      })
      if (!done) continue
      const touched = newSession || !!newDraft || !!newStatus
      if (touched) {
        // Può essere tornata dopo una cancellazione (appunti nuovi scritti altrove): di nuovo scrivibile.
        deletedVisits.delete(id)
        emitExternal(id)
        broadcast(id)
      }
      if (newCopy) copyListeners.forEach((l) => l())
      return touched
    }
    throw new Error('Gli appunti stanno cambiando proprio adesso: riprova.')
  }

  /**
   * Copie rimaste senza visita o senza paziente, cancellati qui da una scheda aperta con la versione precedente
   * dell'app, che non conosce la tabella. Non quelle arrivate prima della loro visita, né quelle di un paziente la
   * cui cancellazione è ancora da confermare.
   */
  async function dropOrphans() {
    await db.transaction('rw', [db.chairNotes, db.chairSessions, db.chairDrafts, db.patients, db.visits, db.conflicts, db.outbox, db.graves], async () => {
      const gone = async (tbl: string, id: string) => !(await db.table(tbl).get(id)) && !!((await db.graves.get([tbl, id])) || (await db.outbox.get([tbl, id])))
      for (const c of await db.chairNotes.toArray()) {
        if (!(await gone('patients', c.patientId))) {
          if (!(await gone('visits', c.id))) continue
          if (await db.conflicts.where('[tbl+recordId]').equals(['patients', c.patientId]).filter((x) => x.status === 'open').count()) continue
        }
        await deleteVisitChairIn(db, c.id)
        await dropCopy(c.id)
      }
    })
  }

  const local = {
    emitDeleted,

    async owner() {
      return ownerOf((await db.vault.get('vault')) as { createdAt?: string } | undefined)
    },

    async getSession(visitId: string, expectOwner?: string) {
      const owner = await currentOwner(expectOwner)
      const row = await db.chairSessions.get(visitId)
      if (!row || row.owner !== owner || !(await patientExists(row.patientId))) return undefined
      return decodeSession(row, owner)
    },

    async putSession(rec: ChairSessionRecord, expectOwner?: string, expectRev?: number | null) {
      const owner = await currentOwner(expectOwner)
      if (deletedVisits.has(rec.visitId)) {
        // Seduta nuova (nessuna revisione attesa) su una visita che c'è: bozza scartata e ricominciata, o visita
        // tornata da un altro dispositivo. Le scritture in ritardo sulla seduta cancellata restano rifiutate.
        if (expectRev != null || !(await db.visits.get(rec.visitId))) throw new ChairRecordGoneError()
        deletedVisits.delete(rec.visitId)
      }
      const secret: SessionSecret = { owner, data: rec.data }
      let rev = 0
      // JSON: niente undefined né riferimenti condivisi nel payload.
      const payload = await encryptJson(vault.key(), JSON.parse(JSON.stringify(secret)), aad('chairSessions', rec.visitId))
      const row: ChairSessionRow = {
        id: rec.visitId,
        patientId: rec.patientId,
        status: rec.status,
        createdAt: rec.createdAt,
        updatedAt: rec.updatedAt,
        owner,
        payload,
      }
      await db.transaction('rw', db.chairSessions, db.patients, db.vault, async () => {
        // Ricontrollo dentro la transazione: nel frattempo la cassaforte o il paziente possono essere cambiati.
        const now = ownerOf((await db.vault.get('vault')) as { createdAt?: string } | undefined)
        if (now !== owner) throw new ChairOwnerChangedError()
        if (!(await db.patients.get(rec.patientId))) throw new ChairRecordGoneError()
        const prev = await db.chairSessions.get(rec.visitId)
        // Mai sovrascrivere la seduta di un altro owner o di un altro paziente con la stessa chiave.
        if (prev && prev.owner !== owner) throw new ChairOwnerChangedError()
        if (prev && prev.patientId !== rec.patientId) throw new Error('Seduta di un altro paziente con lo stesso id.')
        // Concorrenza ottimistica: un'altra scheda ha scritto (o cancellato) dopo la lettura.
        if (expectRev === null && prev) throw new ChairConflictError()
        if (typeof expectRev === 'number') {
          if (!prev) throw new ChairRecordGoneError()
          if ((prev.rev ?? 0) !== expectRev) throw new ChairConflictError()
        }
        rev = (prev?.rev ?? 0) + 1
        // La copia è da rifare. Se l'app si chiude qui, ci pensa il prossimo riallineamento.
        await db.chairSessions.put({ ...row, rev, noteDirty: true, ...(prev?.noteVer ? { noteVer: prev.noteVer } : {}), ...(prev?.dropped ? { dropped: prev.dropped } : {}) })
      })
      broadcast(rec.visitId)
      await copySoon(rec.visitId)
      return rev
    },

    async listSessions(expectOwner?: string) {
      const owner = await currentOwner(expectOwner)
      const rows = await db.chairSessions.where('owner').equals(owner).toArray()
      const records: ChairSessionRecord[] = []
      let unreadable = 0
      for (const row of rows) {
        if (!(await patientExists(row.patientId))) continue
        try {
          const r = await decodeSession(row, owner)
          if (r) records.push(r)
        } catch {
          unreadable += 1
        }
      }
      records.sort((a, b) => a.createdAt - b.createdAt)
      return { records, unreadable }
    },

    async deleteSession(visitId: string) {
      vault.key()
      await db.transaction('rw', [db.chairSessions, db.chairDrafts, db.chairNotes, db.outbox, db.graves], async () => {
        await deleteVisitChairIn(db, visitId)
        await dropCopy(visitId)
      })
      emitDeleted({ visitIds: [visitId] })
      broadcast(visitId)
      copyListeners.forEach((l) => l())
    },

    async listDrafts(visitId: string, expectOwner?: string) {
      const owner = await currentOwner(expectOwner)
      const out: ChairDraftRecord[] = []
      for (const row of await draftRows(visitId, owner)) {
        const d = await decodeDraft(row, owner)
        if (d) out.push(d)
      }
      return out
    },

    async getDraft(id: string, expectOwner?: string) {
      const owner = await currentOwner(expectOwner)
      const row = await db.chairDrafts.get(id)
      return row ? decodeDraft(row, owner) : undefined
    },

    async addDraft(rec: Omit<ChairDraftRecord, 'version' | 'head'>, expectOwner?: string) {
      const owner = await currentOwner(expectOwner)
      if (deletedVisits.has(rec.visitId)) throw new ChairRecordGoneError()
      const secret: DraftSecret = { owner, ...(rec.parentId !== undefined ? { parentId: rec.parentId } : {}), data: rec.data }
      const payload = await encryptJson(vault.key(), JSON.parse(JSON.stringify(secret)), aad('chairDrafts', rec.id))
      let version = 0
      await db.transaction('rw', db.chairDrafts, db.chairSessions, db.patients, db.vault, async () => {
        const now = ownerOf((await db.vault.get('vault')) as { createdAt?: string } | undefined)
        if (now !== owner) throw new ChairOwnerChangedError()
        if (!(await db.patients.get(rec.patientId))) throw new ChairRecordGoneError()
        if (await db.chairDrafts.get(rec.id)) throw new Error('Id di bozza già presente.')
        const last = await db.chairDrafts.where('[visitId+version]').between([rec.visitId, Dexie.minKey], [rec.visitId, Dexie.maxKey]).last()
        version = (last?.version ?? 0) + 1
        await db.chairDrafts.where('visitId').equals(rec.visitId).modify({ head: 0 })
        await db.chairDrafts.add({
          id: rec.id,
          visitId: rec.visitId,
          patientId: rec.patientId,
          version,
          status: rec.status,
          createdAt: rec.createdAt,
          owner,
          head: 1,
          payload,
        })
        await staleIn(rec.visitId)
      })
      await copySoon(rec.visitId)
      return { ...JSON.parse(JSON.stringify(rec)), version, head: true } as ChairDraftRecord
    },

    async setDraftHead(visitId: string, id: string, expectOwner?: string) {
      const owner = await currentOwner(expectOwner)
      await db.transaction('rw', db.chairDrafts, db.chairSessions, async () => {
        const row = await db.chairDrafts.get(id)
        if (!row || row.visitId !== visitId || row.owner !== owner) throw new Error('Versione di bozza inesistente.')
        await db.chairDrafts.where('visitId').equals(visitId).modify({ head: 0 })
        await db.chairDrafts.update(id, { head: 1 })
        await staleIn(visitId)
      })
      await copySoon(visitId)
    },

    async setDraftStatus(id: string, status: string, expectOwner?: string) {
      const owner = await currentOwner(expectOwner)
      const visitId = await db.transaction('rw', db.chairDrafts, db.chairSessions, async () => {
        const row = await db.chairDrafts.get(id)
        if (!row || row.owner !== owner) throw new Error('Versione di bozza inesistente.')
        await db.chairDrafts.update(id, { status })
        await staleIn(row.visitId)
        return row.visitId
      })
      await copySoon(visitId)
    },

    async deleteDrafts(visitId: string) {
      vault.key()
      const n = await db.transaction('rw', db.chairDrafts, db.chairSessions, async () => {
        const ids = (await db.chairDrafts.where('visitId').equals(visitId).primaryKeys()) as string[]
        await db.chairDrafts.bulkDelete(ids)
        const s = await db.chairSessions.get(visitId)
        if (s && ids.length) await db.chairSessions.put({ ...s, noteDirty: true, dropped: [...(s.dropped ?? []), ...ids] })
        return ids.length
      })
      await copySoon(visitId)
      return n
    },

    async reconcile(visitId?: string) {
      const owner = await currentOwner()
      let ids: string[]
      if (visitId) ids = [visitId]
      else {
        await dropOrphans()
        const [sessions, copies] = await db.transaction('r', db.chairSessions, db.chairNotes, async () => [await db.chairSessions.toArray(), await db.chairNotes.toArray()] as const)
        const vers = new Map(copies.map((c) => [c.id, c.ver]))
        const done = new Set(sessions.filter((s) => s.owner !== owner || copyInStep(s, vers.get(s.id))).map((s) => s.id))
        ids = [...new Set([...sessions.map((s) => s.id), ...vers.keys()])].filter((id) => !done.has(id))
      }
      let changed = 0
      for (const id of ids) {
        try {
          if (await reconcileVisit(id, owner)) changed++
        } catch (e) {
          // Una riga illeggibile o di un formato più nuovo resta com'è e non ferma le altre.
          if (visitId || !vault.unlocked || e instanceof ChairOwnerChangedError || isQuotaError(e)) throw e
        }
      }
      return changed
    },

    onCopyChange(listener: () => void) {
      copyListeners.add(listener)
      return () => {
        copyListeners.delete(listener)
      }
    },

    async purge() {
      vault.key()
      const before = await local.count()
      const ids = await db.transaction('rw', [db.chairSessions, db.chairDrafts, db.patients, db.vault, db.graves], () =>
        reconcileChairIn(db, { orphans: false, graves: true }),
      )
      const after = await local.count()
      if (ids.length) emitDeleted({ visitIds: ids })
      return { sessions: before.sessions - after.sessions, drafts: before.drafts - after.drafts }
    },

    async count() {
      return { sessions: await db.chairSessions.count(), drafts: await db.chairDrafts.count() }
    },

    onExternalChange(listener: (visitId: string) => void) {
      external.add(listener)
      return () => {
        external.delete(listener)
      }
    },

    onDeleted(listener: (d: ChairDeletion) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  return local
}
