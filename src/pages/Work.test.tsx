/** Lavoro e Studi: le schermate vere su un archivio cifrato vero (in memoria), con dati sintetici. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import type { Draft } from '../data/store'
import type { Studio } from '../data/types'
import { freshStore } from '../test/helpers'

const ref = vi.hoisted(() => ({ store: undefined as unknown }))
vi.mock('../data', () => ({
  get store() { return ref.store },
  get vault() { return (ref.store as { vault: unknown }).vault },
}))
vi.mock('../ui/images', () => ({
  prepareImage: async () => ({ image: new Blob(['ridotta'], { type: 'image/jpeg' }), thumb: new Blob(['mini'], { type: 'image/jpeg' }) }),
}))

const { Work, EcmPage, DeadlinesPage, DocsPage } = await import('./Work')
const { StudioForm, StudioList, TreatmentList } = await import('./Studios')
const { ToastProvider } = await import('../ui/Feedback')

let store: AgendaStore
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-14T10:00:00') })
  store = (await freshStore()).store
  ref.store = store
  vi.stubGlobal('confirm', () => true)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function open(path: string) {
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/studi', path]}>
        <Routes>
          <Route path="/studi" element={<StudioList />} />
          <Route path="/studi/nuovo" element={<StudioForm />} />
          <Route path="/studi/:id" element={<StudioForm />} />
          <Route path="/trattamenti" element={<TreatmentList />} />
          <Route path="/lavoro" element={<Work />} />
          <Route path="/lavoro/ecm" element={<EcmPage />} />
          <Route path="/lavoro/scadenze" element={<DeadlinesPage />} />
          <Route path="/lavoro/documenti" element={<DocsPage />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  )
}
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } })
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const pickFile = (el: HTMLElement, f: File) => fireEvent.change(el, { target: { files: [f] } })
const S: Draft<Studio> = { name: 'Studio 1', color: '#257DE0', weekdays: [1] }

/** Una seduta fatta. */
async function session(studioId: string, date: string, treatmentTypeId = 't') {
  await store.appointments.save({ studioId, date, time: '09:00', durationMin: 40, patientId: 'p', treatmentTypeId, status: 'fatto' })
}

