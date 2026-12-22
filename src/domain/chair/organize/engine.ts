/**
 * In poltrona v2, Fase 3 — motore L1 v2: dagli appunti alle voci della bozza, "classificare, non riscrivere".
 *
 * 1. Ogni appunto si divide in frasi solo su confini forti (text.ts); una frase che comincia con una correzione
 *    ("Anzi 4") o che è solo una risposta ("No.") si unisce alla precedente, anche se è nell'appunto dopo.
 * 2. Dentro una frase si divide sui connettori come la Fase 0 (splitClause), ma mai dopo una negazione,
 *    un'incertezza o una correzione: se una divisione separasse una negazione da ciò che nega, la frase resta intera.
 * 3. Ogni voce = span originali + flag + sezione a punteggio (classify.ts). Gli appunti personali vanno SOLO in
 *    `personali` e mai insieme ad appunti clinici.
 * 4. Duplicati segnati solo se identici; contraddizioni segnate su entrambe le voci; nessuna correzione applicata.
 * Funzioni pure, deterministiche (stesso ingresso → stesse voci, stessi id).
 */
import { foldText, spokenPunctuation } from '../../spokenPunctuation'
import { ANSWER_ONLY, ANSWER_START, BOLD_NEG_AFTER, negationStart, normalizeLine, splitClause, startsWithCorrection, stripFillers } from '../../tidyNotes'
import type { Visibility } from '../types'
import { classifyClinical } from './classify'
import { proposeField } from './fields'
import {
  correctionTokens,
  negationTokens,
  numberTokens,
  POSTFIX_NEG_RE,
  strongClauses,
  toothTokens,
  trimRange,
  uncertaintyTokens,
  type NumberToken,
  type Range,
  type Token,
  type ToothToken,
} from './text'
import { SECTION_ORDER, type DraftItem, type EngineInfo, type Flag, type Section, type SourceRef } from './types'

export const ENGINE: EngineInfo = { level: 'L1', name: 'nordic-l1', version: '2.0.0' }

/** Un appunto come lo vede il motore: solo ciò che serve, niente cronologia. */
export interface OrganizeSegment {
  id: string
  /** Testo corrente. */
  text: string
  /** Indice della versione corrente (`versions.length - 1`). */
  version: number
  visibility: Visibility
}

/** Analisi di un appunto, calcolata una volta. */
export interface SegmentScan {
  seg: OrganizeSegment
  clauses: Range[]
  neg: Token[]
  unc: Token[]
  corr: Token[]
  nums: NumberToken[]
  teeth: ToothToken[]
}

export function scanSegment(seg: OrganizeSegment): SegmentScan {
  const nums = numberTokens(seg.text)
  return {
    seg,
    clauses: strongClauses(seg.text),
    neg: negationTokens(seg.text),
    unc: uncertaintyTokens(seg.text),
    corr: correctionTokens(seg.text),
    nums,
    teeth: toothTokens(seg.text, nums),
  }
}

/** Un pezzo di voce in costruzione: uno o più span (anche in appunti diversi, per le correzioni). */
interface Unit {
  parts: { scan: SegmentScan; range: Range }[]
  visibility: Visibility
}

const within = (t: { start: number; end: number }, r: Range) => t.start >= r[0] && t.end <= r[1]

/**
 * Integrità delle negazioni (stessa regola del validatore): ogni negazione/incertezza/correzione di una frase forte
 * deve stare in un pezzo che arriva fino alla fine della frase; una negazione che segue il termine ("carie assente")
 * deve stare con la parola prima.
 */
export function guardsIntact(scan: SegmentScan, clause: Range, pieces: Range[]): boolean {
  const text = scan.seg.text
  for (const t of [...scan.neg, ...scan.unc, ...scan.corr]) {
    if (!within(t, clause)) continue
    let prevStart = -1
    if (POSTFIX_NEG_RE.test(t.token)) {
      const prevWord = /[\p{L}\p{N}]+[^\p{L}\p{N}]*$/u.exec(text.slice(clause[0], t.start))
      if (prevWord) prevStart = clause[0] + (prevWord.index ?? 0)
    }
    const ok = pieces.some((p) => within(t, p) && p[1] >= clause[1] && (prevStart < 0 || p[0] <= prevStart))
    if (!ok) return false
  }
  return true
}

