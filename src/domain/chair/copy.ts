/**
 * In poltrona — la COPIA DI SICUREZZA degli appunti non ancora approvati (tabella `chairNotes`).
 *
 * Contratto: docs/in-poltrona/BOZZE-PROTETTE.md. La seduta e le versioni di bozza su cui si lavora restano locali
 * (`chairSessions`, `chairDrafts`). Di ogni seduta esiste una copia, cifrata come ogni altro dato, che entra nel
 * backup e nella sincronizzazione. Qui c'è solo logica pura:
 * - {@link noteCopy}: che cosa entra nella copia (la seduta senza le pile annulla/ripristina e la bozza corrente);
 * - {@link joinCopies}: come si uniscono due copie scritte senza vedersi. Nessun testo si perde: gli appunti si
 *   sommano; dello stesso appunto corretto in due modi restano entrambi i testi, il secondo "da controllare".
 *
 * Proprietà di `joinCopies` (verificate con prove casuali): `join(a, b) = join(b, a)` e
 * `join(a, join(a, b)) = join(a, b)`. Senza, due dispositivi continuerebbero a rimandarsi la copia all'infinito.
 *
 * Nessun tipo DOM: compila con tsconfig.sw.
 */
import { mergeParallelDrafts } from './organize/draft'
import { sha256Hex } from './organize/sha256'
import type { ChairDraft } from './organize/types'
import { normalizeSession, type ChairSegment, type ChairSession, type SegmentVersion } from './session'

export const NOTE_COPY_FORMAT = 1

/** La versione corrente della bozza, com'era salvata (`data` = ChairDraft). */
export interface DraftCopy {
  id: string
  version: number
  parentId?: string
  status: string
  createdAt: number
  data: unknown
}

export interface NoteCopy {
  format: typeof NOTE_COPY_FORMAT
  /** Senza annulla/ripristina: valgono solo per chi ha dato i comandi. */
  session: ChairSession
  draft?: DraftCopy
  /** Id delle versioni di bozza già superate (o scartate) da chi ha scritto la copia. */
  oldDrafts: string[]
}

/** Quante versioni di bozza superate si ricordano. */
const OLD_DRAFTS_MAX = 2000

/** Testo confrontabile: chiavi in ordine, senza proprietà undefined. */
export function canonical(v: unknown): string {
  const sort = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(sort)
      : x && typeof x === 'object'
        ? Object.fromEntries(
            Object.entries(x)
              .filter(([, y]) => y !== undefined)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, y]) => [k, sort(y)]),
          )
        : x
  return JSON.stringify(sort(v))
}

const byCreation = (a: ChairSegment, b: ChairSegment) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const unique = (ids: string[]) => [...new Set(ids)].sort().slice(0, OLD_DRAFTS_MAX)

/** Come {@link noteCopy}, dalla seduta com'è salvata sul disco. */
export function copyOfSaved(data: unknown, draft: DraftCopy | undefined, known: readonly string[]): NoteCopy {
  return JSON.parse(JSON.stringify(noteCopy(normalizeSession(data), draft, known))) as NoteCopy
}

/** La copia di una seduta e della sua bozza corrente. `known` = id di tutte le versioni di bozza viste qui. */
export function noteCopy(session: ChairSession, draft: DraftCopy | undefined, known: readonly string[]): NoteCopy {
  return {
    format: NOTE_COPY_FORMAT,
    session: { ...session, segments: [...session.segments].sort(byCreation), undo: [], redo: [] },
    ...(draft ? { draft } : {}),
    oldDrafts: unique(known.filter((id) => id !== draft?.id)),
  }
}

/** Legge una copia arrivata da fuori. Lancia se il formato è di un'app più nuova o il contenuto non torna. */
export function parseNoteCopy(raw: unknown, visitId: string, patientId: string): NoteCopy {
  const c = raw as Partial<NoteCopy> | undefined
  if (!c || c.format !== NOTE_COPY_FORMAT || !Array.isArray(c.oldDrafts)) throw new Error('Copia degli appunti in un formato sconosciuto.')
  const session = normalizeSession(c.session)
  if (session.visitId !== visitId || session.patientId !== patientId) throw new Error('Copia degli appunti incoerente.')
  return { ...(c as NoteCopy), session }
}

export function sameCopy(a: NoteCopy, b: NoteCopy): boolean {
  return canonical(a) === canonical(b)
}

/** Solo gli appunti, senza la bozza: se non cambiano, la seduta locale non si tocca. */
export function sameNotes(a: NoteCopy, b: NoteCopy): boolean {
  return canonical(a.session) === canonical(b.session)
}

