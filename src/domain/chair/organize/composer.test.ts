/**
 * Fase 3 — ChairComposer di punta a punta: seduta (manager Fase 1) → bozza (archivio Fase 2 in memoria) →
 * modifiche manuali, annulla/ripristina, ricomposizione, approvazione, Visit.notes, invalidazione, rettifica,
 * campi strutturati, output per Nordic Clinical, isolamento dei promemoria personali, condizioni di errore.
 */
import { describe, expect, it } from 'vitest'
import type { Visit } from '../../../data/types'
import { notesAsText, parseNotes, plainNotes } from '../../tidyNotes'
import { InMemoryChairDraftRepository } from '../drafts'
import { ChairSessionManager } from '../manager'
import { ChairError } from '../types'
import { verifyApprovedNote } from './approve'
import { ChairComposer, type VisitWriter } from './composer'
import { DraftError, type ChairDraft } from './types'

const NOW = Date.UTC(2026, 11, 22, 9, 0, 0)
const ref = { visitId: 'v1', patientId: 'p1' }
const PERSONAL = 'ZZPERSONALE'

class FakeVisits implements VisitWriter {
  readonly map = new Map<string, Visit>()
  saves = 0
  failNext = false
  async get(id: string) {
    const v = this.map.get(id)
    return v && (JSON.parse(JSON.stringify(v)) as Visit)
  }
  async save(v: Visit) {
    if (this.failNext) {
      this.failNext = false
      throw new Error('disco pieno')
    }
    this.saves++
    const copy = JSON.parse(JSON.stringify(v)) as Visit
    this.map.set(v.id, copy)
    return copy
  }
}

function setup(visitNotes = '') {
  let t = NOW
  let n = 0
  const now = () => (t += 1000)
  const newId = () => `id${++n}`
  const manager = new ChairSessionManager({ now, newId })
  const drafts = new InMemoryChairDraftRepository({ now, newId })
  const visits = new FakeVisits()
  visits.map.set('v1', { id: 'v1', patientId: 'p1', date: '2026-12-22', notes: visitNotes, createdAt: '2026-12-22T08:00:00.000Z', updatedAt: '2026-12-22T08:00:00.000Z' })
  const composer = new ChairComposer({ sessions: manager, drafts, visits, now, newId })
  return { manager, drafts, visits, composer }
}

async function dictate(m: ChairSessionManager, texts: string[], visibility: 'clinico' | 'personale' = 'clinico') {
  const ids: string[] = []
  for (const text of texts) ids.push((await m.segments.add(ref, { text, source: 'tastiera', visibility })).id)
  return ids
}

const MARIO = ['Sensibilità al freddo settore inferiore.', 'Controllare il 36 alla prossima seduta.', 'Non utilizza lo scovolino.', 'Indice di placca diciotto per cento.', 'Richiamo tra quattro mesi.']

async function expectCode(p: Promise<unknown>, code: string) {
  let err: unknown
  try {
    await p
  } catch (e) {
    err = e
  }
  expect(err, code).toBeInstanceOf(Error)
  expect((err as DraftError).code).toBe(code)
  return err as DraftError
}

/** Conferma tutte le voci da controllare. */
async function reviewAll(c: ChairComposer, d: ChairDraft): Promise<ChairDraft> {
  for (const id of await c.pendingReview(ref)) d = await c.draft.confirmItem(ref, d.id, id)
  return d
}

