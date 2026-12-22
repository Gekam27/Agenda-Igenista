// @vitest-environment node
/**
 * QA Fase 3 — bozza versionata (annulla/ripristina), modifiche manuali preservate, campi strutturati solo con
 * conferma, approvazione esplicita, invalidazione, rettifica, compatibilità di Visit.notes.
 * Contratto: FASI2-3-CONTRATTO.md, Fase 3 punti 4-7 e 9 (API store.chair, vedi adapter M1).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseNotes, plainNotes } from '../../tidyNotes'
import { Qa, approveAll, codeOf, openEnv, settle, type QaDraft, type QaEnv, type QaItem, type Ref } from './adapter'
import { EXAMPLES, fold, seedRef, type ExampleSeg } from './fixtures'

const qa = new Qa(import.meta.glob(['../*.ts', '../organize/**/*.ts', '../../../data/**/*.ts', '!../**/*.test.ts', '!../../../data/**/*.test.ts', '!../../../data/index.ts']))

afterEach(() => vi.restoreAllMocks())

async function session(segs: ExampleSeg[], notes = '') {
  const env = await openEnv(qa)
  const { ref } = await seedRef(env.store, 0, '2026-12-22', notes)
  await env.m.start(ref)
  const ids: string[] = []
  for (const [i, s] of segs.entries()) ids.push((await env.m.add(ref, { id: `s${i}`, text: s.text, visibility: s.visibility })).id)
  const chair = await env.chair()
  return { env, ref, ids, chair }
}
const find = (d: QaDraft, needle: string): QaItem => {
  const it = d.items.find((i) => fold(i.text).includes(fold(needle)) || fold(i.display ?? '').includes(fold(needle)))
  if (!it) throw new Error(`nessuna voce con "${needle}" in v${d.version}: ${d.items.map((i) => i.text).join(' | ')}`)
  return it
}
const visit = (env: QaEnv, ref: Ref) => env.store.visits.get(ref.visitId) as unknown as Promise<Record<string, unknown>>
const E1 = EXAMPLES[0].segments
const texts = (d: QaDraft) => d.items.map((i) => [i.section, i.text])
const E2 = EXAMPLES[1].segments

describe('Fase 3 · bozza versionata', () => {
  // Giro 2: annulla/ripristina CREANO una versione che riporta il contenuto precedente/successivo (contratto,
  // "Differenze" 6): la cronologia non si accorcia mai. Si controllano quindi contenuto e parentId, non il numero.
  it('ogni composizione e ogni modifica è una nuova versione con parentId; annulla/ripristina riportano il contenuto', async () => {
    const { ref, chair } = await session(E1)
    const v1 = await chair.compose(ref)
    expect(v1.version).toBe(1)
    const target = find(v1, 'scovolino')
    const v2 = await chair.moveItem(v1, target.id, 'osservazioni')
    expect(v2.version).toBe(2)
    expect(v2.parentId).toBe(v1.id)
    const v3 = await chair.editItem(v2, find(v2, 'richiamo').id, 'Richiamo tra quattro mesi (confermato)')
    expect(v3.version).toBe(3)
    expect(v3.parentId).toBe(v2.id)
    const u1 = await chair.undo(ref)
    expect(u1.version).toBeGreaterThan(v3.version)
    expect(texts(u1)).toEqual(texts(v2))
    const u2 = await chair.undo(ref)
    expect(texts(u2)).toEqual(texts(v1))
    expect(await codeOf(() => chair.undo(ref)), 'annulla oltre la prima versione').toBeTruthy()
    const r1 = await chair.redo(ref)
    expect(texts(r1)).toEqual(texts(v2))
    const r2 = await chair.redo(ref)
    expect(texts(r2)).toEqual(texts(v3))
    expect(await codeOf(() => chair.redo(ref))).toBeTruthy()
  })

  it('le versioni della bozza sopravvivono alla ricarica (anche annulla/ripristina)', async () => {
    const { env, ref, chair } = await session(E1)
    const v1 = await chair.compose(ref)
    const v2 = await chair.editItem(v1, find(v1, 'scovolino').id, 'Non utilizza lo scovolino, consigliato')
    const env2 = await env.reload()
    const chair2 = await env2.chair()
    const cur = await chair2.current(ref)
    expect(cur?.version).toBe(v2.version)
    expect(find(cur!, 'scovolino').text).toBe('Non utilizza lo scovolino, consigliato')
    const back = await chair2.undo(ref)
    expect(texts(back)).toEqual(texts(v1))
  })

  it('una modifica dopo un annulla scarta i "ripristina" (ramo nuovo), senza perdere la versione da cui parte', async () => {
    const { ref, chair } = await session(E1)
    const v1 = await chair.compose(ref)
    await chair.editItem(v1, find(v1, 'richiamo').id, 'Ramo A')
    const back = await chair.undo(ref)
    const b = await chair.editItem(back, find(back, 'richiamo').id, 'Ramo B')
    expect(b.parentId).toBe(back.id)
    expect(find(b, 'ramo b')).toBeTruthy()
    expect(await codeOf(() => chair.redo(ref))).toBeTruthy()
  })

  it('errori chiari: comporre senza seduta, voce inesistente, bozza inesistente', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    const chair = await env.chair()
    expect(await codeOf(() => chair.compose(ref))).toBeTruthy()
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Lucidatura' })
    const d = await chair.compose(ref)
    expect(await codeOf(() => chair.editItem(d, 'voce-che-non-esiste', 'x'))).toBeTruthy()
    expect(await codeOf(() => chair.editItem({ ...d, id: 'bozza-che-non-esiste' }, d.items[0].id, 'x'))).toBeTruthy()
  })
})

