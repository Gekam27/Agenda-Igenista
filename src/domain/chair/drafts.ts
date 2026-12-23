/**
 * In poltrona v2, Fase 2 — archivio delle VERSIONI DELLE BOZZE della nota (interfaccia stabile).
 *
 * Contratto: docs/in-poltrona/FASI2-3-CONTRATTO.md ("Fase 2", punto 1, e "Fase 2 — come è stata implementata").
 *
 * La Fase 2 conserva versioni di bozza con un contenuto OPACO (`payload`): è la Fase 3 a definirne il tipo
 * (`ChairDraft`, motore di riorganizzazione L1 v2). Qui ci sono solo:
 * - i tipi di una versione salvata e dei dati per salvarne una;
 * - l'interfaccia {@link ChairDraftRepository} (salva, elenca, ultima, testa corrente, precedente/successiva,
 *   cancellazione);
 * - {@link InMemoryChairDraftRepository}, implementazione in memoria per i test della Fase 3.
 * L'implementazione persistente (Dexie, cifrata, solo locale) è in `src/domain/chair/persistence.ts` sopra
 * `src/data/chairLocal.ts`.
 *
 * Regole (uguali per ogni implementazione):
 * 1. Ogni versione appartiene a UNA seduta (`visitId`) e a UN paziente (`patientId`), per sempre. Ogni metodo
 *    riceve il {@link SessionRef}: versioni della stessa visita con un altro paziente → `paziente-diverso`.
 * 2. `version` = 1, 2, 3… per visita, crescente, mai riutilizzato (anche dopo annulla + nuova modifica, che crea
 *    un ramo: il ramo si legge da `parentId`).
 * 3. Una versione salvata non cambia più, tranne `status` (con {@link ChairDraftRepository.setStatus}).
 * 4. "Annulla/ripristina tra versioni" = spostare la TESTA (`head`/`setHead`) su `previous`/`next`, senza creare
 *    né cancellare versioni. `save` sposta sempre la testa sulla nuova versione.
 * 5. Le versioni restano su questo dispositivo. Verso backup e sincronizzazione va solo la corrente, dentro la copia
 *    cifrata della seduta (copy.ts). Una bozza arrivata da un altro dispositivo diventa una nuova versione.
 * 6. Errori: `ChairError` (`paziente-diverso`, `appunto-inesistente` per una versione che non c'è,
 *    `spazio-insufficiente` se il dispositivo è pieno: niente è stato scritto, si può riprovare).
 *
 * Nessun tipo DOM, nessuna dipendenza da Dexie: compila con tsconfig.sw.
 */
import type { SessionRef } from './session'
import { ChairError } from './types'

/** Una versione salvata di una bozza. `P` = contenuto, definito dalla Fase 3 (`ChairDraft`). */
export interface ChairDraftVersion<P = unknown> {
  /** Id della versione (unico in tutto l'archivio). */
  id: string
  visitId: string
  patientId: string
  /** 1, 2, 3… per visita, crescente, mai riutilizzato. */
  version: number
  /** Versione da cui deriva (la testa al momento del salvataggio, o quella indicata dal chiamante). */
  parentId?: string
  /** Stato deciso dalla Fase 3 (es. 'bozza', 'approvata', 'superata'). Opaco per la Fase 2. */
  status: string
  /** ms epoch. */
  createdAt: number
  /** Contenuto della bozza (cifrato a riposo). Deve essere serializzabile in JSON. */
  payload: P
}

/** Dati per salvare una nuova versione. */
export interface SaveDraftInput<P = unknown> {
  /**
   * Id scelto dal chiamante (facoltativo): salvare di nuovo lo stesso id per la stessa visita restituisce la
   * versione già salvata senza crearne un'altra (doppia pressione). Id di un'altra visita → `id-duplicato`.
   */
  id?: string
  /** Predefinito: la testa attuale (se c'è). Deve essere una versione della stessa visita. */
  parentId?: string
  status: string
  payload: P
}

/**
 * Archivio delle versioni di bozza di una seduta. Tutti i metodi sono asincroni e ricevono `{ visitId, patientId }`.
 * Le versioni restituite sono copie: modificarle non cambia l'archivio.
 */
export interface ChairDraftRepository<P = unknown> {
  /** Salva una nuova versione (numero = ultima + 1) e la rende la testa. */
  save(ref: SessionRef, input: SaveDraftInput<P>): Promise<ChairDraftVersion<P>>
  /** Una versione per id (undefined se non c'è o è di un'altra visita). */
  get(ref: SessionRef, id: string): Promise<ChairDraftVersion<P> | undefined>
  /** Tutte le versioni della visita, per numero crescente. */
  list(ref: SessionRef): Promise<ChairDraftVersion<P>[]>
  /** La versione con il numero più alto, o undefined. */
  latest(ref: SessionRef): Promise<ChairDraftVersion<P> | undefined>
  /** La versione corrente (dopo annulla/ripristina); se non è mai stata scelta, l'ultima. */
  head(ref: SessionRef): Promise<ChairDraftVersion<P> | undefined>
  /** Sposta la testa su una versione esistente della visita. @throws ChairError appunto-inesistente */
  setHead(ref: SessionRef, id: string): Promise<ChairDraftVersion<P>>
  /** La versione con il numero immediatamente più basso di `id`, o undefined. @throws ChairError appunto-inesistente */
  previous(ref: SessionRef, id: string): Promise<ChairDraftVersion<P> | undefined>
  /** La versione con il numero immediatamente più alto di `id`, o undefined. @throws ChairError appunto-inesistente */
  next(ref: SessionRef, id: string): Promise<ChairDraftVersion<P> | undefined>
  /** Cambia solo lo stato di una versione (il contenuto non cambia mai). @throws ChairError appunto-inesistente */
  setStatus(ref: SessionRef, id: string, status: string): Promise<ChairDraftVersion<P>>
  /** Cancella tutte le versioni della visita. Restituisce quante erano. */
  deleteAll(ref: SessionRef): Promise<number>
}