describe('ChairComposer: percorso completo con gli esempi di Mario', () => {
  it('compone, propone campi, approva, scrive Visit.notes compatibile, output separati', async () => {
    const { manager, composer, visits } = setup('Note scritte prima a mano.')
    await manager.start('v1', 'p1')
    await dictate(manager, MARIO)
    await dictate(manager, [`${PERSONAL} chiamare il laboratorio`], 'personale')
    const d = await composer.compose(ref)
    expect(d.version).toBe(1)
    expect(d.items.map((i) => i.section)).toEqual(['riferito', 'riferito', 'indici', 'monitorare', 'richiamo', 'personali'])
    // stessa seduta, nessun cambiamento → nessuna nuova versione
    expect((await composer.compose(ref)).id).toBe(d.id)
    const props = await composer.fieldProposals(ref)
    expect(props.map((p) => [p.field, p.value])).toEqual([
      ['plaqueIndex', 18],
      ['nextRecall', '2027-04'],
      ['nextTime', 'Controllare il 36 alla prossima seduta'],
    ])
    expect(await composer.pendingReview(ref)).toEqual([])
    const note = await composer.approve(ref, d.id, { applyFields: ['plaqueIndex', 'nextRecall'] })
    expect(verifyApprovedNote(note)).toBe(true)
    expect(note.version).toBe(1)
    expect(note.text).not.toContain(PERSONAL)
    expect(note.sections.map((s) => s.section)).toEqual(['riferito', 'indici', 'monitorare', 'richiamo'])
    const v = visits.map.get('v1')!
    expect(v.notes).toBe(note.text)
    expect(v.notes).toBe(
      [
        '**Informazioni riferite dal paziente**',
        '- Sensibilità al freddo settore inferiore',
        '- Non utilizza lo scovolino',
        '**Indici e misurazioni**',
        '- Indice di placca 18%',
        '**Elementi da monitorare**',
        '- Controllare il 36 alla prossima seduta',
        '**Richiamo**',
        '- Richiamo tra 4 mesi',
      ].join('\n'),
    )
    expect(v.plaqueIndex).toBe(18)
    expect(v.nextRecall).toBe('2027-04')
    expect(v.nextTime).toBeUndefined()
    expect(v.notesHistory).toEqual([{ text: 'Note scritte prima a mano.', at: note.approvedAt, reason: 'prima-dell-approvazione' }])
    expect(v.approvedNote?.sections.some((s) => (s.section as string) === 'personali')).toBe(false)
    // compatibilità con i lettori esistenti (PDF, giornale, AI, MCP)
    expect(parseNotes(v.notes).filter((b) => b.kind === 'heading').map((b) => (b as { text: string }).text)).toEqual([
      'Informazioni riferite dal paziente',
      'Indici e misurazioni',
      'Elementi da monitorare',
      'Richiamo',
    ])
    expect(notesAsText(v.notes)).toContain('Indici e misurazioni: Indice di placca 18%.')
    expect(plainNotes(v.notes)).toContain('• Richiamo tra 4 mesi')
    const out = (await composer.outputs(ref))!
    expect(out.notaStudio.text).not.toContain(PERSONAL)
    expect(out.riepilogoPaziente.sections.map((s) => s.section)).toEqual(['richiamo'])
    expect(out.riepilogoPaziente.text).toBe('Richiamo\n- Richiamo tra 4 mesi')
    expect(out.daMonitorare.text).toBe('Elementi da monitorare\n- Controllare il 36 alla prossima seduta')
    expect(out.promemoriaPersonali.text).toContain(PERSONAL)
    expect(out.campiStrutturati).toEqual([
      { field: 'plaqueIndex', value: 18 },
      { field: 'nextRecall', value: '2027-04' },
    ])
    expect((await composer.approvalStatus(ref)).state).toBe('approvata')
    // doppia pressione su "Approva": stessa nota, nessuna nuova versione, visita non riscritta
    const savesBefore = visits.saves
    const again = await composer.approve(ref, (await composer.current(ref))!.id)
    expect(again.version).toBe(1)
    expect(visits.saves).toBe(savesBefore)
    // applyField dopo l'approvazione: nextTime, esplicito e idempotente
    const af = await composer.applyField(ref, 'nextTime')
    expect(af.value).toBe('Controllare il 36 alla prossima seduta')
    expect(visits.map.get('v1')!.nextTime).toBe('Controllare il 36 alla prossima seduta')
    const saves = visits.saves
    await composer.applyField(ref, 'nextTime')
    expect(visits.saves).toBe(saves)
    expect(verifyApprovedNote(visits.map.get('v1')!.approvedNote!)).toBe(true)
  })
})

