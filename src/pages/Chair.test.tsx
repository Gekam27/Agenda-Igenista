/**
 * "In poltrona" (Nordic Clinical) sui motori veri: Dexie cifrato su fake-indexeddb, ChairSessionManager, ChairComposer.
 * Riconoscitore vocale finto, dati inventati: niente qui vale come prova su un telefono.
 * Conserva le garanzie della revisione finale #3/#7 (C9): le ultime parole dette finiscono salvate.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgendaStore } from '../data/dexieStore'
import { openChairPersistence } from '../domain/chair/persistence'
import { activeSegments } from '../domain/chair/session'
import { UA, fakeCtor } from '../ui/dictation/testing/fakeWebSpeech'
import type { SRCtor } from '../ui/dictation/webSpeech'

const holder = vi.hoisted(() => ({ store: undefined as unknown as AgendaStore }))
vi.mock('../data', async () => {
  const real = await vi.importActual<typeof import('../data/types')>('../data/types')
  const pass = (pick: () => object) => new Proxy({}, { get: (_t, k) => Reflect.get(pick(), k) })
  return { ...real, store: pass(() => holder.store), vault: pass(() => holder.store.vault) }
})
const { createDexieStore } = await import('../data/dexieStore')
const { ToastProvider } = await import('../ui/Feedback')
const { Chair } = await import('./Chair')

type W = { SpeechRecognition?: SRCtor }
const PERSONAL = 'MARCATORE-PERSONALE'
let studioId = ''
let mine = new Set<string>()
let nav: NavigateFunction
let patientId = ''

function Home() {
  nav = useNavigate()
  return <p>casa</p>
}
function Page() {
  nav = useNavigate()
  return <Chair />
}

// Un archivio solo, come nell'app: ogni prova ha il suo paziente.
beforeAll(async () => {
  holder.store = createDexieStore({ dbName: `poltrona-ui-${Date.now()}`, fastKdfForTests: true })
  await holder.store.vault.setUp('frase segreta di prova')
  studioId = (await holder.store.studios.save({ name: 'Studio Prova', color: 's1' } as never)).id
})
async function newPatient(firstName: string, lastName: string) {
  const p = await holder.store.patients.save({ firstName, lastName, studioIds: [studioId] })
  mine.add(p.id)
  return p.id
}
beforeEach(async () => {
  mine = new Set()
  patientId = await newPatient('Lia', 'Prova')
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  cleanup()
  await new Promise((r) => setTimeout(r, 20))
  delete (window as unknown as W).SpeechRecognition
  localStorage.clear()
  setVisibility('visible')
})

function setVisibility(value: string) {
  Object.defineProperty(document, 'visibilityState', { value, configurable: true })
}

function open(path = `/pazienti/${patientId}/poltrona`) {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/', path]} initialIndex={1}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/pazienti/:id/poltrona" element={<Page />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  )
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const click = async (name: string | RegExp) => {
  const b = await screen.findByRole('button', { name })
  await waitFor(() => expect(b).toBeEnabled())
  await act(async () => b.click())
}
const field = () => screen.getByRole('textbox', { name: 'Appunto' }) as HTMLTextAreaElement
const type = (text: string) => fireEvent.change(field(), { target: { value: text } })
async function write(text: string) {
  await click('Scrivi')
  type(text)
  await click('Salva appunto')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await screen.findByText(text)
}

/** Ciò che è davvero su disco: archivio riletto da capo, non la memoria della pagina. */
async function onDisk() {
  const cp = await openChairPersistence(holder.store)
  const all = await cp.manager.list()
  cp.dispose()
  return all.filter((s) => mine.has(s.patientId))
}
const textsOnDisk = async () => (await onDisk()).flatMap((s) => activeSegments(s).map((x) => x.text))
const saved = (texts: string[]) => waitFor(async () => expect(await textsOnDisk()).toEqual(texts))