// ---------------------------------------------------------------------------------------------------
// Unione
// ---------------------------------------------------------------------------------------------------

/** Quante versioni iniziali hanno in comune (la cronologia di un appunto si allunga soltanto). */
function commonVersions(a: SegmentVersion[], b: SegmentVersion[]): number {
  let n = 0
  while (n < a.length && n < b.length && canonical(a[n]) === canonical(b[n])) n++
  return n
}

/** Diventato personale per prudenza in un'unione, non per scelta (la cronologia dice ancora 'clinico'). */
const heldPersonal = (s: ChairSegment) => s.visibility !== 'clinico' && s.versions.at(-1)?.visibility === 'clinico'
const personal = (s: ChairSegment): ChairSegment => (s.visibility === 'personale' ? s : { ...s, visibility: 'personale' })

/** Lo stesso appunto in due copie. Il secondo elemento, se c'è, è il testo alternativo da controllare. */
function joinSegment(a: ChairSegment, b: ChairSegment): [ChairSegment, ChairSegment?] {
  const n = commonVersions(a.versions, b.versions)
  const updatedAt = Math.max(a.updatedAt, b.updatedAt)
  if (n === a.versions.length && n === b.versions.length) {
    // Stesso testo: cambiano solo cestino, posizione o "da controllare". Vale l'ultimo; nel dubbio non si toglie.
    const rank = (s: ChairSegment) => [s.updatedAt, s.deleted ? 0 : 1, s.incomplete ? 1 : 0, -s.seq]
    const ra = rank(a)
    const rb = rank(b)
    const i = ra.findIndex((x, k) => x !== rb[k])
    const win = i < 0 || ra[i] > rb[i] ? a : b
    return [a.visibility === b.visibility ? win : personal(win)]
  }
  if (n === a.versions.length || n === b.versions.length) {
    // Una discende dall'altra: vale la più lunga. Un cestino che non aveva visto l'ultima correzione non conta.
    const [old, next] = n === a.versions.length ? [a, b] : [b, a]
    const reclassified = next.versions.slice(n).some((v) => v.reason === 'riclassificato')
    const out = { ...next, updatedAt }
    return [heldPersonal(old) && !reclassified ? personal(out) : out]
  }
  // Corretto in due modi senza vedersi: restano entrambi i testi.
  const la = a.versions.at(-1)!
  const lb = b.versions.at(-1)!
  const aWins = la.at !== lb.at ? la.at > lb.at : a.versions.length !== b.versions.length ? a.versions.length > b.versions.length : canonical(a.versions) > canonical(b.versions)
  const [win, lose] = aWins ? [a, b] : [b, a]
  const guard = (s: ChairSegment) => (a.visibility === 'personale' || b.visibility === 'personale' ? personal(s) : s)
  const main = guard({ ...win, updatedAt: win.updatedAt })
  // L'id dipende dal punto in cui le due storie si dividono: chi unisce più volte ritrova lo stesso appunto.
  const id = `${lose.id}~${sha256Hex(canonical(lose.versions[n])).slice(0, 12)}`
  if (lose.text !== win.text) return [main, guard({ ...lose, id, incomplete: !lose.deleted })]
  // Arrivati allo stesso testo: ne basta uno. Se la storia scartata ha testi suoi (scritti e poi annullati) resta nel cestino.
  const kept = main.deleted && !lose.deleted ? { ...main, deleted: false } : main
  const seen = new Set(win.versions.map((v) => v.text))
  return lose.versions.every((v) => seen.has(v.text)) ? [kept] : [kept, guard({ ...lose, id, deleted: true })]
}

const activeIds = (s: ChairSession) =>
  s.segments
    .filter((x) => !x.deleted)
    .sort((x, y) => x.seq - y.seq || byCreation(x, y))
    .map((x) => x.id)