describe('studio e compenso', () => {
  it('"1.200" al mese sono milleduecento euro', async () => {
    const s = await store.studios.save(S)
    open(`/studi/${s.id}`)
    type(await screen.findByLabelText('Compenso'), 'mensile')
    type(await screen.findByLabelText(/Importo/), '1.200')
    press('Salva')
    await waitFor(async () => expect((await store.studios.get(s.id))?.pay?.amount).toBe(1200))
  })

  it('un importo illeggibile o mancante si segnala, non diventa zero', async () => {
    const s = await store.studios.save(S)
    open(`/studi/${s.id}`)
    type(await screen.findByLabelText('Compenso'), 'giornata')
    type(await screen.findByLabelText(/Importo/), 'centocinquanta')
    press('Salva')
    expect(await screen.findByText(/importo/i, { selector: '.error-text' })).toBeTruthy()
    expect((await store.studios.get(s.id))?.pay).toBeUndefined()
  })

  it('cambiando modello, le cifre di prima non cambiano significato', async () => {
    const t = await store.treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: 'neutral' })
    const s = await store.studios.save({ ...S, pay: { model: 'seduta', amount: 35, byTreatment: { [t.id]: 45 } } })
    open(`/studi/${s.id}`)
    type(await screen.findByLabelText('Compenso'), 'percentuale')
    expect((screen.getByLabelText(/Percentuale/) as HTMLInputElement).value).toBe('')
    expect((await screen.findByLabelText<HTMLInputElement>(/Igiene: prezzo al paziente/)).value).toBe('')
    // Tornando indietro ritrovo quello che c'era.
    type(screen.getByLabelText('Compenso'), 'seduta')
    expect((screen.getByLabelText(/Importo/) as HTMLInputElement).value).toBe('35')
  })

  it('un aumento vale da questo mese: i mesi già pagati restano saldati', async () => {
    const s = await store.studios.save({ ...S, pay: { model: 'seduta', amount: 30, trackFrom: '2026-11' } })
    await session(s.id, '2026-11-10')
    await store.payments.save({ studioId: s.id, date: '2026-12-01', month: '2026-11', amount: 30 })
    open(`/studi/${s.id}`)
    type(await screen.findByLabelText(/Importo/), '40')
    expect(((await screen.findByLabelText(/nuovo compenso vale/i)) as HTMLSelectElement).value).toBe('mese')
    press('Salva')
    await waitFor(async () => expect((await store.studios.get(s.id))?.pay?.amount).toBe(40))
    cleanup()
    open('/lavoro')
    expect(await screen.findByText('Nulla in sospeso negli ultimi 12 mesi.')).toBeTruthy()
  })

  it('il listino a percentuale mostra anche i tipi di seduta archiviati, che servono per le sedute passate', async () => {
    const t = await store.treatmentTypes.save({ name: 'Vecchia seduta', durationMin: 40, color: 'neutral', archived: true })
    const s = await store.studios.save({ ...S, pay: { model: 'percentuale', amount: 40 } })
    await session(s.id, '2026-12-01', t.id)
    open(`/studi/${s.id}`)
    type(await screen.findByLabelText(/Vecchia seduta.*prezzo al paziente/), '80')
    press('Salva')
    await waitFor(async () => expect((await store.studios.get(s.id))?.pay?.byTreatment).toEqual({ [t.id]: 80 }))
  })

  it('una modifica arrivata da un altro telefono mentre il modulo è aperto non va persa', async () => {
    const s = await store.studios.save({ ...S, address: 'Via Roma', pay: { model: 'seduta', amount: 30 } })
    open(`/studi/${s.id}`)
    const address = await screen.findByLabelText('Indirizzo')
    await act(async () => void (await store.studios.save({ ...s, pay: { model: 'seduta', amount: 50 } })))
    type(address, 'Via Milano')
    press('Salva')
    await waitFor(async () => expect((await store.studios.get(s.id))?.address).toBe('Via Milano'))
    expect((await store.studios.get(s.id))?.pay?.amount).toBe(50)
  })

  it('un compenso vecchio lasciato a metà non impedisce di archiviare lo studio', async () => {
    const s = await store.studios.save({ ...S, pay: { model: 'seduta', amount: 0, trackFrom: '11/2026' } })
    open(`/studi/${s.id}`)
    fireEvent.click(await screen.findByLabelText(/Non lavoro più qui/))
    press('Salva')
    await waitFor(async () => expect((await store.studios.get(s.id))?.archived).toBe(true))
  })

  it('un aumento già fissato da gennaio non parte prima per una modifica di dicembre', async () => {
    const s = await store.studios.save({ ...S, pay: { model: 'seduta', amount: 40, trackFrom: '2026-11', previous: [{ model: 'seduta', amount: 30, until: '2026-12' }] } })
    open(`/studi/${s.id}`)
    fireEvent.click(await screen.findByLabelText('Mi paga anche i pazienti non presentati'))
    expect(((await screen.findByLabelText(/nuovo compenso vale/i)) as HTMLSelectElement).value).toBe('prossimo')
    press('Salva')
    await waitFor(async () => expect((await store.studios.get(s.id))?.pay?.payNoShow).toBe(true))
    expect((await store.studios.get(s.id))?.pay?.previous).toMatchObject([{ amount: 30, until: '2026-12' }])
  })

  it('i mesi passati congelati con una cifra sbagliata si possono correggere', async () => {
    const s = await store.studios.save({ ...S, pay: { model: 'seduta', amount: 30, previous: [{ model: 'seduta', amount: 300, until: '2026-11' }] } })
    open(`/studi/${s.id}`)
    type(await screen.findByLabelText('Compenso dei mesi passati'), 'sempre')
    press('Salva')
    await waitFor(async () => expect((await store.studios.get(s.id))?.pay).toMatchObject({ amount: 30 }))
    await waitFor(async () => expect((await store.studios.get(s.id))?.pay?.previous).toBeUndefined())
  })

  it('togliere il compenso chiede conferma, perché azzera anche i mesi passati', async () => {
    const ask = vi.fn(() => false)
    vi.stubGlobal('confirm', ask)
    const s = await store.studios.save({ ...S, pay: { model: 'seduta', amount: 30 } })
    open(`/studi/${s.id}`)
    type(await screen.findByLabelText('Compenso'), '')
    press('Salva')
    await waitFor(() => expect(ask).toHaveBeenCalled())
    expect((await store.studios.get(s.id))?.pay?.amount).toBe(30)
  })

  it('svuotare il mese da cui tenere il conto rimette quello di prima', async () => {
    const s = await store.studios.save({ ...S, pay: { model: 'seduta', amount: 30, trackFrom: '2026-09' } })
    open(`/studi/${s.id}`)
    type(await screen.findByLabelText(/Tieni il conto/), '')
    type(screen.getByLabelText(/Di solito paga/), '60')
    press('Salva')
    await waitFor(async () => expect((await store.studios.get(s.id))?.pay).toMatchObject({ trackFrom: '2026-09', paymentDays: 60 }))
  })

  it('una scelta sul compenso annullata non cancella lo storico arrivato da un altro telefono', async () => {
    const s = await store.studios.save({ ...S, pay: { model: 'seduta', amount: 30 } })
    open(`/studi/${s.id}`)
    const amount = await screen.findByLabelText(/Importo/)
    type(amount, '31')
    type(await screen.findByLabelText(/nuovo compenso vale/i), 'sempre')
    type(amount, '30')
    const previous = [{ model: 'seduta' as const, amount: 30, until: '2026-11' }]
    await act(async () => void (await store.studios.save({ ...s, pay: { model: 'seduta', amount: 50, previous } })))
    type(screen.getByLabelText('Indirizzo'), 'Via Milano')
    press('Salva')
    await waitFor(async () => expect((await store.studios.get(s.id))?.address).toBe('Via Milano'))
    expect((await store.studios.get(s.id))?.pay).toMatchObject({ amount: 50, previous })
  })

  it("cambiando l'orario si chiede da quando vale anche con un compenso vecchio non toccato", async () => {
    const s = await store.studios.save({ ...S, startTime: '09:00', endTime: '13:00', pay: { model: 'ora', amount: 10, trackFrom: '11/2026' } })
    open(`/studi/${s.id}`)
    type(await screen.findByLabelText(/^Alle/), '17:00')
    expect(await screen.findByLabelText(/nuovo compenso vale/i)).toBeTruthy()
  })

  it('uno studio che non esiste non ne crea uno nuovo', async () => {
    open('/studi/non-esiste')
    expect(await screen.findByText(/non c'è più/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Salva' })).toBeNull()
  })

  it('il nome proposto non è già usato, e un orario al contrario si segnala', async () => {
    await store.studios.save({ ...S, name: 'Centro' })
    await store.studios.save({ ...S, name: 'Studio 3' })
    open('/studi/nuovo')
    expect(((await screen.findByLabelText('Nome')) as HTMLInputElement).value).toBe('Studio 4')
    type(screen.getByLabelText(/^Dalle/), '14:00')
    type(screen.getByLabelText(/^Alle/), '09:00')
    press('Salva')
    expect(await screen.findByText(/orario/i, { selector: '.error-text' })).toBeTruthy()
    expect(await store.studios.list()).toHaveLength(2)
  })

  it('la durata di un tipo di seduta non può essere negativa', async () => {
    const t = await store.treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: 'neutral' })
    open('/trattamenti')
    fireEvent.click(await screen.findByRole('button', { name: /Igiene/ }))
    type(screen.getByLabelText('Durata (min)'), '-10')
    fireEvent.submit(screen.getByRole('dialog').querySelector('form')!)
    expect(await screen.findByText(/durata/i, { selector: '.error-text' })).toBeTruthy()
    expect((await store.treatmentTypes.get(t.id))?.durationMin).toBe(40)
  })
})

