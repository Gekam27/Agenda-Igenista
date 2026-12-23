/**
 * Verifica dell'area "studi, compensi, amministrazione": casi limite di importi, mesi, compensi, ECM e scadenze.
 * Dati esclusivamente sintetici.
 */
import { describe, expect, it } from 'vitest'
import type { Appointment, Deadline, Payment, Studio, StudioPay } from '../data/types'
import {
  balances,
  checkPay,
  completeDeadline,
  deadlinePresetDate,
  DEADLINE_PRESETS,
  earnings,
  mergeEdits,
  mergeStudio,
  onlyFillsPrices,
  parseMonth,
  parseNum,
  payTermsChanged,
  withPayHistory,
} from './work'

const base = { createdAt: '', updatedAt: '' }
const studio = (id: string, pay: Studio['pay'], extra: Partial<Studio> = {}): Studio => ({ ...base, id, name: id, color: '#000', weekdays: [], pay, ...extra })
let n = 0
const appt = (studioId: string, date: string, status: Appointment['status'] = 'fatto', treatmentTypeId = 'igiene', durationMin = 60): Appointment => ({
  ...base, id: `a${n++}`, studioId, date, time: '09:00', durationMin, patientId: 'p', treatmentTypeId, status,
})
const paid = (studioId: string, month: string, amount: number): Payment => ({ ...base, id: `p${n++}`, studioId, month, date: `${month}-28`, amount })

describe('numeri scritti a mano', () => {
  it.each([
    ['1.200', 1200], ['12.500', 12500], ['1.234.567', 1234567], ['1.234,50', 1234.5], ['1,234.50', 1234.5],
    ['12.5', 12.5], ['12,5', 12.5], ['12.50', 12.5], ['0.125', 0.125], ['€ 1.200', 1200], ['1 200,00', 1200], ['40', 40], [',5', 0.5],
  ])('%s → %s', (text, n) => expect(parseNum(text)).toBe(n))

  it.each(['', 'abc', '1e5', '0x10', 'Infinity', '12,3,4', '1.2.3', '12 euro', '1.23,45,6'])('"%s" non è un numero', (t) => expect(parseNum(t)).toBeUndefined())
})

describe('mese scritto a mano (Safari e Firefox sul computer non hanno il selettore del mese)', () => {
  it.each([['2026-11', '2026-11'], ['11/2026', '2026-11'], ['3-2026', '2026-03'], ['novembre 2026', '2026-11'], ['Nov 2026', '2026-11'], ['2026/3', '2026-03']])('%s → %s', (t, m) => expect(parseMonth(t)).toBe(m))
  it.each(['', '2026-13', '2026-00', 'boh', '2026', '13/2026', 'ma 2026'])('"%s" non è un mese', (t) => expect(parseMonth(t)).toBeUndefined())
})