describe('modifiche manuali, versioni, annulla/ripristina', () => {
  it('sposta/modifica/aggiunge/esclude; ogni comando è una versione; annulla e ripristina tra versioni', async () => {
    const { manager, composer } = setup()
    await manager.start('v1', 'p1')
    await dictate(manager, MARIO)
    let d = await composer.compose(ref)
    const scov = d.items.find((i) => i.text.startsWith('Non utilizza'))!
    d = await composer.draft.moveItem(ref, d.id, scov.id, 'osservazioni')
    expect(d.version).toBe(2)
    expect(d.items.find((i) => i.id === scov.id)).toMatchObject({ section: 'osservazioni', origin: 'utente', originalText: 'Non utilizza lo scovolino' })
    const sens = d.items.find((i) => i.text.startsWith('Sensibilità'))!
    d = await composer.draft.editItem(ref, d.id, sens.id, 'Sensibilità al freddo nel settore inferiore riferita')
    d = await composer.draft.addItem(ref, d.id, { section: 'domiciliari', text: 'Consigliato scovolino rosa' })
    const rich = d.items.find((i) => i.section === 'richiamo')!
    d = await composer.draft.removeItem(ref, d.id, rich.id)
    expect(d.version).toBe(5)
    expect(d.items.find((i) => i.id === rich.id)!.excluded).toBe(true)
    // bozza non corrente: un comando su una versione vecchia è rifiutato
    await expectCode(composer.draft.confirmItem(ref, 'versione-vecchia', rich.id), 'bozza-non-corrente')
    // annulla ×2, ripristina ×1
    d = await composer.draft.undo(ref)
    expect(d.items.find((i) => i.id === rich.id)!.excluded).toBeUndefined()
    d = await composer.draft.undo(ref)
    expect(d.items.some((i) => i.text === 'Consigliato scovolino rosa')).toBe(false)
    d = await composer.draft.redo(ref)
    expect(d.items.some((i) => i.text === 'Consigliato scovolino rosa')).toBe(true)
    d = await composer.draft.redo(ref)
    expect(d.items.find((i) => i.id === rich.id)!.excluded).toBe(true)
    await expectCode(composer.draft.redo(ref), 'niente-da-ripristinare')
    // annulla fino all'inizio, poi niente
    for (let i = 0; i < 4; i++) d = await composer.draft.undo(ref)
    expect(d.items.every((i) => i.origin === 'regola')).toBe(true)
    await expectCode(composer.draft.undo(ref), 'niente-da-annullare')
    // la cronologia non si accorcia mai
    const all = await composer.versions(ref)
    expect(all.map((x) => x.version)).toEqual(all.map((_, i) => i + 1))
    expect(all.length).toBe(13)
    // una modifica dopo l'annullamento svuota il "ripristina"
    d = await composer.draft.editItem(ref, d.id, d.items[0].id, 'Testo nuovo')
    await expectCode(composer.draft.redo(ref), 'niente-da-ripristinare')
  })

  it('voci personali: mai spostate tra personali e cliniche', async () => {
    const { manager, composer } = setup()
    await manager.start('v1', 'p1')
    await dictate(manager, ['Placca abbondante.'])
    await dictate(manager, [`${PERSONAL} fattura`], 'personale')
    const d = await composer.compose(ref)
    const p = d.items.find((i) => i.section === 'personali')!
    const c = d.items.find((i) => i.section !== 'personali')!
    await expectCode(composer.draft.moveItem(ref, d.id, p.id, 'osservazioni'), 'voce-personale')
    await expectCode(composer.draft.moveItem(ref, d.id, c.id, 'personali'), 'voce-personale')
    await expectCode(composer.draft.moveItem(ref, d.id, c.id, 'altro' as never), 'sezione-non-valida')
    await expectCode(composer.draft.editItem(ref, d.id, c.id, '   '), 'testo-vuoto')
    await expectCode(composer.draft.editItem(ref, d.id, 'nessuna', 'x'), 'voce-inesistente')
  })

  it('ricomposizione: le voci manuali restano; se l\'appunto cambia prendono "fonte-cambiata"', async () => {
    const { manager, composer } = setup()
    await manager.start('v1', 'p1')
    const [a, b] = await dictate(manager, ['Placca abbondante.', 'Non utilizza lo scovolino.'])
    let d = await composer.compose(ref)
    const itemB = d.items.find((i) => i.sources[0].segmentId === b)!
    d = await composer.draft.moveItem(ref, d.id, itemB.id, 'osservazioni')
    const itemA = d.items.find((i) => i.sources[0].segmentId === a)!
    d = await composer.draft.editItem(ref, d.id, itemA.id, 'Placca abbondante interprossimale')
    // nuovo appunto: ricomposizione, le modifiche manuali restano identiche
    await dictate(manager, ['Richiamo tra sei mesi.'])
    d = await composer.compose(ref)
    expect(d.change).toBe('ricomposta')
    expect(d.items.find((i) => i.id === itemB.id)).toMatchObject({ section: 'osservazioni', origin: 'utente' })
    expect(d.items.find((i) => i.id === itemA.id)).toMatchObject({ text: 'Placca abbondante interprossimale', origin: 'utente' })
    expect(d.items.filter((i) => i.sources.some((s) => s.segmentId === a))).toHaveLength(1)
    expect(d.items.some((i) => i.section === 'richiamo')).toBe(true)
    // l'appunto alla base della voce modificata cambia: la voce resta, con fonte-cambiata, e va ricontrollata
    await manager.segments.update(ref, a, 'Placca scarsa.')
    d = await composer.compose(ref)
    const kept = d.items.find((i) => i.id === itemA.id)!
    expect(kept.text).toBe('Placca abbondante interprossimale')
    expect(kept.flags.some((f) => f.kind === 'fonte-cambiata')).toBe(true)
    expect(d.items.some((i) => i.origin === 'regola' && i.text === 'Placca scarsa')).toBe(true)
    expect(await composer.pendingReview(ref)).toContain(itemA.id)
    await expectCode(composer.approve(ref, d.id), 'revisione-incompleta')
    // l'appunto diventa personale: la voce modificata (testo dell'igienista) passa nei personali, mai in chiaro altrove
    await manager.segments.setVisibility(ref, a, 'personale')
    d = await composer.compose(ref)
    expect(d.items.find((i) => i.id === itemA.id)!.section).toBe('personali')
    expect(d.items.filter((i) => i.section !== 'personali').some((i) => i.text.includes('Placca'))).toBe(false)
  })
})