describe('Fase 3 · modifiche manuali preservate', () => {
  it('voce modificata, spostata e aggiunta dall\'utente restano tali a una ricomposizione con un appunto nuovo', async () => {
    const { env, ref, chair } = await session(E1)
    let d = await chair.compose(ref)
    d = await chair.editItem(d, find(d, 'richiamo').id, 'Richiamo tra quattro mesi, preferisce il mattino')
    d = await chair.moveItem(d, find(d, 'scovolino').id, 'osservazioni')
    d = await chair.addItem(d, 'domiciliari', 'Spazzolino morbido')
    for (const needle of ['preferisce il mattino', 'spazzolino morbido']) expect(find(d, needle).origin).toBe('utente')
    await env.m.add(ref, { id: 'new', text: 'Eseguita lucidatura con pasta.' })
    const r = await chair.compose(ref)
    expect(find(r, 'preferisce il mattino').origin).toBe('utente')
    expect(find(r, 'scovolino').section).toBe('osservazioni')
    expect(find(r, 'spazzolino morbido').section).toBe('domiciliari')
    expect(find(r, 'lucidatura').sources.some((s) => s.segmentId === 'new')).toBe(true)
    // la voce modificata non è stata duplicata dalla rigenerazione
    expect(r.items.filter((i) => fold(i.text).includes('richiamo tra quattro mesi'))).toHaveLength(1)
  })

  it('se cambia l\'appunto alla base di una voce manuale, la voce resta e prende il flag fonte-cambiata', async () => {
    const { env, ref, chair, ids } = await session(E1)
    let d = await chair.compose(ref)
    d = await chair.editItem(d, find(d, 'richiamo').id, 'Richiamo a quattro mesi (manuale)')
    await env.m.update(ref, ids[4], 'Richiamo tra tre mesi.')
    const r = await chair.compose(ref)
    const manual = find(r, '(manuale)')
    expect(manual.origin).toBe('utente')
    expect(manual.flags.some((f) => f.kind === 'fonte-cambiata')).toBe(true)
  })

  it('appunto alla base di una voce manuale spostato nel cestino: la voce resta con fonte-cambiata (mai sparita in silenzio)', async () => {
    const { env, ref, chair, ids } = await session(E1)
    let d = await chair.compose(ref)
    d = await chair.editItem(d, find(d, 'sensibilità').id, 'Sensibilità al freddo (verificata)')
    await env.m.remove(ref, ids[0])
    const r = await chair.compose(ref)
    const manual = find(r, '(verificata)')
    expect(manual.flags.some((f) => f.kind === 'fonte-cambiata')).toBe(true)
  })

  it('ricomposizione: si rigenerano solo le voci degli appunti cambiati (le altre mantengono id e testo)', async () => {
    const { env, ref, chair, ids } = await session(E1)
    const d1 = await chair.compose(ref)
    await env.m.update(ref, ids[3], 'Indice di placca venti per cento.')
    const d2 = await chair.compose(ref)
    const keep = find(d1, 'sensibilità')
    const same = find(d2, 'sensibilità')
    expect(same.text).toBe(keep.text)
    expect(same.section).toBe(keep.section)
    expect(find(d2, 'venti per cento')).toBeTruthy()
    expect(d2.items.some((i) => fold(i.text).includes('diciotto'))).toBe(false)
  })
})