describe('compensi: casi limite', () => {
  it('a giornata: un giorno già cominciato non si conta anche tra i previsti', () => {
    const [e] = earnings([studio('s', { model: 'giornata', amount: 150 })], [appt('s', '2026-12-14'), appt('s', '2026-12-14', 'previsto'), appt('s', '2026-12-15', 'previsto')])
    expect(e).toMatchObject({ earned: 150, planned: 150 })
  })
  it("all'ora col turno: idem", () => {
    const s = studio('s', { model: 'ora', amount: 25 }, { startTime: '09:00', endTime: '13:00' })
    const [e] = earnings([s], [appt('s', '2026-12-14'), appt('s', '2026-12-14', 'previsto')])
    expect(e).toMatchObject({ earned: 100, planned: 0 })
  })
  it("all'ora senza turno: le sedute ancora previste oggi si contano", () => {
    const [e] = earnings([studio('s', { model: 'ora', amount: 20 })], [appt('s', '2026-12-14'), appt('s', '2026-12-14', 'previsto')])
    expect(e).toMatchObject({ earned: 20, planned: 20 })
  })
  it('fisso mensile: un mese futuro è previsto, non maturato', () => {
    const s = [studio('s', { model: 'mensile', amount: 1000 })]
    expect(earnings(s, [], { months: ['2027-01'], now: '2026-12-14' })[0]).toMatchObject({ earned: 0, planned: 1000 })
    expect(earnings(s, [], { months: ['2026-12'], now: '2026-12-14' })[0]).toMatchObject({ earned: 1000, planned: 0 })
  })
  it('fisso mensile: niente compenso nei mesi prima di quando si tiene il conto, se non ci sono sedute', () => {
    const s = [studio('s', { model: 'mensile', amount: 1000, trackFrom: '2026-11' })]
    expect(earnings(s, [], { months: ['2026-10'], now: '2026-12-14' })).toEqual([])
    expect(earnings(s, [], { months: ['2026-11'], now: '2026-12-14' })).toHaveLength(1)
  })
  it('senza importo il compenso è segnalato come incompleto, non come zero', () => {
    for (const model of ['seduta', 'percentuale', 'ora', 'giornata'] as const)
      expect(earnings([studio('s', { model, amount: 0, byTreatment: model === 'percentuale' ? { igiene: 80 } : undefined })], [appt('s', '2026-12-01')])[0].incomplete, model).toBe(true)
    // Tutto dal listino (anche una seduta gratuita voluta): va bene così.
    expect(earnings([studio('s', { model: 'seduta', amount: 0, byTreatment: { igiene: 0 } })], [appt('s', '2026-12-01')])[0].incomplete).toBe(false)
  })
  it('centesimi: la mezza unità si arrotonda per eccesso', () => {
    expect(earnings([studio('s', { model: 'percentuale', amount: 1, byTreatment: { igiene: 100.5 } })], [appt('s', '2026-12-01')])[0].earned).toBe(1.01)
  })
})

describe('controllo del compenso prima di salvare', () => {
  it.each<[string, StudioPay, RegExp | undefined]>([
    ['a posto', { model: 'seduta', amount: 35, paymentDays: 30, trackFrom: '2026-11' }, undefined],
    ['solo listino', { model: 'seduta', amount: 0, byTreatment: { a: 30 } }, undefined],
    ['importo non scritto', { model: 'giornata', amount: 0 }, /importo/i],
    ['importo illeggibile', { model: 'ora', amount: NaN }, /importo/i],
    ['negativo', { model: 'mensile', amount: -5 }, /importo/i],
    ['percentuale oltre 100', { model: 'percentuale', amount: 400 }, /percentuale/i],
    ['prezzo illeggibile', { model: 'percentuale', amount: 40, byTreatment: { a: NaN } }, /listino/i],
    ['giorni con la virgola', { model: 'seduta', amount: 1, paymentDays: 30.5 }, /giorni/i],
    ['mese illeggibile', { model: 'seduta', amount: 1, trackFrom: 'boh' }, /mese/i],
  ])('%s', (_t, pay, msg) => (msg ? expect(checkPay(pay)).toMatch(msg) : expect(checkPay(pay)).toBeUndefined()))
})