/** Divide una frase con le regole della Fase 0; se le posizioni non tornano o una guardia salta, la frase resta intera. */
function softSplit(scan: SegmentScan, clause: Range): Range[] {
  const text = scan.seg.text
  const s = text.slice(clause[0], clause[1])
  let pieces: string[]
  try {
    pieces = splitClause(s)
  } catch {
    return [clause]
  }
  if (pieces.length <= 1) return [clause]
  const out: Range[] = []
  let cursor = 0
  for (const piece of pieces) {
    const at = s.indexOf(piece, cursor)
    if (at < 0) return [clause]
    cursor = at + piece.length
    const r = trimRange(text, clause[0] + at, clause[0] + at + piece.length)
    if (r) out.push(r)
  }
  if (!out.length) return [clause]
  // classificare, non riscrivere: i connettori tolti dalla divisione ("e poi", "e") restano all'inizio del pezzo dopo
  out[0] = [clause[0], out[0][1]]
  out[out.length - 1] = [out[out.length - 1][0], clause[1]]
  for (let i = 1; i < out.length; i++) {
    const r = trimRange(text, out[i - 1][1], out[i][1])
    if (r) out[i] = r
  }
  // un pezzo fatto solo di riempitivi o di un numero non sta in piedi da solo: niente divisione
  if (out.some((r) => !/\p{L}/u.test(stripFillers(text.slice(r[0], r[1]))))) return [clause]
  return guardsIntact(scan, clause, out) ? out : [clause]
}

function isListNumber(text: string, r: Range): boolean {
  return /^\d{1,3}[.)]?$/.test(text.slice(r[0], r[1]))
}

/** Frasi di tutti gli appunti, con le unioni (numero d'elenco + frase, correzioni, risposte brevi). */
function buildUnits(scans: SegmentScan[]): Unit[] {
  const units: Unit[] = []
  for (const scan of scans) {
    const text = scan.seg.text
    const vis = scan.seg.visibility
    const clauses = scan.clauses
    let pendingStart: number | undefined
    let firstOfSegment = true
    for (let i = 0; i < clauses.length; i++) {
      let r: Range = clauses[i]
      if (isListNumber(text, r) && i + 1 < clauses.length) {
        pendingStart ??= r[0]
        continue
      }
      if (pendingStart !== undefined) {
        r = [pendingStart, r[1]]
        pendingStart = undefined
      }
      const body = text.slice(r[0], r[1])
      const bare = stripFillers(body).replace(/^[\s?!]+/, '')
      const ans = ANSWER_START.exec(bare)
      const prevEnd = i > 0 ? clauses[i - 1][1] : -1
      const afterQuestion = i > 0 && text[prevEnd - 1] === '?' && !!ans
      const attach = startsWithCorrection(body) || ANSWER_ONLY.test(bare) || (!!ans && startsWithCorrection(bare.slice(ans[0].length))) || afterQuestion
      const last = units[units.length - 1]
      if (attach && last && last.visibility === vis) {
        const lp = last.parts[last.parts.length - 1]
        if (lp.scan === scan && !firstOfSegment) lp.range = [lp.range[0], r[1]]
        else last.parts.push({ scan, range: r })
      } else {
        units.push({ parts: [{ scan, range: r }], visibility: vis })
      }
      firstOfSegment = false
    }
  }
  return units
}

function sourceOf(scan: SegmentScan, r: Range): SourceRef {
  return { segmentId: scan.seg.id, segmentVersion: scan.seg.version, span: [r[0], r[1]] }
}

