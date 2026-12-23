/**
 * In poltrona v2, Fase 3 — validatore OBBLIGATORIO della bozza (architettura §5.4, contratto Fase 3 punto 3).
 *
 * Vale per qualunque motore (L1 oggi, L2/L3 domani): se fallisce, la bozza è rifiutata con errori chiari, mai salvata
 * a metà. Controlla:
 * 1. fonti valide (appunto attivo, stessa versione, span nei limiti) e, per le voci del motore, testo = span uniti;
 * 2. copertura totale: ogni lettera/cifra di ogni appunto attivo è in almeno una voce (anche esclusa a mano);
 * 3. numeri e denti: ogni flag corrisponde a un numero/dente dell'ingresso con lo stesso valore e unità; la forma
 *    normalizzata non perde e non aggiunge numeri;
 * 4. negazioni, incertezze e correzioni conservate nella voce che copre lo span, fino alla fine della frase;
 * 5. nessun termine diagnostico assente dalle fonti della voce;
 * 6. appunti personali SOLO in `personali`, e in `personali` solo appunti personali (o voci scritte a mano lì).
 */
import { displayNumbersOk, guardsIntact, scanSegment, type OrganizeSegment, type SegmentScan } from './engine'
import { diagnosisTermsIn, isSignificant, spokenSeparators, type Range } from './text'
import { isSection, type DraftItem, type ValidationResult } from './types'

const MAX_ERRORS = 50

/**
 * Valida le voci di una bozza rispetto agli appunti ATTIVI (clinici e personali) della seduta, in ordine.
 * Le voci 'utente' con fonti cambiate (flag fonte-cambiata) non contano per la copertura ma restano soggette alla
 * regola di visibilità.
 */