describe('cambio di compenso', () => {
  const old = studio('s', { model: 'seduta', amount: 30, trackFrom: '2026-10' })
  const appts = [appt('s', '2026-10-05'), appt('s', '2026-11-05'), appt('s', '2026-12-05')]
  const pays = [paid('s', '2026-10', 30), paid('s', '2026-11', 30)]
  const months = ['2026-10', '2026-11', '2026-12']

  it('un aumento non fa comparire debiti nei mesi già pagati', () => {
    const s = withPayHistory(old, { ...old, pay: { ...old.pay!, amount: 40 } }, '2026-12')
    expect(balances([s], appts, pays, months).filter((b) => b.due)).toEqual([{ month: '2026-12', studioId: 's', earned: 40, received: 0, due: 40 }])
  })
  it('una correzione vale anche per i mesi passati', () => {
    const s = withPayHistory(old, { ...old, pay: { ...old.pay!, amount: 40 } }, 'sempre')
    expect(balances([s], appts, pays, months).map((b) => b.earned)).toEqual([40, 40, 40])
  })
  it('due cambi di fila, e un ripensamento nello stesso mese', () => {
    let s = withPayHistory(old, { ...old, pay: { ...old.pay!, amount: 35 } }, '2026-11')
    s = withPayHistory(s, { ...s, pay: { ...s.pay!, amount: 40 } }, '2026-12')
    s = withPayHistory(s, { ...s, pay: { ...s.pay!, amount: 45 } }, '2026-12')
    expect(balances([s], appts, [], months).map((b) => b.earned)).toEqual([30, 35, 45])
  })
  it('una correzione per tutti i mesi cancella anche lo storico già salvato, con o senza altre modifiche', () => {
    const wrong = { ...old, pay: { ...old.pay!, amount: 300 } }
    const s = withPayHistory(wrong, old, '2026-12') // corretto, ma solo da dicembre
    expect(balances([s], appts, [], months).map((b) => b.earned)).toEqual([300, 300, 30])
    expect(balances([withPayHistory(s, s, 'sempre')], appts, [], months).map((b) => b.earned)).toEqual([30, 30, 30])
    expect(withPayHistory(s, s, '2026-12').pay?.previous).toHaveLength(1)
  })
  it('un inizio del conto scritto "11/2026" da una versione vecchia vale come mese', () => {
    expect(balances([studio('s', { model: 'seduta', amount: 30, trackFrom: '11/2026' })], appts, [], months).map((b) => b.month)).toEqual(['2026-11', '2026-12'])
  })
  it('il modello mostrato è quello del mese', () => {
    const s = withPayHistory(old, { ...old, pay: { ...old.pay!, model: 'mensile', amount: 900 } }, '2026-12')
    expect(earnings([s], appts.slice(1, 2), { months: ['2026-11'] })[0].model).toBe('seduta')
  })
  it("anche il modello e l'orario del turno restano quelli di allora", () => {
    const o = studio('s', { model: 'ora', amount: 10 }, { startTime: '09:00', endTime: '13:00' })
    const longer = { ...o, endTime: '17:00' }
    expect(payTermsChanged(o, longer)).toBe(true)
    let s = withPayHistory(o, longer, '2026-12')
    expect(balances([s], appts, [], months).map((b) => b.earned)).toEqual([40, 40, 80])
    s = withPayHistory(s, { ...s, pay: { ...s.pay!, model: 'mensile', amount: 500 } }, '2026-12')
    expect(balances([s], appts, [], months).map((b) => b.earned)).toEqual([40, 40, 500])
  })
  it('dal fisso mensile a un altro modello: i mesi col fisso restano, anche senza sedute', () => {
    const o = studio('s', { model: 'mensile', amount: 500, trackFrom: '2026-10' })
    const s = withPayHistory(o, { ...o, pay: { ...o.pay!, model: 'seduta', amount: 30 } }, '2026-12')
    expect(balances([s], [], [], months).map((b) => [b.month, b.earned])).toEqual([['2026-10', 500], ['2026-11', 500]])
  })
  it('completare il listino a percentuale vale anche per il passato, senza cambiare i prezzi di allora', () => {
    const o = studio('s', { model: 'percentuale', amount: 50, byTreatment: { igiene: 80 } })
    const fill = { ...o, pay: { ...o.pay!, byTreatment: { igiene: 80, perio: 100 } } }
    expect(onlyFillsPrices(o, fill)).toBe(true)
    const both = { ...o, pay: { ...o.pay!, byTreatment: { igiene: 90, perio: 100 } } }
    expect(onlyFillsPrices(o, both)).toBe(false)
    const s = withPayHistory(o, both, '2026-12')
    const e = balances([s], [appt('s', '2026-11-01'), appt('s', '2026-11-01', 'fatto', 'perio'), appt('s', '2026-12-01')], [], months)
    expect(e.map((b) => b.earned)).toEqual([90, 45])
  })
  it('nome, colore, giorni di pagamento e turno (se non si paga a ore) non sono un cambio di compenso', () => {
    expect(payTermsChanged(old, { ...old, name: 'x', endTime: '19:00', pay: { ...old.pay!, paymentDays: 60 } })).toBe(false)
  })
})