/** Flag di testo per una voce dalle sue parti. */
function textFlags(parts: { scan: SegmentScan; range: Range }[]): Flag[] {
  const flags: Flag[] = []
  for (const { scan, range } of parts) {
    const src = (t: { start: number; end: number }) => sourceOf(scan, [t.start, t.end])
    for (const t of scan.neg) if (within(t, range)) flags.push({ kind: 'negazione', token: t.token, source: src(t) })
    for (const t of scan.unc) if (within(t, range)) flags.push({ kind: 'incertezza', token: t.token, source: src(t) })
    for (const t of scan.corr) if (within(t, range)) flags.push({ kind: 'correzione', token: t.token, source: src(t) })
    for (const n of scan.nums) {
      if (!within(n, range)) continue
      flags.push({
        kind: 'numero',
        original: n.original,
        normalized: n.normalized,
        value: n.value,
        ...(n.unit ? { unit: n.unit } : {}),
        sospetto: n.sospetto,
        source: src(n),
      })
    }
    for (const d of scan.teeth) {
      if (!within(d, range)) continue
      flags.push({
        kind: 'dente',
        original: d.original,
        fdi: d.fdi,
        proposto: d.proposto,
        valido: d.valido,
        ...(d.dentizione ? { dentizione: d.dentizione } : {}),
        source: src(d),
      })
    }
  }
  return flags
}

/** Forma normalizzata sicura (punteggiatura detta, numeri in cifre, unità), o undefined se uguale/insicura. */
export function safeDisplay(text: string, flags: Flag[]): string | undefined {
  if (flags.some((f) => f.kind === 'numero' && f.sospetto)) return undefined
  let d: string
  try {
    d = normalizeLine(spokenPunctuation(text))
  } catch {
    return undefined
  }
  d = d.replace(/\s*\n\s*/g, ' ').replace(/[ \t]+/g, ' ').replace(/ ([,;:.])/g, '$1').trim().replace(/[,;:.]+$/, '')
  d = stripFillers(d).trim()
  if (!d) return undefined
  d = d.charAt(0).toLocaleUpperCase('it') + d.slice(1)
  if (d === text) return undefined
  return displayNumbersOk(text, d, flags) ? d : undefined
}

/**
 * La forma normalizzata non perde e non inventa numeri: ogni numero in cifre di `display` è nel testo o è la forma
 * normalizzata di un numero/dente segnato; ogni numero segnato compare in `display` (normalizzato o com'era detto).
 */
export function displayNumbersOk(text: string, display: string, flags: Flag[]): boolean {
  const allowed = new Set<string>()
  for (const m of text.matchAll(/\d+(?:[.,]\d+)?/g)) allowed.add(m[0].replace('.', ','))
  for (const f of flags) {
    if (f.kind === 'numero') for (const m of f.normalized.matchAll(/\d+(?:,\d+)?/g)) allowed.add(m[0])
    if (f.kind === 'dente') allowed.add(f.fdi)
  }
  for (const m of display.matchAll(/\d+(?:[.,]\d+)?/g)) if (!allowed.has(m[0].replace('.', ','))) return false
  const fd = foldText(display)
  for (const f of flags) {
    if (f.kind !== 'numero') continue
    if (!fd.includes(foldText(f.normalized)) && !fd.includes(foldText(f.original)) && !fd.includes(fmtValue(f.value))) return false
  }
  return true
}

const fmtValue = (v: number) => String(v).replace('.', ',')

/** Id stabile di una voce del motore: dalle fonti (stesso appunto, versione e span → stesso id). */
export function ruleItemId(sources: SourceRef[]): string {
  const s = sources[0]
  return `r-${s.segmentId}-${s.segmentVersion}-${s.span[0]}-${s.span[1]}${sources.length > 1 ? `+${sources.length}` : ''}`
}