describe('approvazione: condizioni', () => {
  it('normalizzazione approvata da Mario: 18%, 4 mesi, 5 mm con originale sempre conservato; incerti non interpretati', async () => {
    const { manager, composer, visits } = setup()
    await manager.start('v1', 'p1')
    await dictate(manager, ['Indice di placca diciotto per cento.', 'Richiamo tra quattro mesi.', 'Tasca di cinque millimetri sul 46.', 'Sensibilità al freddo settore inferiore.'])
    await dictate(manager, [`${PERSONAL} diciotto per cento di sconto`], 'personale')
    const d = await composer.compose(ref)
    const note = await composer.approve(ref, d.id, { applyFields: [] })
    expect(note.text).toContain('Indice di placca 18%')
    expect(note.text).toContain('Richiamo tra 4 mesi')
    expect(note.text).toContain('5 mm')
    const byLine = new Map((note.originals ?? []).map((o) => [o.line, o.original]))
    expect(byLine.get('Indice di placca 18%')).toBe('Indice di placca diciotto per cento')
    expect(byLine.get('Richiamo tra 4 mesi')).toBe('Richiamo tra quattro mesi')
    expect([...byLine.values()].some((o) => o.includes('cinque millimetri'))).toBe(true)
    // le righe non normalizzate non hanno un "originale" ridondante
    expect([...byLine.keys()].some((l) => l.startsWith('Sensibilità'))).toBe(false)
    // ogni originale corrisponde a una riga approvata; mai personali
    for (const o of note.originals ?? []) {
      expect(note.sections.find((s) => s.section === o.section)?.lines).toContain(o.line)
      expect(o.original).not.toContain(PERSONAL)
    }
    expect(JSON.stringify(visits.map.get('v1')!.approvedNote)).not.toContain(PERSONAL)
    expect(verifyApprovedNote(note)).toBe(true)
    // l'originale fa parte dell'impronta: alterarlo invalida la nota
    const tampered = { ...note, originals: [{ ...note.originals![0], original: 'altro' }] }
    expect(verifyApprovedNote(tampered)).toBe(false)
  })

  it('valori incerti: cifre staccate non vengono normalizzate né interpretate, e restano da controllare', async () => {
    const { manager, composer } = setup()
    await manager.start('v1', 'p1')
    await dictate(manager, ['Indice di placca 1 8 per cento.'])
    const d = await composer.compose(ref)
    const item = d.items[0]
    expect(item.flags.some((f) => f.kind === 'ambiguo' || (f.kind === 'numero' && f.sospetto))).toBe(true)
    expect(item.display ?? item.text).not.toContain('18%')
    expect((await composer.fieldProposals(ref)).some((p) => p.field === 'plaqueIndex' && p.value === 18)).toBe(false)
  })

  it('serve rivedere contraddizioni/correzioni/da classificare; bozza obsoleta; niente da approvare; paziente diverso', async () => {
    const { manager, composer } = setup()
    await manager.start('v1', 'p1')
    await dictate(manager, ['Sanguinamento al sondaggio.', 'Non sanguinamento al sondaggio.', 'Tasca di 5 mm sul 36. Anzi 4.', 'blu'])
    let d = await composer.compose(ref)
    const pending = await composer.pendingReview(ref)
    expect(pending.length).toBe(4)
    const e = await expectCode(composer.approve(ref, d.id), 'revisione-incompleta')
    expect(e.details.sort()).toEqual([...pending].sort())
    d = await reviewAll(composer, d)
    // nel frattempo un appunto nuovo: bozza obsoleta, ricomporre
    await dictate(manager, ['Placca scarsa.'])
    await expectCode(composer.approve(ref, d.id), 'bozza-obsoleta')
    d = await composer.compose(ref)
    expect(await composer.pendingReview(ref)).toEqual([]) // le revisioni fatte restano
    await expectCode(composer.approve({ visitId: 'v1', patientId: 'p2' }, d.id), 'paziente-diverso')
    await expectCode(composer.compose({ visitId: 'v1', patientId: 'p2' }), 'paziente-diverso')
    await expectCode(composer.approve(ref, d.id, { applyFields: ['bleedingIndex'] }), 'campo-non-proposto')
    const note = await composer.approve(ref, d.id)
    expect(note.text).toContain('Anzi 4') // la correzione NON è applicata: resta il testo detto
  })

  it('solo promemoria personali: niente da approvare', async () => {
    const { manager, composer } = setup()
    await manager.start('v1', 'p1')
    await dictate(manager, [`${PERSONAL} solo per me`], 'personale')
    const d = await composer.compose(ref)
    await expectCode(composer.approve(ref, d.id), 'niente-da-approvare')
  })

  it('errore nel salvataggio della visita: nessuna nota, versione approvata scartata, si può riprovare', async () => {
    const { manager, composer, visits, drafts } = setup('prima')
    await manager.start('v1', 'p1')
    await dictate(manager, MARIO)
    const d = await composer.compose(ref)
    visits.failNext = true
    await expect(composer.approve(ref, d.id)).rejects.toThrow('disco pieno')
    expect(visits.map.get('v1')!.notes).toBe('prima')
    expect(visits.map.get('v1')!.approvedNote).toBeUndefined()
    const head = await drafts.head(ref)
    expect(head!.status).toBe('scartata')
    const note = await composer.approve(ref, head!.id)
    expect(note.version).toBe(1)
  })

  it('spazio insufficiente nell\'archivio bozze: errore invariato, niente scritto', async () => {
    const { manager, visits } = setup()
    await manager.start('v1', 'p1')
    await dictate(manager, MARIO)
    const full = new InMemoryChairDraftRepository()
    full.save = async () => {
      throw new ChairError('spazio-insufficiente')
    }
    const c = new ChairComposer({ sessions: manager, drafts: full, visits })
    await expectCode(c.compose(ref), 'spazio-insufficiente')
    expect(await full.head(ref)).toBeUndefined()
  })

  it('seduta o visita inesistenti', async () => {
    const { composer } = setup()
    await expectCode(composer.compose(ref), 'seduta-inesistente')
    await expectCode(composer.approvalStatus({ visitId: 'nessuna', patientId: 'p1' }), 'visita-inesistente')
    expect(await composer.current(ref)).toBeUndefined()
  })
})