describe('scadenze ed ECM', () => {
  const d: Deadline = { ...base, id: 'd', title: 'Albo', category: 'albo', due: '2026-12-10', repeat: 'annuale' }
  it('due tocchi su Fatto lo stesso giorno non saltano un anno', () => {
    const once = completeDeadline(d, '2026-12-19')
    expect(completeDeadline(once, '2026-12-19').due).toBe('2027-12-10')
    expect(completeDeadline(once, '2027-12-01').due).toBe('2028-12-10')
  })
  it('la fine del triennio ECM scade alla fine del triennio, non quest’anno', () => {
    const p = DEADLINE_PRESETS.find((x) => x.category === 'ecm')!
    expect(deadlinePresetDate(p, '2026-12-19')).toBe('2028-12-31')
    expect(p.repeat).toBe('nessuna')
    const albo = DEADLINE_PRESETS.find((x) => x.category === 'albo')!
    expect(deadlinePresetDate(albo, '2026-12-19')).toBe('2027-01-31')
    expect(deadlinePresetDate(albo, '2026-01-31')).toBe('2026-01-31')
  })
})

describe('modifiche da due dispositivi', () => {
  it("lo stesso campo cambiato da tutti e due: l'archivio deve sapere da quale versione si è partiti", () => {
    // Con updatedAt di partenza l'archivio conserva la versione dell'altro telefono come conflitto (docs/INTEGRAZIONE-SYNC.md).
    const start = { amount: 100, notes: '', updatedAt: 't1' }
    const now = { amount: 200, notes: '', updatedAt: 't2' }
    expect(mergeEdits(start, { amount: 150, notes: '', updatedAt: 't1' }, now)).toEqual({ amount: 150, notes: '', updatedAt: 't1' })
    expect(mergeEdits(start, { amount: 100, notes: 'x', updatedAt: 't1' }, now)).toEqual({ amount: 200, notes: 'x', updatedAt: 't2' })
    const s = (amount: number, updatedAt: string, more = {}) => ({ ...studio('s', { model: 'seduta', amount, ...more }), updatedAt })
    expect(mergeStudio(s(30, 't1'), s(40, 't1'), s(50, 't2')).updatedAt).toBe('t1')
    expect(mergeStudio(s(30, 't1'), s(30, 't1', { paymentDays: 60 }), s(50, 't2')).updatedAt).toBe('t2')
    expect(mergeStudio(s(30, 't1'), s(30, 't1', { paymentDays: 60 }), s(30, 't2', { paymentDays: 90 })).updatedAt).toBe('t1')
  })
  it('compenso: un aumento arrivato da un altro telefono resta, se qui cambiano solo i giorni di pagamento', () => {
    const start = studio('s', { model: 'seduta', amount: 30 })
    const mine = { ...start, pay: { ...start.pay!, paymentDays: 60 } }
    const now = { ...start, pay: { ...start.pay!, amount: 50, previous: [{ model: 'seduta' as const, amount: 30, until: '2026-11' }] } }
    expect(mergeStudio(start, mine, now).pay).toEqual({ ...now.pay, paymentDays: 60 })
    // Modello, importo e listino vanno insieme: mai una percentuale con l'importo a seduta dell'altro.
    const perc = { ...start, pay: { model: 'percentuale' as const, amount: 30 } }
    expect(mergeStudio(start, perc, now).pay).toMatchObject({ model: 'percentuale', amount: 30 })
    expect(mergeStudio(start, { ...start, pay: undefined }, now).pay).toBeUndefined()
  })
  it('si applicano solo i campi cambiati qui, il resto resta quello più recente', () => {
    const start = { id: 's', name: 'Studio 1', address: 'Via Roma', pay: { amount: 30 } }
    const mine = { ...start, address: 'Via Milano' }
    const now = { id: 's', name: 'Studio 1', address: 'Via Roma', pay: { amount: 40 }, archived: true }
    expect(mergeEdits(start, mine, now)).toEqual({ id: 's', name: 'Studio 1', address: 'Via Milano', pay: { amount: 40 }, archived: true })
    expect(mergeEdits<{ address?: string }>(start, { ...start, address: undefined }, now).address).toBeUndefined()
    expect(mergeEdits(start, mine, undefined)).toEqual(mine)
    // Un campo che il modulo non conosce (scritto da una versione più nuova dell'app) resta.
    expect(mergeEdits<object>({ ...start, nuovo: 1 }, mine, { ...now, nuovo: 1 })).toMatchObject({ nuovo: 1 })
  })
})