function buildItem(parts: { scan: SegmentScan; range: Range }[], visibility: Visibility): DraftItem {
  const sources = parts.map(({ scan, range }) => sourceOf(scan, range))
  const text = parts.map(({ scan, range }) => scan.seg.text.slice(range[0], range[1])).join(' ')
  const flags = textFlags(parts)
  let section: Section = 'personali'
  if (visibility === 'clinico') {
    const c = classifyClinical(text)
    section = c.section
    if (c.notDone) flags.push({ kind: 'non_eseguito' })
    if (c.tie) flags.push({ kind: 'ambiguo', reason: 'La voce potrebbe stare in più sezioni.', candidates: c.tie })
    else if (c.unclassified) flags.push({ kind: 'non_classificato' })
  }
  for (const f of [...flags]) {
    if (f.kind === 'dente' && f.proposto) flags.push({ kind: 'ambiguo', reason: `Dente detto a parole o cifra per cifra ("${f.original}"): controlla che sia il ${f.fdi}.` })
    else if (f.kind === 'dente' && !f.valido) flags.push({ kind: 'ambiguo', reason: `Il numero ${f.fdi} non è un dente valido nella numerazione FDI.` })
    else if (f.kind === 'numero' && f.sospetto) flags.push({ kind: 'ambiguo', reason: `Numero da controllare ("${f.original}").` })
  }
  if (/(?<![\d.,])\d{1,2}, \d(?![\d.,])\s*(?:mm|%)/u.test(text)) {
    flags.push({ kind: 'ambiguo', reason: 'Un numero e una misura separati da una virgola: dente e misura, o un numero con la virgola?' })
  }
  const display = safeDisplay(text, flags)
  const item: DraftItem = {
    id: ruleItemId(sources),
    section,
    text,
    ...(display ? { display } : {}),
    sources,
    flags,
    origin: 'regola',
    visibility: section === 'personali' ? 'personale' : 'clinico',
  }
  if (section !== 'personali') {
    const p = proposeField(text, section, flags)
    if (p) item.proposedField = p
  }
  return item
}

/** Voci del motore L1 per gli appunti attivi IN ORDINE. Non segna contraddizioni/duplicati: vedi {@link markRelations}. */
export function organizeItems(segments: readonly OrganizeSegment[]): DraftItem[] {
  const scans = segments.map(scanSegment)
  const items: DraftItem[] = []
  for (const unit of buildUnits(scans)) {
    if (unit.parts.length === 1) {
      const { scan, range } = unit.parts[0]
      for (const piece of softSplit(scan, range)) items.push(buildItem([{ scan, range: piece }], unit.visibility))
    } else {
      items.push(buildItem(unit.parts, unit.visibility))
    }
  }
  return items
}

// ---------------------------------------------------------------------------------------------------
// Relazioni tra voci: duplicati identici e contraddizioni
// ---------------------------------------------------------------------------------------------------

const TERMS: [string, RegExp][] = [
  ['sanguinamento', /(?<![a-z])sanguin[a-z]*/g],
  ['placca', /(?<![a-z])placca/g],
  ['tartaro', /(?<![a-z])tartar[a-z]*/g],
  ['carie', /(?<![a-z])carie/g],
  ['dolore', /(?<![a-z])dolor[a-z]*/g],
  ['tasca', /(?<![a-z])tasc(?:a|he)(?![a-z])/g],
  ['mobilità', /(?<![a-z])mobilita/g],
  ['suppurazione', /(?<![a-z])suppura[a-z]*/g],
  ['sensibilità', /(?<![a-z])sensibilit[a-z]*/g],
  ['recessione', /(?<![a-z])recession[a-z]*/g],
]
const NEG_ONE = /^(?:non|nessun|nessuna|nessuno|senza|assenza|nega|niente|mai|no|né|ne)$/u
const ANY_TERM = /(?<![a-z])(?:sanguin|placca|tartar|carie|dolor|tasc[ah]|mobilita|suppura|sensibilit|recession)/

interface Facts {
  polarity: Map<string, Set<boolean>>
  teeth: Set<string>
  index: Map<'placca' | 'sanguinamento', number>
  recall?: string
}