// ---------------------------------------------------------------------------------------------------
// Funzioni condivise dalle implementazioni (pure)
// ---------------------------------------------------------------------------------------------------

/** Controlla che le versioni trovate per la visita siano dello stesso paziente. */
export function assertDraftPatient(ref: SessionRef, found: readonly { patientId: string }[]): void {
  if (found.some((d) => d.patientId !== ref.patientId)) {
    throw new ChairError('paziente-diverso', 'Le bozze di questa visita appartengono a un altro paziente.')
  }
}

/** Precedente/successiva per numero di versione in un elenco ordinato. */
export function neighbour<T extends { id: string; version: number }>(
  sorted: readonly T[],
  id: string,
  dir: -1 | 1,
): T | undefined {
  const i = sorted.findIndex((d) => d.id === id)
  if (i < 0) throw new ChairError('appunto-inesistente', 'Versione di bozza inesistente.')
  return sorted[i + dir]
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

let counter = 0
function defaultId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c?.randomUUID) return c.randomUUID()
  counter += 1
  return `draft-${Date.now().toString(36)}-${counter.toString(36)}`
}

/**
 * Archivio in memoria (test della Fase 3, e riferimento del comportamento). Il contenuto viene copiato in JSON
 * a ogni salvataggio e a ogni lettura, come farebbe l'archivio persistente.
 */
export class InMemoryChairDraftRepository<P = unknown> implements ChairDraftRepository<P> {
  private readonly rows = new Map<string, ChairDraftVersion<P>>()
  private readonly heads = new Map<string, string>()
  private readonly now: () => number
  private readonly newId: () => string

  constructor(deps: { now?: () => number; newId?: () => string } = {}) {
    this.now = deps.now ?? (() => Date.now())
    this.newId = deps.newId ?? defaultId
  }

  private sorted(ref: SessionRef): ChairDraftVersion<P>[] {
    const all = [...this.rows.values()].filter((d) => d.visitId === ref.visitId)
    assertDraftPatient(ref, all)
    return all.sort((a, b) => a.version - b.version)
  }

  private must(ref: SessionRef, id: string): ChairDraftVersion<P> {
    const d = this.sorted(ref).find((x) => x.id === id)
    if (!d) throw new ChairError('appunto-inesistente', 'Versione di bozza inesistente.')
    return d
  }

  async save(ref: SessionRef, input: SaveDraftInput<P>): Promise<ChairDraftVersion<P>> {
    const all = this.sorted(ref)
    if (input.id !== undefined) {
      const existing = this.rows.get(input.id)
      if (existing && existing.visitId === ref.visitId) return clone(existing)
      if (existing) throw new ChairError('id-duplicato', 'Id di bozza già usato da un’altra visita.')
    }
    const head = await this.head(ref)
    const parentId = input.parentId ?? head?.id
    if (parentId !== undefined && !all.some((d) => d.id === parentId)) {
      throw new ChairError('appunto-inesistente', 'La versione di partenza non esiste.')
    }
    const row: ChairDraftVersion<P> = {
      id: input.id ?? this.newId(),
      visitId: ref.visitId,
      patientId: ref.patientId,
      version: (all.at(-1)?.version ?? 0) + 1,
      ...(parentId !== undefined ? { parentId } : {}),
      status: input.status,
      createdAt: this.now(),
      payload: clone(input.payload),
    }
    this.rows.set(row.id, row)
    this.heads.set(ref.visitId, row.id)
    return clone(row)
  }

  async get(ref: SessionRef, id: string): Promise<ChairDraftVersion<P> | undefined> {
    const d = this.sorted(ref).find((x) => x.id === id)
    return d && clone(d)
  }

  async list(ref: SessionRef): Promise<ChairDraftVersion<P>[]> {
    return this.sorted(ref).map(clone)
  }

  async latest(ref: SessionRef): Promise<ChairDraftVersion<P> | undefined> {
    const d = this.sorted(ref).at(-1)
    return d && clone(d)
  }

  async head(ref: SessionRef): Promise<ChairDraftVersion<P> | undefined> {
    const all = this.sorted(ref)
    const h = this.heads.get(ref.visitId)
    const d = all.find((x) => x.id === h) ?? all.at(-1)
    return d && clone(d)
  }

  async setHead(ref: SessionRef, id: string): Promise<ChairDraftVersion<P>> {
    const d = this.must(ref, id)
    this.heads.set(ref.visitId, id)
    return clone(d)
  }

  async previous(ref: SessionRef, id: string): Promise<ChairDraftVersion<P> | undefined> {
    const d = neighbour(this.sorted(ref), id, -1)
    return d && clone(d)
  }

  async next(ref: SessionRef, id: string): Promise<ChairDraftVersion<P> | undefined> {
    const d = neighbour(this.sorted(ref), id, 1)
    return d && clone(d)
  }

  async setStatus(ref: SessionRef, id: string, status: string): Promise<ChairDraftVersion<P>> {
    const d = this.must(ref, id)
    const next = { ...d, status }
    this.rows.set(id, next)
    return clone(next)
  }

  async deleteAll(ref: SessionRef): Promise<number> {
    const all = this.sorted(ref)
    for (const d of all) this.rows.delete(d.id)
    this.heads.delete(ref.visitId)
    return all.length
  }
}
