// @vitest-environment node
/**
 * QA Fase 3 — uscite separate per Nordic Clinical da un'ApprovedNote: notaStudio, riepilogoPaziente,
 * promemoriaPersonali, campiStrutturati, daMonitorare.
 * Contratto: FASI2-3-CONTRATTO.md, Fase 3 punto 8.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Qa, approveAll, openEnv, settle } from './adapter'
import { EXAMPLES, fold, seedRef, type ExampleSeg } from './fixtures'

const qa = new Qa(import.meta.glob(['../*.ts', '../organize/**/*.ts', '../../../data/**/*.ts', '!../**/*.test.ts', '!../../../data/**/*.test.ts', '!../../../data/index.ts']))

afterEach(() => vi.restoreAllMocks())

const SEGS: ExampleSeg[] = [...EXAMPLES[0].segments, ...EXAMPLES[1].segments, ...EXAMPLES[4].segments]
const PERSONAL = SEGS.filter((s) => s.visibility === 'personale').map((s) => s.text)
const INPUT = fold(SEGS.map((s) => s.text).join('\n'))

async function approvedVisit(applyFields: string[] = []) {
  const env = await openEnv(qa)
  const { ref } = await seedRef(env.store)
  await env.m.start(ref)
  const ids: string[] = []
  for (const [i, s] of SEGS.entries()) ids.push((await env.m.add(ref, { id: `o${i}`, text: s.text, visibility: s.visibility })).id)
  const chair = await env.chair()
  const d = await chair.compose(ref)
  await approveAll(chair, d, applyFields)
  return { env, ref, chair, ids, out: await chair.outputs(ref) }
}

/** Righe di contenuto (senza elenchi puntati, grassetto, titoli). */
function contentLines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/\*\*/g, '').replace(/^#+\s*/, '').trim())
    .filter((l) => l.length > 0)
}
const strip = (s: string) => fold(s).replace(/[.;:,!?]+$/g, '').trim()

describe('Fase 3 · uscite separate', () => {
  it('notaStudio: sezioni cliniche in ordine del contratto, nessun personale', async () => {
    const { out } = await approvedVisit()
    const nota = fold(out.notaStudio)
    for (const k of ['detartrasi', 'sanguinamento al sondaggio', 'scovolino rosso', 'filo interdentale']) expect(nota).toContain(k)
    // Giro 2: il testo approvato usa la forma normalizzata sicura (display) come la Fase 0: "4 mesi".
    expect(nota).toMatch(/richiamo tra (quattro|4) mesi/)
    for (const p of PERSONAL) expect(nota).not.toContain(fold(p).slice(0, 18))
    // ordine: prestazioni prima delle osservazioni, domiciliari prima del richiamo
    expect(nota.indexOf('detartrasi')).toBeLessThan(nota.indexOf('sanguinamento al sondaggio'))
    expect(nota.indexOf('filo interdentale')).toBeLessThan(nota.search(/richiamo tra (quattro|4) mesi/))
  })

  it('riepilogoPaziente: solo indicazioni domiciliari, richiamo e promemoria utili; testo originale, nessuna parola inventata', async () => {
    const { out, chair, ref } = await approvedVisit()
    const r = fold(out.riepilogoPaziente)
    expect(r).toContain('filo interdentale')
    expect(r).toContain('scovolino rosso')
    expect(r).toMatch(/(quattro|4) mesi/)
    for (const k of ['detartrasi', 'sanguinamento al sondaggio', 'diciotto per cento', '18%', 'asma', 'rifiuta il fluoro']) expect(r, `dato clinico non destinato al paziente: ${k}`).not.toContain(k)
    for (const p of PERSONAL) expect(r).not.toContain(fold(p).slice(0, 18))
    // Giro 2: ogni riga è il testo originale di una voce o la sua forma normalizzata sicura (display, con
    // l'originale nella bozza); i titoli sono quelli delle sezioni. Nessuna parola inventata.
    const draft = await chair.current(ref)
    const allowed = new Set((draft?.items ?? []).flatMap((i) => [strip(i.text), strip(i.display ?? '')]).filter(Boolean))
    const titles = ['indicazioni domiciliari', 'richiamo', 'elementi da monitorare']
    for (const line of contentLines(out.riepilogoPaziente)) {
      if (titles.includes(strip(line))) continue
      expect(allowed.has(strip(line)) || INPUT.includes(strip(line)), `riga non presa dagli appunti: "${line}"`).toBe(true)
    }
  })

  it('promemoriaPersonali: solo gli appunti personali, tutti', async () => {
    const { out } = await approvedVisit()
    const p = fold(out.promemoriaPersonali)
    for (const x of PERSONAL) expect(p).toContain(strip(x))
    for (const k of ['detartrasi', 'filo interdentale', 'scovolino rosso']) expect(p).not.toContain(k)
  })

  it('campiStrutturati: solo le proposte confermate', async () => {
    const none = await approvedVisit([])
    expect(none.out.campiStrutturati).not.toMatch(/plaqueIndex|18/)
    const one = await approvedVisit(['plaqueIndex'])
    expect(one.out.campiStrutturati).toMatch(/plaqueIndex/)
    expect(one.out.campiStrutturati).toMatch(/18/)
    expect(one.out.campiStrutturati).not.toMatch(/nextRecall|bleedingIndex/)
  })

  it('daMonitorare: gli elementi da controllare alla prossima seduta, nessun personale', async () => {
    const { out } = await approvedVisit()
    const m = fold(out.daMonitorare)
    expect(m).toContain('controllare il 36')
    expect(m).toContain('forse tasca sul 47')
    for (const p of PERSONAL) expect(m).not.toContain(fold(p).slice(0, 18))
    expect(m).not.toContain('detartrasi')
  })

  it('senza approvazione nessuna uscita (o uscite vuote): mai dalla bozza', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Eseguita detartrasi.' })
    const chair = await env.chair()
    await chair.compose(ref)
    const r = await settle(() => chair.outputs(ref))
    if (r.ok) for (const k of ['notaStudio', 'riepilogoPaziente', 'campiStrutturati', 'daMonitorare'] as const) expect(fold(r.value[k])).not.toContain('detartrasi')
  })

  it('dopo un\'invalidazione le uscite restano quelle dell\'ultima nota approvata (mai aggiornate in silenzio)', async () => {
    const { env, ref, chair, ids, out } = await approvedVisit()
    await env.m.update(ref, ids[0], 'Sensibilità al caldo settore superiore.')
    const after = await chair.outputs(ref)
    expect(after.notaStudio).toBe(out.notaStudio)
    expect(fold(after.notaStudio)).not.toContain('al caldo')
  })
})