function factsOf(item: DraftItem): Facts {
  const text = item.text
  const f = foldText(text)
  const src = text.length === f.length ? text.toLowerCase() : f
  const polarity = new Map<string, Set<boolean>>()
  for (const [name, re] of TERMS) {
    for (const m of f.matchAll(re)) {
      const at = m.index ?? 0
      let from = 0
      for (let i = at - 1; i >= 0; i--) if (',;:.?!'.includes(f[i])) { from = i + 1; break }
      let rest = f.slice(at + m[0].length, at + m[0].length + 200).replace(/^\s*[:?]/, '')
      const stop = rest.search(/[,;:.?!]/)
      if (stop >= 0) rest = rest.slice(0, stop)
      const next = rest.search(ANY_TERM)
      if (next >= 0) rest = rest.slice(0, next)
      const negated = negationStart(src, from, at, NEG_ONE) >= 0 || BOLD_NEG_AFTER.test(rest) || /(?<![a-z])(?:assente|assenti|negativ[a-z]*|non presenti?)(?![a-z])/.test(rest)
      const set = polarity.get(name) ?? new Set<boolean>()
      set.add(!negated)
      polarity.set(name, set)
    }
  }
  const teeth = new Set<string>()
  const index = new Map<'placca' | 'sanguinamento', number>()
  for (const fl of item.flags) if (fl.kind === 'dente') teeth.add(fl.fdi)
  const nums = item.flags.filter((x): x is Extract<Flag, { kind: 'numero' }> => x.kind === 'numero')
  const pctNum = nums.find((n) => n.unit === '%' || (!n.unit && !teeth.has(String(n.value))))
  const bareIndex = !!pctNum && !pctNum.unit && /(?<![a-z])(?:placca|sanguinamento|bop)\s+(?:di\s+|del\s+)?\S*\d/.test(f)
  if (pctNum && (item.section === 'indici' || pctNum.unit === '%' || bareIndex)) {
    if (/(?<![a-z])(?:placca|fmps)/.test(f) && !/sanguin|bop|fmbs/.test(f)) index.set('placca', pctNum.value)
    if (/(?<![a-z])(?:sanguinamento|bop|fmbs)/.test(f) && !/placca|fmps/.test(f)) index.set('sanguinamento', pctNum.value)
  }
  let recall: string | undefined
  if (item.section === 'richiamo') {
    const d = nums.filter((n) => n.unit && n.unit !== '%' && n.unit !== 'mm')
    if (d.length === 1) recall = `${d[0].value} ${d[0].unit}`
  }
  return { polarity, teeth, index, recall }
}

function addFlag(item: DraftItem, flag: Flag): void {
  const same = item.flags.some((f) => JSON.stringify(f) === JSON.stringify(flag))
  if (!same) item.flags.push(flag)
}

/** Chiave di identità per i duplicati: solo testi identici (a meno di maiuscole, accenti, spazi e punteggiatura). */
function dupKey(item: DraftItem): string {
  return foldText(item.origin === 'utente' ? item.text : (item.display ?? item.text)).replace(/[^\p{L}\p{N}%]+/gu, ' ').trim()
}

/**
 * Segna (in place, su copie fresche) duplicati e contraddizioni tra voci NON escluse con la stessa visibilità.
 * Toglie prima i flag `duplicato`/`contraddizione` già presenti (si ricalcolano sempre) e la proposta di campo di una
 * voce in contraddizione. Mai confronti tra voci cliniche e personali.
 */