describe('pagamenti', () => {
  it("l'ultimo pagamento di uno studio archiviato si può segnare", async () => {
    await store.studios.save(S)
    const old = await store.studios.save({ ...S, name: 'Studio 2', archived: true })
    open('/lavoro')
    fireEvent.click(await screen.findByRole('button', { name: 'Segna un pagamento ricevuto' }))
    type(screen.getByLabelText('Studio'), old.id)
    type(screen.getByLabelText('Importo lordo (€)'), '1.350')
    type(screen.getByLabelText('Per il lavoro di'), '2026-11')
    press('Salva')
    await waitFor(async () => expect(await store.payments.list()).toMatchObject([{ studioId: old.id, amount: 1350, month: '2026-11' }]))
  })

  it('si ritrovano e si correggono anche i pagamenti più vecchi degli ultimi otto', async () => {
    const s = await store.studios.save(S)
    for (let i = 1; i <= 10; i++) await store.payments.save({ studioId: s.id, date: `2026-01-${String(i).padStart(2, '0')}`, month: '2026-01', amount: 100 + i })
    open('/lavoro')
    const box = await screen.findByRole('region', { name: 'Pagamenti ricevuti' })
    expect(within(box).queryByText(/101,00/)).toBeNull()
    fireEvent.click(within(box).getByRole('button', { name: 'Mostra tutti (10)' }))
    fireEvent.click(within(box).getByText(/101,00/))
    expect((screen.getByLabelText('Importo lordo (€)') as HTMLInputElement).value).toBe('101')
  })

  it('un mese sbagliato nell’indirizzo mostra il mese in corso', async () => {
    await store.studios.save(S)
    open('/lavoro?mese=2026-99')
    expect(await screen.findByText(/Compensi · Dicembre 2026/)).toBeTruthy()
  })
})