async function dictating() {
  const f = fakeCtor({ available: ['available'] })
  Object.defineProperty(window.navigator, 'userAgent', { value: UA.desktopChrome, configurable: true })
  ;(window as unknown as W).SpeechRecognition = f.ctor
  localStorage.setItem('dettatura-locale-avviso-letto', '1')
  const view = open()
  await click('Detta')
  await waitFor(() => expect(f.instances).toHaveLength(1))
  await screen.findByText(/In ascolto/)
  return { rec: f.instances[0], view }
}

describe('In poltrona: le ultime parole dettate restano salvate', () => {
  it('"Ferma": il definitivo che arriva dopo lo stop diventa un appunto', async () => {
    const { rec } = await dictating()
    act(() => rec.final('placca 30% non sanguina'))
    act(() => rec.interim('tasca 5 mm sul'))
    act(() => button('Ferma').click())
    await act(async () => {
      rec.final('tasca 5 mm sul 26')
      rec.end()
    })
    await saved(['Placca 30% non sanguina', 'Tasca 5 mm sul 26'])
  })

  it('uscita mentre si parla: la frase è salvata e segnata come interrotta', async () => {
    const { rec } = await dictating()
    act(() => rec.interim('mobilità grado 1 sul 41'))
    await act(async () => button('Esci dalla seduta').click())
    await act(async () => rec.end())
    await saved(['Mobilità grado 1 sul 41'])
    expect((await onDisk())[0].segments[0].incomplete).toBe(true)
    expect(await screen.findByText(/Frase interrotta/)).toBeInTheDocument()
  })

  it.each([
    ['pagehide', () => window.dispatchEvent(new Event('pagehide'))],
    ['app in background', () => {
      setVisibility('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    }],
  ])('%s: l’intermedio è salvato senza aspettare altro', async (_name, leave) => {
    const { rec } = await dictating()
    act(() => rec.final('sondaggio fatto'))
    act(() => rec.interim('nessun sanguinamento sul 16'))
    await act(async () => void leave())
    await saved(['Sondaggio fatto', 'Nessun sanguinamento sul 16'])
  })

  it('smontaggio (gesto indietro) mentre si detta: consegnato e salvato', async () => {
    const { rec, view } = await dictating()
    act(() => rec.final('placca 20%'))
    act(() => rec.interim('BOP 12%'))
    view.unmount()
    await saved(['Placca 20%', 'BOP 12%'])
  })

  it('"Scarta" elimina solo la frase in corso', async () => {
    const { rec } = await dictating()
    act(() => rec.final('gengiva arrossata'))
    act(() => rec.interim('frase sbagliata'))
    await act(async () => button('Scarta').click())
    await act(async () => rec.end())
    await saved(['Gengiva arrossata'])
    expect(screen.queryByText(/sbagliata/)).toBeNull()
  })
})

describe('In poltrona: appunti scritti e bozze', () => {
  it('aprire e uscire senza scrivere nulla non crea visite né sedute', async () => {
    open()
    await click('Esci dalla seduta')
    await screen.findByText('casa')
    expect(await holder.store.visits.byPatient(patientId)).toEqual([])
    expect(await onDisk()).toEqual([])
  })

  it('testo non ancora salvato: app in background o pagina chiusa lo salvano, una volta sola', async () => {
    const view = open()
    await click('Scrivi')
    type('Scritta un attimo prima')
    setVisibility('hidden')
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    await saved(['Scritta un attimo prima'])
    type('Scritta un attimo prima di uscire')
    view.unmount()
    await saved(['Scritta un attimo prima di uscire'])
  })

  it('chiudere senza salvare annulla anche il salvataggio di sicurezza e ripropone il testo', async () => {
    open()
    await click('Scrivi')
    type('Bozza lasciata a metà')
    setVisibility('hidden')
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    await saved(['Bozza lasciata a metà'])
    await click('Chiudi')
    await saved([])
    await click('Scrivi')
    expect(field().value).toBe('Bozza lasciata a metà')
  })

  it('correzione: il testo cambia, l’originale resta', async () => {
    open()
    await write('Non sanguina sul 26')
    await act(async () => screen.getByText('Non sanguina sul 26').click())
    type('Non sanguina sul 36')
    await click('Salva appunto')
    await saved(['Non sanguina sul 36'])
    expect((await onDisk())[0].segments[0].rawText).toBe('Non sanguina sul 26')
  })

  it('memoria piena: l’appunto resta visibile, lo dice, e "Riprova" lo salva', async () => {
    open()
    await write('Primo appunto')
    const fail = vi.spyOn(holder.store.chairLocal, 'putSession').mockRejectedValue(Object.assign(new Error('quota'), { name: 'QuotaExceededError' }))
    await click('Scrivi')
    type('Secondo appunto')
    await click('Salva appunto')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await screen.findByText('Secondo appunto')).toBeInTheDocument()
    expect(await screen.findByText('Non salvato')).toBeInTheDocument()
    expect(screen.getByRole('alert', { name: '' })).toHaveTextContent(/Memoria del dispositivo piena/)
    expect(await textsOnDisk()).toEqual(['Primo appunto'])
    fail.mockRestore()
    await click('Riprova')
    await saved(['Primo appunto', 'Secondo appunto'])
    await screen.findByText('Salvato sul dispositivo')
  })

  it('app bloccata mentre si scrive: il testo si ritrova dopo lo sblocco', async () => {
    const view = open()
    await click('Scrivi')
    type('Scritta durante il blocco')
    holder.store.vault.lock()
    view.unmount()
    await new Promise((r) => setTimeout(r, 30))
    await holder.store.vault.unlock('frase segreta di prova')
    open()
    expect(await screen.findByText(/Testo non salvato.*Scritta durante il blocco/)).toBeInTheDocument()
    await click('Salva qui')
    await saved(['Scritta durante il blocco'])
    await waitFor(() => expect(screen.queryByText(/Testo non salvato/)).toBeNull())
  })

  it('riapertura: propone la bozza; scartarla elimina appunti e visita vuota', async () => {
    const view = open()
    await write('Da ritrovare')
    const [visit] = await holder.store.visits.byPatient(patientId)
    view.unmount()
    open(`/pazienti/${patientId}/poltrona?visita=${visit.id}`)
    expect(await screen.findByRole('dialog', { name: 'Riprendi bozza' })).toHaveTextContent('Lia Prova')
    await click('Scarta bozza')
    await click('Conferma scarto')
    await screen.findByText('casa')
    expect(await onDisk()).toEqual([])
    expect(await holder.store.visits.byPatient(patientId)).toEqual([])
  })

  it('cambio di paziente nella stessa schermata: niente finisce nella scheda sbagliata', async () => {
    const other = { id: await newPatient('Ugo', 'Altro') }
    open()
    await write('Appunto di Lia')
    await act(async () => nav(`/pazienti/${other.id}/poltrona`))
    expect(screen.queryByRole('heading', { name: 'Lia Prova' })).toBeNull()
    await screen.findByRole('heading', { name: 'Ugo Altro' })
    expect(screen.queryByText('Appunto di Lia')).toBeNull()
    await write('Appunto di Ugo')
    for (const s of await onDisk()) {
      expect(activeSegments(s).map((x) => x.text)).toEqual([s.patientId === other.id ? 'Appunto di Ugo' : 'Appunto di Lia'])
      expect((await holder.store.visits.get(s.visitId))!.patientId).toBe(s.patientId)
    }
  })
})

describe('In poltrona: revisione, approvazione e appunti personali', () => {
  async function personal(text: string) {
    await click('Altri strumenti')
    const dialog = await screen.findByRole('dialog', { name: 'Strumenti' })
    await act(async () => within(dialog).getByRole('button', { name: /Promemoria personale/ }).click())
    type(text)
    await click('Salva appunto')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await screen.findByText(text)
  }

  it('la nota entra in cartella solo con l’approvazione e il personale mai', async () => {
    open()
    await write('Non sanguina al sondaggio sul 36')
    await write('Placca 20%')
    await personal(`${PERSONAL} chiamare il fornitore`)
    expect(within(screen.getByRole('region', { name: 'Solo personali' })).getByText(new RegExp(PERSONAL))).toBeInTheDocument()
    const visit = async () => (await holder.store.visits.byPatient(patientId))[0]
    expect((await visit()).notes).toBe('')

    await click('Rivedi')
    await screen.findByText('1 dato da confermare')
    expect(button(/Approvo la nota/)).toBeDisabled()
    await click('Confermo il dato')
    await click(/Approvo la nota/)
    await screen.findByRole('heading', { name: 'Nota clinica per lo studio' })
    const v = await visit()
    expect(v.notes).toContain('Non sanguina al sondaggio sul 36')
    expect(v.plaqueIndex).toBe(20)
    expect(JSON.stringify(v)).not.toContain(PERSONAL)
    for (const tab of ['Studio', 'Paziente', 'Richiamo']) {
      await click(tab)
      expect(document.body.textContent, tab).not.toContain(PERSONAL)
    }
    await click('Personale')
    expect(document.body.textContent).toContain(PERSONAL)
  })

  it('"Solo testo": la voce resta nella nota ma il campo non viene scritto', async () => {
    open()
    await write('Placca 20%')
    await click('Rivedi')
    await click('Solo testo')
    await click(/Approvo la nota/)
    await screen.findByRole('heading', { name: 'Nota clinica per lo studio' })
    const [v] = await holder.store.visits.byPatient(patientId)
    expect(v.notes).toContain('Placca 20%')
    expect(v.plaqueIndex).toBeUndefined()
  })

  it('valori in contraddizione: niente approvazione finché non se ne sceglie uno', async () => {
    open()
    await write('Placca 20%')
    await write('Placca 35%')
    await click('Rivedi')
    await screen.findByText('2 da chiarire')
    expect(button(/Approvo la nota/)).toBeDisabled()
    await click('Tieni solo #2')
    await click(/Approvo la nota/)
    await screen.findByRole('heading', { name: 'Nota clinica per lo studio' })
    const [v] = await holder.store.visits.byPatient(patientId)
    expect(v.notes).toContain('35%')
    expect(v.notes).not.toContain('20%')
  })

  it('note già in cartella: vengono mostrate prima di sostituirle', async () => {
    const v = await holder.store.visits.save({ patientId, date: '2026-12-22', notes: 'Scritta dalla scheda' })
    open(`/pazienti/${patientId}/poltrona?visita=${v.id}`)
    await write('Gengiva arrossata')
    await click('Rivedi')
    await screen.findByText('Scritta dalla scheda')
    expect(button(/Approvo la nota/)).toBeDisabled()
    await click('Aggiungi agli appunti')
    await act(async () => within(screen.getByRole('dialog')).getByRole('button', { name: 'Aggiungi agli appunti' }).click())
    await waitFor(async () => expect(await textsOnDisk()).toContain('Scritta dalla scheda'))
  })

  it('sondaggio e approvazione scrivono la stessa visita senza cancellarsi', async () => {
    open()
    await write('Gengiva arrossata')
    await click('Indici e sondaggio')
    await click('Sondaggio parodontale completo')
    await act(async () => button('5').click())
    await click('Torna al diario') // subito, prima del salvataggio automatico
    await click('Rivedi')
    await click(/Approvo la nota/)
    await screen.findByRole('heading', { name: 'Nota clinica per lo studio' })
    const [v] = await holder.store.visits.byPatient(patientId)
    expect(v.notes).toContain('Gengiva arrossata')
    expect(Object.values(v.perio!.teeth)[0].pd).toContain(5)
  })

  it('fine senza approvare: gli appunti restano da rivedere e non entrano in cartella', async () => {
    const [type0] = await holder.store.treatmentTypes.list()
    const appt = await holder.store.appointments.save({ patientId, studioId, treatmentTypeId: type0?.id, date: '2026-12-22', time: '09:00', durationMin: 40, status: 'previsto' } as never)
    open(`/pazienti/${patientId}/poltrona?appt=${appt.id}`)
    await write('Gengiva arrossata')
    await click('Esci dalla seduta')
    await click('Fine seduta, rivedo la nota dopo')
    await screen.findByText('casa')
    expect((await holder.store.appointments.get(appt.id))!.status).toBe('fatto')
    expect((await holder.store.visits.byAppointment(appt.id))!.notes).toBe('')
    expect((await onDisk())[0].status).toBe('in-pausa')
  })
})