export function markRelations(items: DraftItem[]): DraftItem[] {
  const out: DraftItem[] = items.map((i) => ({ ...i, flags: i.flags.filter((f): boolean => f.kind !== 'duplicato' && f.kind !== 'contraddizione') }))
  const live = out.filter((i) => !i.excluded)
  const seen = new Map<string, DraftItem>()
  for (const it of live) {
    const key = `${it.visibility}|${it.section}|${dupKey(it)}`
    const first = seen.get(key)
    if (first) addFlag(it, { kind: 'duplicato', withItemId: first.id })
    else seen.set(key, it)
  }
  const facts = new Map(live.map((i) => [i.id, factsOf(i)]))
  for (let a = 0; a < live.length; a++) {
    for (let b = a + 1; b < live.length; b++) {
      const A = live[a]
      const Bi = live[b]
      if (A.visibility !== Bi.visibility || A.visibility !== 'clinico') continue
      if (A.flags.some((f) => f.kind === 'duplicato' && f.withItemId === Bi.id) || Bi.flags.some((f) => f.kind === 'duplicato' && f.withItemId === A.id)) continue
      const fa = facts.get(A.id)!
      const fb = facts.get(Bi.id)!
      const reasons: string[] = []
      const teethCompatible = !fa.teeth.size || !fb.teeth.size || [...fa.teeth].some((t) => fb.teeth.has(t))
      if (teethCompatible) {
        for (const [term, pa] of fa.polarity) {
          const pb = fb.polarity.get(term)
          if (!pb || pa.size !== 1 || pb.size !== 1) continue
          if ([...pa][0] !== [...pb][0]) reasons.push(`"${term}" compare sia presente sia assente`)
        }
      }
      for (const [k, va] of fa.index) {
        const vb = fb.index.get(k)
        if (vb !== undefined && vb !== va) reasons.push(`indice di ${k} con valori diversi (${fmtValue(va)} e ${fmtValue(vb)})`)
      }
      if (fa.recall && fb.recall && fa.recall !== fb.recall) reasons.push(`richiamo con durate diverse (${fa.recall} e ${fb.recall})`)
      if (!reasons.length) continue
      const reason = reasons.join('; ')
      addFlag(A, { kind: 'contraddizione', withItemId: Bi.id, reason })
      addFlag(Bi, { kind: 'contraddizione', withItemId: A.id, reason })
    }
  }
  for (const it of out) if (it.proposedField && it.flags.some((f) => f.kind === 'contraddizione' || f.kind === 'duplicato')) delete it.proposedField
  return out
}

/** Avvisi leggibili per la bozza (in testa, per la UI). Mai testo personale negli avvisi delle voci cliniche. */
export function draftWarnings(items: readonly DraftItem[]): string[] {
  const w: string[] = []
  const live = items.filter((i) => !i.excluded)
  const count = (k: Flag['kind']) => live.filter((i) => i.flags.some((f) => f.kind === k)).length
  const c = count('contraddizione')
  if (c) w.push(`${c} voci in contraddizione: controlla quale è giusta.`)
  const corr = count('correzione')
  if (corr) w.push(`${corr} voci con una correzione detta a voce: nessuna correzione è stata applicata, scegli il valore giusto.`)
  const amb = count('ambiguo')
  if (amb) w.push(`${amb} voci con un dubbio di lettura o di sezione.`)
  const dc = live.filter((i) => i.section === 'da_classificare').length
  if (dc) w.push(`${dc} voci da classificare.`)
  const fc = count('fonte-cambiata')
  if (fc) w.push(`${fc} voci modificate a mano il cui appunto è cambiato.`)
  return w
}

/** Ordina le voci: sezione, poi posizione della prima fonte negli appunti; voci senza fonti valide in fondo alla sezione. */
export function sortItems(items: DraftItem[], segmentOrder: readonly string[], liveVersion: (id: string) => number | undefined): DraftItem[] {
  const pos = new Map(segmentOrder.map((id, i) => [id, i]))
  const anchor = (it: DraftItem): [number, number] => {
    const s = it.sources[0]
    if (!s || liveVersion(s.segmentId) !== s.segmentVersion || !pos.has(s.segmentId)) return [Number.MAX_SAFE_INTEGER, 0]
    return [pos.get(s.segmentId)!, s.span[0]]
  }
  return items
    .map((it, i) => ({ it, i, a: anchor(it) }))
    .sort((x, y) => SECTION_ORDER.indexOf(x.it.section) - SECTION_ORDER.indexOf(y.it.section) || x.a[0] - y.a[0] || x.a[1] - y.a[1] || x.i - y.i)
    .map((x) => x.it)
}