describe('Fase 3 · personali nella bozza', () => {
  it('una voce clinica non si sposta in personali; una voce personale non esce da personali', async () => {
    const { ref, chair } = await session(E2)
    const d = await chair.compose(ref)
    const clinical = find(d, 'detartrasi')
    const personal = find(d, 'ordinare le punte')
    expect(personal.section).toBe('personali')
    const r1 = await settle(() => chair.moveItem(d, personal.id, 'osservazioni'))
    if (r1.ok) expect(find(r1.value, 'ordinare le punte').section).toBe('personali')
    const r2 = await settle(() => chair.moveItem(d, clinical.id, 'personali'))
    if (r2.ok) expect(find(r2.value, 'detartrasi').section).not.toBe('personali')
  })

  it('riclassificare un appunto a "Solo personale" lo porta in personali alla ricomposizione (e viceversa)', async () => {
    const { env, ref, chair, ids } = await session(E2)
    await chair.compose(ref)
    await env.m.setVisibility(ref, ids[0], 'personale')
    await env.m.setVisibility(ref, ids[4], 'clinico')
    const d = await chair.compose(ref)
    expect(find(d, 'detartrasi').section).toBe('personali')
    expect(find(d, 'ordinare le punte').section).not.toBe('personali')
  })
})

describe('Fase 3 · campi strutturati e approvazione', () => {
  it('comporre NON approva: Visit.notes, approvedNote e campi restano com\'erano', async () => {
    const { env, ref, chair } = await session(E1, 'Note precedenti a mano')
    await chair.compose(ref)
    const v = await visit(env, ref)
    expect(v.notes).toBe('Note precedenti a mano')
    expect(v.approvedNote).toBeUndefined()
    expect(v.plaqueIndex).toBeUndefined()
    expect(v.nextRecall).toBeUndefined()
  })

  it('approvazione senza campi confermati: nessun campo strutturato scritto, anche se proposto', async () => {
    const { env, ref, chair } = await session(E1)
    const d = await chair.compose(ref)
    expect(d.items.some((i) => i.proposedField?.field === 'plaqueIndex')).toBe(true)
    const a = await approveAll(chair, d, [])
    expect(a.appliedFields).toEqual([])
    const v = await visit(env, ref)
    expect(v.plaqueIndex).toBeUndefined()
    expect(v.nextRecall).toBeUndefined()
    expect(v.perio).toBeUndefined()
  })

  it('solo i campi confermati uno per uno vengono applicati', async () => {
    const { env, ref, chair } = await session(E1)
    const d = await chair.compose(ref)
    const a = await approveAll(chair, d, ['plaqueIndex'])
    expect(a.appliedFields).toEqual(['plaqueIndex'])
    const v = await visit(env, ref)
    expect(v.plaqueIndex).toBe(18)
    expect(v.nextRecall).toBeUndefined()
  })

  it('sondaggi e denti restano testo: nessuna scrittura nella cartella parodontale', async () => {
    const { env, ref, chair } = await session([{ text: 'Tasca di 5 mm sul 36.' }, { text: 'Sanguinamento al sondaggio sul 16.' }])
    const d = await chair.compose(ref)
    for (const i of d.items) expect(['plaqueIndex', 'bleedingIndex', 'nextRecall', 'nextTime', undefined]).toContain(i.proposedField?.field)
    await approveAll(chair, d, d.items.map((i) => i.proposedField?.field).filter((x): x is string => !!x))
    expect((await visit(env, ref)).perio).toBeUndefined()
  })

  it('approvazione: Visit.notes = solo sezioni cliniche, leggibile da parseNotes/plainNotes; le note di prima vanno in notesHistory', async () => {
    const { env, ref, chair } = await session(E2, 'Note scritte a mano prima')
    const d = await chair.compose(ref)
    const a = await approveAll(chair, d)
    const v = await visit(env, ref)
    const notes = String(v.notes)
    expect(notes).toBe(a.text ?? notes)
    expect(fold(notes)).toContain('detartrasi')
    expect(fold(notes)).toContain('scovolino rosso')
    expect(fold(notes)).not.toContain('ordinare le punte')
    expect(parseNotes(notes).length).toBeGreaterThan(0)
    expect(fold(plainNotes(notes))).toContain('detartrasi')
    expect(JSON.stringify(v.notesHistory)).toContain('Note scritte a mano prima')
    expect(a.version).toBe(1)
    // Giro 2: l'approvazione salva una versione 'approvata' (stesso contenuto) e la nota punta a quella.
    const cur = await chair.current(ref)
    expect(cur?.id).toBe(a.fromDraftId)
    expect(texts(cur!)).toEqual(texts(d))
    expect(typeof a.sourceFingerprint).toBe('string')
    expect(typeof a.hash).toBe('string')
    expect(a.sections.map((s) => s.section)).not.toContain('personali')
    expect(JSON.stringify(v.approvedNote)).not.toContain('ordinare le punte')
  })

  it('note già esistenti non toccate retroattivamente: una visita senza seduta resta com\'è', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store, 0, '2026-12-01', 'Note vecchie intoccabili')
    const other = await seedRef(env.store, 2)
    await env.m.start(other.ref)
    await env.m.add(other.ref, { text: 'Lucidatura' })
    const chair = await env.chair()
    await approveAll(chair, await chair.compose(other.ref))
    expect((await visit(env, ref)).notes).toBe('Note vecchie intoccabili')
  })
})