describe('ECM, scadenze e documenti', () => {
  const pdf = (name = 'attestato.pdf') => new File(['%PDF-1.4'], name, { type: 'application/pdf' })

  it("cancellato l'attestato dai documenti, al corso se ne può allegare un altro", async () => {
    const doc = await store.docs.save({ title: 'Attestato', category: 'ecm', date: '2026-10-01', file: pdf(), fileName: 'a.pdf' })
    const c = await store.ecm.save({ title: 'Corso', date: '2026-10-01', credits: 10, kind: 'FAD', docId: doc.id })
    await store.docs.remove(doc.id)
    open('/lavoro/ecm')
    fireEvent.click(await screen.findByRole('button', { name: /Corso.*FAD/ }))
    expect(screen.queryByRole('button', { name: /Apri l.attestato/ })).toBeNull()
    pickFile(screen.getByLabelText(/Attestato/), pdf('nuovo.pdf'))
    press('Salva')
    await waitFor(async () => expect(await store.docs.list()).toHaveLength(1))
    await waitFor(async () => expect((await store.ecm.list())[0]).toMatchObject({ id: c.id, docId: (await store.docs.list())[0].id }))
  })

  it("sostituire l'attestato non cancella note e scadenza del documento", async () => {
    const doc = await store.docs.save({ title: 'Mio attestato', category: 'titoli', date: '2026-10-01', expires: '2029-01-01', notes: 'originale nel cassetto', file: pdf(), fileName: 'a.pdf' })
    await store.ecm.save({ title: 'Corso', date: '2026-10-01', credits: 10, kind: 'FAD', docId: doc.id })
    open('/lavoro/ecm')
    fireEvent.click(await screen.findByRole('button', { name: /Corso.*attestato/ }))
    pickFile(await screen.findByLabelText(/Sostituisci/), pdf('nuovo.pdf'))
    press('Salva')
    await waitFor(async () => expect((await store.docs.get(doc.id))?.fileName).toBe('nuovo.pdf'))
    expect(await store.docs.get(doc.id)).toMatchObject({ title: 'Mio attestato', category: 'titoli', notes: 'originale nel cassetto', expires: '2029-01-01' })
  })

  it("la foto dell'attestato perde i dati EXIF come gli altri documenti", async () => {
    open('/lavoro/ecm')
    fireEvent.click(await screen.findByRole('button', { name: 'Corso' }))
    type(screen.getByLabelText('Titolo'), 'Corso')
    type(screen.getByLabelText('Crediti'), '5')
    pickFile(screen.getByLabelText(/Attestato/), new File(['originale con GPS'], 'foto.png', { type: 'image/png' }))
    press('Salva')
    await waitFor(async () => expect(await store.ecm.list()).toHaveLength(1))
    expect((await store.docs.list())[0]).toMatchObject({ mime: 'image/jpeg', fileName: 'foto.jpg', size: 'ridotta'.length })
  })

  it('un file più grande di quanto accetta il cloud (10 MB) si rifiuta subito, anche come attestato', async () => {
    const big = new File([new Uint8Array(10 * 1024 * 1024)], 'grande.pdf', { type: 'application/pdf' })
    open('/lavoro/ecm')
    fireEvent.click(await screen.findByRole('button', { name: 'Corso' }))
    type(screen.getByLabelText('Titolo'), 'Corso')
    type(screen.getByLabelText('Crediti'), '5')
    pickFile(screen.getByLabelText(/Attestato/), big)
    press('Salva')
    expect(await screen.findByText(/troppo grande \(massimo 10 MB\)/)).toBeTruthy()
    expect(await store.docs.list()).toHaveLength(0)
  })

  it("cambiare solo l'obiettivo non blocca il triennio per sempre", async () => {
    open('/lavoro/ecm')
    fireEvent.click(await screen.findByRole('button', { name: 'Modifica' }))
    type(screen.getByLabelText('Crediti da fare'), '100')
    press('Salva')
    await waitFor(async () => expect((await store.settings.get()).ecmTarget).toBe(100))
    expect((await store.settings.get()).ecmTrienniumStart).toBeUndefined()
  })

  it('un importo illeggibile in una scadenza si segnala invece di sparire', async () => {
    open('/lavoro/scadenze')
    fireEvent.click(await screen.findByRole('button', { name: 'Nuova' }))
    type(screen.getByLabelText('Cosa'), 'Quota')
    type(screen.getByLabelText('Importo (€)'), 'cento')
    press('Salva')
    expect(await screen.findByText(/importo/i, { selector: '.error-text' })).toBeTruthy()
    expect(await store.deadlines.list()).toHaveLength(0)
  })

  it('doppio tocco su Fatto: passa un anno solo', async () => {
    await store.deadlines.save({ title: 'Albo', category: 'albo', due: '2026-12-20', repeat: 'annuale' })
    open('/lavoro/scadenze')
    fireEvent.click(await screen.findByRole('button', { name: /Segna fatta/ }))
    await screen.findByText(/20 dicembre 2027 ·/)
    fireEvent.click(screen.getByRole('button', { name: /Segna fatta/ }))
    await act(async () => void (await new Promise((r) => setTimeout(r, 100))))
    expect((await store.deadlines.list())[0].due).toBe('2027-12-20')
  })

  it('una scadenza chiusa che diventa annuale torna in programma', async () => {
    await store.deadlines.save({ title: 'Visita', category: 'salute', due: '2027-02-01', repeat: 'nessuna', done: true })
    open('/lavoro/scadenze')
    fireEvent.click(await screen.findByRole('button', { name: /Visita/ }))
    fireEvent.click(screen.getByLabelText('Si ripete ogni anno'))
    press('Salva')
    await waitFor(async () => expect((await store.deadlines.list())[0]).toMatchObject({ repeat: 'annuale' }))
    expect((await store.deadlines.list())[0].done).toBeFalsy()
  })

  describe('documento cambiato altrove con il modulo aperto', () => {
    /** Lo stesso archivio visto da fuori (un'altra scheda, o la sincronizzazione). */
    async function twin() {
      const other = createDexieStore({ dbName: store.db.name, fastKdfForTests: true })
      await other.vault.unlock('frase segreta di prova')
      return other
    }
    const POLIZZA = { title: 'Polizza', category: 'assicurazione' as const, date: '2026-10-01' }
    async function openDoc() {
      const doc = await store.docs.save({ ...POLIZZA, file: pdf(), fileName: 'a.pdf' })
      open('/lavoro/documenti')
      fireEvent.click(await screen.findByRole('button', { name: /Polizza/ }))
      await screen.findByLabelText('Nome')
      return { doc, other: await twin() }
    }
    const saved = () => screen.findByText('Documento salvato')

    it('lo stesso campo: vale quello salvato qui, l’altro resta da rivedere e si può riprendere', async () => {
      const { doc, other } = await openDoc()
      await other.docs.save({ ...POLIZZA, id: doc.id, title: 'Polizza altrove' })
      type(screen.getByLabelText('Nome'), 'Polizza qui')
      press('Salva')
      await saved()
      expect((await store.docs.get(doc.id))?.title).toBe('Polizza qui')
      const [c] = await store.conflicts.list()
      expect(c).toMatchObject({ tbl: 'docs', recordId: doc.id, kind: 'edit', hasFile: false, lost: { title: 'Polizza altrove' } })
      await store.conflicts.resolve(c.id, 'apply-lost')
      expect((await store.docs.get(doc.id))?.title).toBe('Polizza altrove')
    })

    it('campi diversi: si uniscono, senza niente da rivedere', async () => {
      const { doc, other } = await openDoc()
      await other.docs.save({ ...POLIZZA, id: doc.id, expires: '2027-10-01' })
      type(screen.getByLabelText('Nome'), 'Polizza qui')
      press('Salva')
      await saved()
      expect(await store.docs.get(doc.id)).toMatchObject({ title: 'Polizza qui', expires: '2027-10-01' })
      expect(await store.conflicts.count()).toBe(0)
    })

    it('il file sostituito qui e altrove: quello di altrove resta da rivedere', async () => {
      const { doc, other } = await openDoc()
      await other.docs.save({ ...POLIZZA, id: doc.id, file: new File(['altrove'], 'b.pdf', { type: 'application/pdf' }), fileName: 'b.pdf' })
      pickFile(screen.getByLabelText('Sostituisci il file'), pdf('c.pdf'))
      press('Salva')
      await saved()
      expect((await store.docs.get(doc.id))?.fileName).toBe('c.pdf')
      expect(await store.conflicts.list()).toMatchObject([{ tbl: 'docs', hasFile: true, lost: { fileName: 'b.pdf' } }])
    })

    it('file sostituito solo qui, titolo cambiato altrove: niente da rivedere', async () => {
      const { doc, other } = await openDoc()
      await other.docs.save({ ...POLIZZA, id: doc.id, title: 'Polizza altrove' })
      pickFile(screen.getByLabelText('Sostituisci il file'), pdf('c.pdf'))
      press('Salva')
      await saved()
      expect(await store.docs.get(doc.id)).toMatchObject({ title: 'Polizza altrove', fileName: 'c.pdf' })
      expect(await store.conflicts.count()).toBe(0)
    })
  })

  it('attestato sostituito altrove mentre il corso è aperto: resta da rivedere', async () => {
    const doc = await store.docs.save({ title: 'Attestato', category: 'ecm', date: '2026-10-01', file: pdf(), fileName: 'a.pdf' })
    await store.ecm.save({ title: 'Corso', date: '2026-10-01', credits: 10, kind: 'FAD', docId: doc.id })
    open('/lavoro/ecm')
    fireEvent.click(await screen.findByRole('button', { name: /Corso.*attestato/ }))
    const other = createDexieStore({ dbName: store.db.name, fastKdfForTests: true })
    await other.vault.unlock('frase segreta di prova')
    await other.docs.save({ id: doc.id, title: 'Attestato', category: 'ecm', date: '2026-10-01', file: new File(['altrove'], 'b.pdf', { type: 'application/pdf' }), fileName: 'b.pdf' })
    pickFile(await screen.findByLabelText(/Sostituisci/), pdf('c.pdf'))
    press('Salva')
    await screen.findByText('Corso salvato')
    expect((await store.docs.get(doc.id))?.fileName).toBe('c.pdf')
    expect(await store.conflicts.list()).toMatchObject([{ tbl: 'docs', hasFile: true, lost: { fileName: 'b.pdf' } }])
  })
})