function joinSessions(a: ChairSession, b: ChairSession): ChairSession {
  const map = new Map<string, ChairSegment>()
  const put = (s: ChairSegment) => {
    const cur = map.get(s.id)
    if (!cur) return void map.set(s.id, s)
    const [main, extra] = joinSegment(cur, s)
    map.set(s.id, main)
    if (extra) put(extra)
  }
  for (const s of [...a.segments].sort(byCreation)) put(s)
  for (const s of [...b.segments].sort(byCreation)) put(s)

  // Ordine: quello della copia più recente; gli appunti che non conosceva vanno dove cadono nel tempo.
  const oa = activeIds(a)
  const ob = activeIds(b)
  const newer = a.updatedAt !== b.updatedAt ? a.updatedAt > b.updatedAt : oa.length !== ob.length ? oa.length > ob.length : oa.join() >= ob.join()
  const order = (newer ? oa : ob).filter((id) => map.get(id) && !map.get(id)!.deleted)
  const placed = new Set(order)
  for (const s of [...map.values()].filter((x) => !x.deleted && !placed.has(x.id)).sort(byCreation)) {
    let at = 0
    order.forEach((id, i) => {
      if (byCreation(map.get(id)!, s) < 0) at = i + 1
    })
    order.splice(at, 0, s.id)
  }
  const seq = new Map(order.map((id, i) => [id, i]))
  const segments = [...map.values()].map((s) => (s.deleted || seq.get(s.id) === s.seq ? s : { ...s, seq: seq.get(s.id)! })).sort(byCreation)

  const covers = (s: ChairSession) => s.status === 'chiusa' && canonical([...s.segments].sort(byCreation)) === canonical(segments)
  const last = a.updatedAt === b.updatedAt ? undefined : a.updatedAt > b.updatedAt ? a : b
  let status: ChairSession['status']
  // Chiusa solo se chi l'ha chiusa conosceva tutti gli appunti: altrimenti torna tra le sedute da completare.
  if (a.status === 'chiusa' || b.status === 'chiusa') status = covers(a) || covers(b) ? 'chiusa' : 'in-pausa'
  else status = a.status === b.status ? a.status : last ? last.status : 'in-pausa'

  return {
    schema: a.schema,
    visitId: a.visitId,
    patientId: a.patientId,
    status,
    segments,
    undo: [],
    redo: [],
    createdAt: Math.min(a.createdAt, b.createdAt),
    updatedAt: Math.max(a.updatedAt, b.updatedAt),
  }
}

function joinDrafts(a: NoteCopy, b: NoteCopy): Pick<NoteCopy, 'draft' | 'oldDrafts'> {
  const old = [...a.oldDrafts, ...b.oldDrafts]
  let da = a.draft && !old.includes(a.draft.id) ? a.draft : undefined
  let dbb = b.draft && !old.includes(b.draft.id) ? b.draft : undefined
  if (!da && !dbb && a.draft && b.draft && !a.oldDrafts.includes(a.draft.id) && !b.oldDrafts.includes(b.draft.id)) {
    // Ognuna crede superata la bozza dell'altra (testa riportata indietro): vale la più recente.
    if (a.draft.createdAt !== b.draft.createdAt ? a.draft.createdAt > b.draft.createdAt : a.draft.id > b.draft.id) da = a.draft
    else dbb = b.draft
  }
  const done = (draft: DraftCopy | undefined, more: string[] = []) => ({
    ...(draft ? { draft } : {}),
    oldDrafts: unique([...old, ...more].filter((id) => id !== draft?.id)),
  })
  if (!da || !dbb) return done(da ?? dbb)
  if (da.id === dbb.id) return done(canonical(da) >= canonical(dbb) ? da : dbb)
  const aWins = da.createdAt !== dbb.createdAt ? da.createdAt > dbb.createdAt : da.id > dbb.id
  const [win, lose] = aWins ? [da, dbb] : [dbb, da]
  const merged = mergeParallelDrafts(win.data as ChairDraft, lose.data as ChairDraft)
  if (!merged) return done(win, [lose.id])
  const id = `u-${sha256Hex(`${win.id}|${lose.id}`).slice(0, 32)}`
  const version = Math.max(win.version, lose.version) + 1
  return done(
    { id, version, parentId: win.id, status: merged.status, createdAt: win.createdAt, data: { ...merged, id, version, parentId: win.id } },
    [win.id, lose.id],
  )
}

/** `next` è la continuazione di `prev` (nessuno l'ha cambiata nel frattempo): vale lei, si ricordano le bozze superate. */
export function continueCopy(next: NoteCopy, prev: NoteCopy): NoteCopy {
  const old = [...next.oldDrafts, ...prev.oldDrafts, ...(prev.draft ? [prev.draft.id] : [])]
  return { ...next, oldDrafts: unique(old.filter((id) => id !== next.draft?.id)) }
}

/** Unisce due copie della stessa seduta. */
export function joinCopies(a: NoteCopy, b: NoteCopy): NoteCopy {
  if (sameCopy(a, b)) return a
  const session = joinSessions(a.session, b.session)
  const { draft, oldDrafts } = joinDrafts(a, b)
  return { format: NOTE_COPY_FORMAT, session, ...(draft ? { draft } : {}), oldDrafts }
}