export function validateDraft(segments: readonly OrganizeSegment[], items: readonly DraftItem[]): ValidationResult {
  const errors: string[] = []
  const err = (m: string) => {
    if (errors.length < MAX_ERRORS) errors.push(m)
  }
  const scans = new Map<string, SegmentScan>(segments.map((s) => [s.id, scanSegment(s)]))
  const ids = new Set<string>()
  const covered = new Map<string, Range[]>()
  const liveSource = (segmentId: string, version: number) => {
    const sc = scans.get(segmentId)
    return sc && sc.seg.version === version ? sc : undefined
  }

  for (const it of items) {
    if (ids.has(it.id)) err(`Voce ${it.id}: id ripetuto.`)
    ids.add(it.id)
    if (!isSection(it.section)) {
      err(`Voce ${it.id}: sezione non valida.`)
      continue
    }
    if (typeof it.text !== 'string' || !it.text.trim()) err(`Voce ${it.id}: testo vuoto.`)
    const expectedVis = it.section === 'personali' ? 'personale' : 'clinico'
    if (it.visibility !== expectedVis) err(`Voce ${it.id}: visibilità incoerente con la sezione.`)

    // 6. visibilità: vale anche per le fonti cambiate (un appunto diventato personale non deve restare in chiaro altrove)
    for (const s of it.sources) {
      const cur = scans.get(s.segmentId)
      if (!cur) continue
      if (cur.seg.visibility !== 'clinico' && it.section !== 'personali') err(`Voce ${it.id}: un appunto personale è fuori da "Promemoria personali".`)
      if (cur.seg.visibility === 'clinico' && it.section === 'personali' && it.origin === 'regola') err(`Voce ${it.id}: un appunto clinico è nei promemoria personali.`)
    }

    const valid: { scan: SegmentScan; span: Range }[] = []
    for (const s of it.sources) {
      const sc = liveSource(s.segmentId, s.segmentVersion)
      if (!sc) {
        if (it.origin === 'regola') err(`Voce ${it.id}: fonte ${s.segmentId} v${s.segmentVersion} non attiva o cambiata.`)
        continue
      }
      const [a, b] = s.span
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b > sc.seg.text.length || a >= b) {
        err(`Voce ${it.id}: span fuori dai limiti.`)
        continue
      }
      valid.push({ scan: sc, span: [a, b] })
    }

    if (it.origin === 'regola') {
      if (!it.sources.length) err(`Voce ${it.id}: voce del motore senza fonti.`)
      if (valid.length === it.sources.length) {
        const joined = valid.map(({ scan, span }) => scan.seg.text.slice(span[0], span[1])).join(' ')
        if (joined !== it.text) err(`Voce ${it.id}: il testo non coincide con gli appunti originali.`)
      }
      // 3. numeri e denti segnati = numeri e denti dell'ingresso
      for (const f of it.flags) {
        if (!('source' in f)) continue
        const v = valid.find((x) => x.scan.seg.id === f.source.segmentId)
        if (!v || f.source.span[0] < v.span[0] || f.source.span[1] > v.span[1]) {
          err(`Voce ${it.id}: flag ${f.kind} fuori dalle fonti della voce.`)
          continue
        }
        const t = v.scan.seg.text
        const at = f.source.span[0]
        if (f.kind === 'numero') {
          const n = v.scan.nums.find((x) => x.start === at)
          if (!n || n.value !== f.value || n.unit !== f.unit || n.original !== f.original || n.normalized !== f.normalized)
            err(`Voce ${it.id}: numero "${f.original}" non corrisponde all'ingresso.`)
        } else if (f.kind === 'dente') {
          const d = v.scan.teeth.find((x) => x.start === at)
          if (!d || d.fdi !== f.fdi || d.original !== f.original) err(`Voce ${it.id}: dente "${f.original}" non corrisponde all'ingresso.`)
        } else if (t.slice(at, f.source.span[1]) !== f.token) err(`Voce ${it.id}: flag ${f.kind} non corrisponde al testo.`)
      }
      for (const { scan, span } of valid) {
        for (const n of scan.nums) {
          if (n.start >= span[0] && n.end <= span[1] && !it.flags.some((f) => f.kind === 'numero' && f.source.segmentId === scan.seg.id && f.source.span[0] === n.start))
            err(`Voce ${it.id}: numero "${n.original}" senza segnalazione.`)
        }
      }
      if (it.display !== undefined && !displayNumbersOk(it.text, it.display, it.flags)) err(`Voce ${it.id}: la forma normalizzata cambia i numeri.`)
      // 5. nessuna diagnosi aggiunta
      const allowed = diagnosisTermsIn(valid.map(({ scan, span }) => scan.seg.text.slice(span[0], span[1])).join(' '))
      for (const term of diagnosisTermsIn(`${it.text} ${it.display ?? ''}`)) {
        if (!allowed.has(term)) err(`Voce ${it.id}: termine diagnostico "${term}" assente dagli appunti.`)
      }
    }
    for (const { scan, span } of valid) {
      const list = covered.get(scan.seg.id) ?? []
      list.push(span)
      covered.set(scan.seg.id, list)
    }
  }

  // 2. copertura e 4. negazioni
  for (const sc of scans.values()) {
    const text = sc.seg.text
    const spans = covered.get(sc.seg.id) ?? []
    const seps = spokenSeparators(text)
    let missing = ''
    for (let i = 0; i < text.length; i++) {
      if (!isSignificant(text[i])) continue
      if (seps.some(([a, b]) => i >= a && i < b)) continue
      if (!spans.some(([a, b]) => i >= a && i < b)) {
        missing = text.slice(Math.max(0, i - 10), i + 10)
        break
      }
    }
    if (missing) err(`Appunto ${sc.seg.id}: testo non coperto da nessuna voce ("…${missing}…").`)
    // le negazioni devono restare nella voce che copre la frase fino alla fine (anche se spostata a mano)
    for (const clause of sc.clauses) {
      const inClause = spans.filter(([a, b]) => a < clause[1] && b > clause[0])
      if (!inClause.length) continue
      const clipped: Range[] = inClause.map(([a, b]) => [Math.max(a, clause[0]), Math.min(b, clause[1])])
      if (!guardsIntact(sc, clause, clipped)) err(`Appunto ${sc.seg.id}: una negazione, un'incertezza o una correzione è stata separata da ciò a cui si riferisce.`)
    }
    for (const t of [...sc.neg, ...sc.unc, ...sc.corr]) {
      const kind = sc.neg.includes(t) ? 'negazione' : sc.unc.includes(t) ? 'incertezza' : 'correzione'
      const holders = items.filter(
        (it) => it.origin === 'regola' && it.sources.some((s) => s.segmentId === sc.seg.id && s.segmentVersion === sc.seg.version && t.start >= s.span[0] && t.end <= s.span[1]),
      )
      for (const h of holders) {
        if (!h.flags.some((f) => f.kind === kind && f.source.segmentId === sc.seg.id && f.source.span[0] === t.start))
          err(`Voce ${h.id}: ${kind} "${t.token}" non segnalata.`)
      }
    }
  }
  return { ok: errors.length === 0, errors }
}