describe('Fase 3 · invalidazione dell\'approvazione', () => {
  async function approved(segs = E1) {
    const s = await session(segs)
    const d = await s.chair.compose(s.ref)
    const a = await approveAll(s.chair, d)
    const notes = String((await visit(s.env, s.ref)).notes)
    expect((await s.chair.approvalStatus(s.ref)).status).not.toBe('da-riapprovare')
    return { ...s, a, notes }
  }

  it('modifica di un appunto → da-riapprovare con la sezione interessata; Visit.notes NON cambia da solo', async () => {
    const { env, ref, chair, ids, notes } = await approved()
    await env.m.update(ref, ids[4], 'Richiamo tra tre mesi.')
    const st = await chair.approvalStatus(ref)
    expect(st.status).toBe('da-riapprovare')
    expect(st.sections).toContain('richiamo')
    expect((await visit(env, ref)).notes).toBe(notes)
  })

  it('riclassificazione clinico → personale → da-riapprovare (e la nota approvata non si aggiorna in silenzio)', async () => {
    const { env, ref, chair, ids, notes } = await approved()
    await env.m.setVisibility(ref, ids[2], 'personale')
    expect((await chair.approvalStatus(ref)).status).toBe('da-riapprovare')
    expect((await visit(env, ref)).notes).toBe(notes)
  })

  it('riordino degli appunti → da-riapprovare', async () => {
    const { env, ref, chair, ids } = await approved()
    await env.m.reorder(ref, [...ids].reverse())
    expect((await chair.approvalStatus(ref)).status).toBe('da-riapprovare')
  })

  it('cestino e nuovo appunto clinico → da-riapprovare', async () => {
    const a = await approved()
    await a.env.m.remove(a.ref, a.ids[0])
    expect((await a.chair.approvalStatus(a.ref)).status).toBe('da-riapprovare')
    const b = await approved()
    await b.env.m.add(b.ref, { text: 'Eseguita lucidatura.' })
    expect((await b.chair.approvalStatus(b.ref)).status).toBe('da-riapprovare')
  })

  it('comando senza effetto (stesso testo, stessa visibilità) → resta approvata', async () => {
    const { env, ref, chair, ids } = await approved()
    await env.m.update(ref, ids[0], (await env.m.get(ref.visitId))!.segments[0].text)
    await env.m.setVisibility(ref, ids[0], 'clinico')
    expect((await chair.approvalStatus(ref)).status).not.toBe('da-riapprovare')
  })

  it('invalidazione sopravvive alla ricarica (stato calcolato dall\'impronta, non da un flag in memoria)', async () => {
    const { env, ref, ids } = await approved()
    await env.m.update(ref, ids[4], 'Richiamo tra tre mesi.')
    const env2 = await env.reload()
    expect((await (await env2.chair()).approvalStatus(ref)).status).toBe('da-riapprovare')
  })

  it('rettifica: nuova ApprovedNote con amends, Visit.notes aggiornato, la versione precedente in notesHistory', async () => {
    const { env, ref, chair, ids, a, notes } = await approved()
    await env.m.update(ref, ids[4], 'Richiamo tra tre mesi.')
    const d = await chair.compose(ref)
    const r = await settle(() => chair.amend(ref, d, 'richiamo corretto'))
    const b = r.ok ? r.value : await approveAll(chair, d)
    expect(b.version).toBe(a.version + 1)
    expect(b.amends).toBe(a.version)
    const v = await visit(env, ref)
    expect(fold(String(v.notes))).toMatch(/tre mesi|3 mesi/)
    expect(JSON.stringify(v.notesHistory)).toContain(notes.slice(0, 20))
    expect((await chair.approvalStatus(ref)).status).not.toBe('da-riapprovare')
  })
})