describe('invalidazione e rettifica', () => {
  async function approved() {
    const env = setup()
    await env.manager.start('v1', 'p1')
    const ids = await dictate(env.manager, MARIO)
    const d = await env.composer.compose(ref)
    const note = await env.composer.approve(ref, d.id)
    return { ...env, ids, note }
  }

  it('modifica di un appunto → da-riapprovare con la sezione interessata; Visit.notes non cambia da sola', async () => {
    const { manager, composer, visits, ids, note } = await approved()
    await manager.segments.update(ref, ids[3], 'Indice di placca venti per cento.')
    const st = await composer.approvalStatus(ref)
    expect(st).toMatchObject({ state: 'da-riapprovare', sections: ['indici'], reasons: ['appunto-modificato'], version: 1 })
    expect(visits.map.get('v1')!.notes).toBe(note.text)
  })

  it('nuovo appunto, visibilità, cancellazione, ordine', async () => {
    const env = await approved()
    await dictate(env.manager, ['Consigliato filo interdentale.'])
    expect(await env.composer.approvalStatus(ref)).toMatchObject({ state: 'da-riapprovare', sections: ['domiciliari'], reasons: ['appunto-nuovo'] })

    const e2 = await approved()
    await e2.manager.segments.setVisibility(ref, e2.ids[0], 'personale')
    expect(await e2.composer.approvalStatus(ref)).toMatchObject({ state: 'da-riapprovare', sections: ['riferito'], reasons: ['visibilita'] })

    const e3 = await approved()
    await e3.manager.segments.remove(ref, e3.ids[4])
    expect(await e3.composer.approvalStatus(ref)).toMatchObject({ state: 'da-riapprovare', sections: ['richiamo'], reasons: ['appunto-rimosso'] })

    const e4 = await approved()
    // scambia i due appunti della sezione "riferito" (0 e 2)
    await e4.manager.segments.reorder(ref, [e4.ids[2], e4.ids[1], e4.ids[0], e4.ids[3], e4.ids[4]])
    expect(await e4.composer.approvalStatus(ref)).toMatchObject({ state: 'da-riapprovare', sections: ['riferito'], reasons: ['ordine'] })

    // un appunto personale nuovo NON invalida la nota clinica
    const e5 = await approved()
    await dictate(e5.manager, [`${PERSONAL} x`], 'personale')
    expect((await e5.composer.approvalStatus(ref)).state).toBe('approvata')

    // annullare la modifica riporta lo stato a "approvata"? No: la versione dell'appunto è cambiata → resta da riapprovare
    const e6 = await approved()
    await e6.manager.segments.update(ref, e6.ids[0], 'Altro testo.')
    await e6.manager.undo(ref)
    expect((await e6.composer.approvalStatus(ref)).state).toBe('da-riapprovare')
  })

  it('riapprovazione e rettifica: nuove versioni con amends; testo precedente in notesHistory', async () => {
    const { manager, composer, visits, ids, note } = await approved()
    await manager.segments.update(ref, ids[3], 'Indice di placca venti per cento.')
    let d = await composer.compose(ref)
    const n2 = await composer.approve(ref, d.id)
    expect(n2).toMatchObject({ version: 2, amends: 1, amendReason: 'Nuova approvazione dopo modifiche' })
    expect(visits.map.get('v1')!.notesHistory!.at(-1)).toMatchObject({ text: note.text, reason: 'prima-dell-approvazione' })
    expect((await composer.approvalStatus(ref)).state).toBe('approvata')
    // rettifica: modifica a mano della voce e nuova approvazione con motivo
    const idx = d.items.find((i) => i.section === 'indici')!
    d = (await composer.current(ref))!
    d = await composer.draft.editItem(ref, d.id, idx.id, 'Indice di placca 20% (rilevato con rivelatore)')
    expect((await composer.approvalStatus(ref)).draftChanged).toBe(true)
    await expectCode(composer.amend(ref, d.id, '  '), 'motivo-mancante')
    const n3 = await composer.amend(ref, d.id, 'Specificato il metodo')
    expect(n3).toMatchObject({ version: 3, amends: 2, amendReason: 'Specificato il metodo' })
    expect(visits.map.get('v1')!.notes).toContain('Indice di placca 20% (rilevato con rivelatore)')
    expect(visits.map.get('v1')!.notesHistory!.length).toBe(2)
  })

  it('amend senza approvazione: nessuna-approvazione; applyField senza approvazione', async () => {
    const { manager, composer } = setup()
    await manager.start('v1', 'p1')
    await dictate(manager, MARIO)
    const d = await composer.compose(ref)
    await expectCode(composer.amend(ref, d.id, 'motivo'), 'nessuna-approvazione')
    await expectCode(composer.applyField(ref, 'plaqueIndex'), 'nessuna-approvazione')
    expect(await composer.outputs(ref)).toBeUndefined()
    expect((await composer.approvalStatus(ref)).state).toBe('non-approvata')
  })

  it('nota approvata su un altro dispositivo (nessuna seduta qui): approvata, non verificabile', async () => {
    const { composer, visits, note } = await approved()
    const other = new ChairComposer({ sessions: new ChairSessionManager(), drafts: new InMemoryChairDraftRepository(), visits })
    expect(await other.approvalStatus(ref)).toMatchObject({ state: 'approvata', sessionAvailable: false })
    const out = (await other.outputs(ref))!
    expect(out.notaStudio.text).toContain('Indice di placca 18%')
    expect(out.promemoriaPersonali.text).toBe('')
    expect(out.hash).toBe(note.hash)
    expect(composer).toBeDefined()
  })
})

