import { useRef, useState } from 'react'
import { store } from '../data'
import type { StudioPay } from '../data/types'
import { PAY_MODELS } from '../data/types'
import { today } from '../domain/dates'
import { PAY_MODEL_LABEL, PAY_MODEL_UNIT, addMonthsYM, monthOf, parseField, parseMonth } from '../domain/work'
import { useQuery } from '../ui/hooks'

const txt = (n: number | undefined) => (n === undefined || Number.isNaN(n) ? '' : String(n).replace('.', ','))

type Texts = { amount: string; prices: Record<string, string> }
const textsOf = (pay?: StudioPay): Texts => ({
  amount: txt(pay?.amount || undefined),
  prices: Object.fromEntries(Object.entries(pay?.byTreatment ?? {}).map(([k, v]) => [k, txt(v)])),
})

/**
 * "Come ti paga questo studio": modello, importo e, per seduta o percentuale,
 * un listino per tipo di seduta. Serve a calcolare quanto hai maturato.
 * Un numero illeggibile passa come NaN: lo segnala checkPay quando si salva.
 */
export function StudioPayEditor({ value, onChange }: { value?: StudioPay; onChange: (pay: StudioPay | undefined) => void }) {
  const { data: treatments } = useQuery(() => store.treatmentTypes.list({ includeArchived: true }), [])
  const [texts, setTexts] = useState(() => textsOf(value))
  const [days, setDays] = useState(txt(value?.paymentDays))
  // Di serie si contano gli incassi dal mese scorso: lo storico più vecchio non risulta "da incassare".
  const [firstFrom] = useState(() => parseMonth(value?.trackFrom) ?? addMonthsYM(monthOf(today()), -1))
  const [from, setFrom] = useState(firstFrom)
  // Le cifre scritte per ogni modello: 35 € a seduta non diventano il 35%, ma tornando indietro si ritrovano.
  const byModel = useRef<Partial<Record<StudioPay['model'], Texts>>>({})
  const last = useRef(value)

  const emit = (patch: Partial<StudioPay>, next: { texts?: Texts; days?: string; from?: string } = {}) => {
    const kept = value ?? last.current
    const model = patch.model ?? kept?.model
    if (!model) return
    const t = next.texts ?? texts
    const byTreatment = Object.fromEntries(
      Object.entries(t.prices)
        .map(([k, v]) => [k, parseField(v)] as const)
        .filter((e): e is readonly [string, number] => e[1] !== undefined),
    )
    const month = (next.from ?? from).trim() || firstFrom // svuotato: come prima
    const pay: StudioPay = {
      ...kept,
      model,
      amount: parseField(t.amount) ?? 0,
      byTreatment: Object.keys(byTreatment).length ? byTreatment : undefined,
      paymentDays: parseField(next.days ?? days),
      trackFrom: parseMonth(month) ?? month,
      ...patch,
    }
    last.current = pay
    onChange(pay)
  }

  const pickModel = (model: StudioPay['model']) => {
    const old = value?.model ?? last.current?.model
    if (old) byModel.current[old] = texts
    const t = old === undefined || old === model ? texts : (byModel.current[model] ?? textsOf())
    setTexts(t)
    emit({ model }, { texts: t })
  }

  const model = value?.model
  const perTreatment = model === 'seduta' || model === 'percentuale'
  const { amount, prices } = texts
  // I tipi archiviati servono a completare i prezzi delle sedute già fatte.
  const listed = treatments?.filter((t) => !t.archived || model === 'percentuale' || prices[t.id])
  return (
    <fieldset className="box stack" style={{ border: 0, margin: 0 }}>
      <legend className="eyebrow" style={{ padding: 0 }}>Come ti paga</legend>
      <label className="field">
        <span>Compenso</span>
        <select
          className="input"
          value={model ?? ''}
          onChange={(e) => (e.target.value ? pickModel(e.target.value as StudioPay['model']) : onChange(undefined))}
        >
          <option value="">Non impostato</option>
          {PAY_MODELS.map((m) => <option key={m} value={m}>{PAY_MODEL_LABEL[m]}</option>)}
        </select>
      </label>
      {model && (
        <>
          <label className="field">
            <span>{model === 'percentuale' ? 'Percentuale' : 'Importo'} ({PAY_MODEL_UNIT[model]})</span>
            <input
              className="input num"
              inputMode="decimal"
              value={amount}
              onChange={(e) => {
                const t = { ...texts, amount: e.target.value }
                setTexts(t)
                emit({}, { texts: t })
              }}
              placeholder={model === 'percentuale' ? '40' : '0,00'}
            />
          </label>
          {model === 'ora' && <p className="muted small">Si contano le ore del turno se lo studio ha un orario (Dalle/Alle), altrimenti la durata delle sedute.</p>}
          {perTreatment && listed && listed.length > 0 && (
            <div className="stack-sm">
              <p className="small strong">
                {model === 'seduta' ? 'Cifre diverse per tipo di seduta (vuoto = importo sopra)' : 'Prezzo al paziente per tipo di seduta (€)'}
              </p>
              {listed.map((t) => (
                <label key={t.id} className="row-between" style={{ gap: 10 }}>
                  <span className="small grow">{t.name}{t.archived ? ' (archiviato)' : ''}</span>
                  <input
                    className="input num"
                    style={{ maxWidth: 110 }}
                    inputMode="decimal"
                    value={prices[t.id] ?? ''}
                    placeholder={model === 'seduta' ? amount || '—' : '€'}
                    aria-label={`${t.name}: ${model === 'seduta' ? 'compenso' : 'prezzo al paziente'}`}
                    onChange={(e) => {
                      const next = { ...texts, prices: { ...prices, [t.id]: e.target.value } }
                      setTexts(next)
                      emit({}, { texts: next })
                    }}
                  />
                </label>
              ))}
            </div>
          )}
          <label className="checkbox">
            <input type="checkbox" checked={!!value?.payNoShow} onChange={(e) => emit({ payNoShow: e.target.checked })} />
            Mi paga anche i pazienti non presentati
          </label>
          <label className="field">
            <span>Di solito paga entro (giorni dalla fine del mese)</span>
            <input
              className="input num"
              inputMode="numeric"
              value={days}
              onChange={(e) => { setDays(e.target.value); emit({}, { days: e.target.value }) }}
              placeholder="Es. 30"
            />
          </label>
          <label className="field">
            <span>Tieni il conto di cosa ti deve dal mese di</span>
            <input
              className="input"
              type="month"
              value={from}
              placeholder="Es. 11/2026"
              onChange={(e) => { setFrom(e.target.value); emit({}, { from: e.target.value }) }}
            />
          </label>
        </>
      )}
    </fieldset>
  )
}