describe('isolamento dei promemoria personali (randomizzato, seme fisso)', () => {
  function rng(seed: number) {
    let a = seed >>> 0
    return () => {
      a = (a + 0x6d2b79f5) >>> 0
      let t = a
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
  const CLIN = [
    'Placca abbondante.',
    'Non sanguina al sondaggio.',
    'Tasca di 5 mm sul 36. Anzi 4.',
    'Consigliato scovolino.',
    'Richiamo tra tre mesi.',
    'Eseguita detartrasi.',
    'Controllare il 47.',
    'Indice di sanguinamento dodici per cento.',
    'forse carie sul 26',
  ]
  it('in 40 sedute casuali con riclassificazioni, modifiche e ricomposizioni nessun output per terzi contiene un personale', async () => {
    const r = rng(42)
    for (let round = 0; round < 40; round++) {
      const { manager, composer, visits } = setup()
      await manager.start('v1', 'p1')
      const ids: string[] = []
      const n = 2 + Math.floor(r() * 6)
      for (let i = 0; i < n; i++) {
        const personal = r() < 0.35
        const text = personal ? `${PERSONAL}${i} ${CLIN[Math.floor(r() * CLIN.length)]}` : CLIN[Math.floor(r() * CLIN.length)]
        ids.push((await manager.segments.add(ref, { text, source: 'tastiera', visibility: personal ? 'personale' : 'clinico' })).id)
      }
      let d = await composer.compose(ref)
      // modifiche casuali: riclassifica, modifica appunti, ricomponi, modifica voci
      for (let k = 0; k < 3; k++) {
        const id = ids[Math.floor(r() * ids.length)]
        const op = r()
        if (op < 0.4) {
          const seg = (await manager.get('v1'))!.segments.find((s) => s.id === id)!
          if (seg.visibility === 'clinico') {
            // diventa personale, poi l'igienista ci scrive una cosa personale
            await manager.segments.setVisibility(ref, id, 'personale')
            await manager.segments.update(ref, id, `${PERSONAL}r ${seg.text}`)
          } else {
            // torna clinico dopo aver tolto la parte personale (la cronologia personale non esce mai)
            await manager.segments.update(ref, id, seg.text.replace(/ZZPERSONALE\w*\s*/g, '') || 'Placca')
            await manager.segments.setVisibility(ref, id, 'clinico')
          }
        } else if (op < 0.6) {
          const it = d.items[Math.floor(r() * d.items.length)]
          d = await composer.draft.editItem(ref, d.id, it.id, `${it.text} (rivisto)`)
        }
        d = await composer.compose(ref)
      }
      d = await reviewAll(composer, d)
      let note
      try {
        note = await composer.approve(ref, d.id, {})
      } catch (e) {
        expect((e as DraftError).code).toBe('niente-da-approvare')
        continue
      }
      const v = visits.map.get('v1')!
      const out = (await composer.outputs(ref))!
      for (const text of [note.text, JSON.stringify(note), v.notes, JSON.stringify(v.approvedNote), out.notaStudio.text, out.riepilogoPaziente.text, out.daMonitorare.text, JSON.stringify(out.campiStrutturati), v.nextTime ?? '']) {
        expect(text, `round ${round}`).not.toContain(PERSONAL)
      }
      // i personali attivi stanno tutti nei promemoria personali
      const session = (await manager.get('v1'))!
      for (const s of session.segments.filter((x) => !x.deleted && x.visibility === 'personale')) {
        expect(out.promemoriaPersonali.text).toContain(s.text.replace(/[.]$/, '').slice(0, 12))
      }
    }
  })
})

describe('revisione trasversale: note modificate fuori, rete di sicurezza, numeri di versione', () => {
  async function approvedEnv() {
    const env = setup('Testo di prima.')
    await env.manager.start('v1', 'p1')
    await dictate(env.manager, MARIO)
    const d = await env.composer.compose(ref)
    const note = await env.composer.approve(ref, d.id, { applyFields: ['plaqueIndex'] })
    return { ...env, note }
  }

  it('I-1: Visit.notes modificato a mano dopo l\'approvazione → da-riapprovare (note-modificate); output mai divergenti in silenzio', async () => {
    const { composer, visits, note } = await approvedEnv()
    const v = visits.map.get('v1')!
    visits.map.set('v1', { ...v, notes: `${v.notes}\n- Aggiunta a mano X` })
    const st = await composer.approvalStatus(ref)
    expect(st).toMatchObject({ state: 'da-riapprovare', reasons: ['note-modificate'], notesDivergent: true })
    const out = (await composer.outputs(ref))!
    expect(out.notesDivergent).toBe(true)
    expect(out.visitNotes).toContain('Aggiunta a mano X')
    expect(out.notaStudio.text).not.toContain('Aggiunta a mano X') // riferimento: la nota approvata
    // la doppia pressione NON vale quando le note sono divergenti: riapprovare riscrive Visit.notes
    const again = await composer.approve(ref, (await composer.current(ref))!.id)
    expect(again.version).toBe(2)
    expect(visits.map.get('v1')!.notes).toBe(note.text)
    expect(visits.map.get('v1')!.notesHistory!.at(-1)!.text).toContain('Aggiunta a mano X')
    expect((await composer.approvalStatus(ref)).notesDivergent).toBe(false)
    // spazi in coda non contano
    visits.map.set('v1', { ...visits.map.get('v1')!, notes: `${note.text}  \n` })
    expect((await composer.approvalStatus(ref)).state).toBe('approvata')
  })

  it('numero di versione mai riusato: supera le note approvate nelle copie dei conflitti; amendsHash', async () => {
    const env = setup()
    const conflicts = {
      list: async () => [
        { id: 'c1', tbl: 'visits', recordId: 'v1', kind: 'edit' as const, status: 'resolved' as const, lostAt: 'x', lost: { approvedNote: { version: 4 } } },
        { id: 'c2', tbl: 'visits', recordId: 'altra', kind: 'edit' as const, status: 'open' as const, lostAt: 'x', lost: { approvedNote: { version: 9 } } },
      ],
    }
    const c = new ChairComposer({ sessions: env.manager, drafts: env.drafts, visits: env.visits, conflicts })
    await env.manager.start('v1', 'p1')
    await dictate(env.manager, MARIO)
    const d = await c.compose(ref)
    const n1 = await c.approve(ref, d.id)
    expect(n1.version).toBe(5)
    expect(n1.amends).toBeUndefined()
    await env.manager.segments.add(ref, { text: 'Placca scarsa.', source: 'tastiera' })
    const d2 = await c.compose(ref)
    const n2 = await c.approve(ref, d2.id)
    expect(n2).toMatchObject({ version: 6, amends: 5, amendsHash: n1.hash })
  })
})
