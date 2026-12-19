import { useState } from 'react'
import { store } from '../data'
import type { StudioPay } from '../data/types'
import { PAY_MODELS } from '../data/types'
import { today } from '../domain/dates'
import { PAY_MODEL_LABEL, PAY_MODEL_UNIT, addMonthsYM, monthOf, parseNum } from '../domain/work'
import { useQuery } from '../ui/hooks'

const txt = (n: number | undefined) => (n === undefined ? '' : String(n).replace('.', ','))

/**
 * "Come ti paga questo studio": modello, importo e, per seduta o percentuale,
 * un listino per tipo di seduta. Serve a calcolare quanto hai maturato.
 */
export function StudioPayEditor({ value, onChange }: { value?: StudioPay; onChange: (pay: StudioPay | undefined) => void }) {
  const { data: treatments } = useQuery(() => store.treatmentTypes.list(), [])
  const [amount, setAmount] = useState(txt(value?.amount))
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(value?.byTreatment ?? {}).map(([k, v]) => [k, txt(v)])),
  )
  const [days, setDays] = useState(txt(value?.paymentDays))

  const emit = (patch: Partial<StudioPay>, next?: { amount?: string; prices?: Record<string, string>; days?: string }) => {
    const model = patch.model ?? value?.model
    if (!model) return onChange(undefined)
    const p = next?.prices ?? prices
    const byTreatment = Object.fromEntries(
      Object.entries(p)
        .map(([k, v]) => [k, parseNum(v)] as const)
        .filter((e): e is readonly [string, number] => e[1] !== undefined),
    )
    onChange({
      ...value,
      model,
      amount: parseNum(next?.amount ?? amount) ?? 0,
      byTreatment: Object.keys(byTreatment).length ? byTreatment : undefined,
      paymentDays: parseNum(next?.days ?? days),
      // Di serie si contano gli incassi dal mese scorso: lo storico più vecchio non risulta "da incassare".
      trackFrom: value?.trackFrom ?? addMonthsYM(monthOf(today()), -1),
      ...patch,
    })
  }

  const model = value?.model
  const perTreatment = model === 'seduta' || model === 'percentuale'
  return (
    <fieldset className="box stack" style={{ border: 0, margin: 0 }}>
      <legend className="eyebrow" style={{ padding: 0 }}>Come ti paga</legend>
      <label className="field">
        <span>Compenso</span>
        <select
          className="input"
          value={model ?? ''}
          onChange={(e) => (e.target.value ? emit({ model: e.target.value as StudioPay['model'] }) : onChange(undefined))}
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
              onChange={(e) => { setAmount(e.target.value); emit({}, { amount: e.target.value }) }}
              placeholder={model === 'percentuale' ? '40' : '0,00'}
            />
          </label>
          {model === 'ora' && <p className="muted small">Si contano le ore del turno se lo studio ha un orario (Dalle/Alle), altrimenti la durata delle sedute.</p>}
          {perTreatment && treatments && treatments.length > 0 && (
            <div className="stack-sm">
              <p className="small strong">
                {model === 'seduta' ? 'Cifre diverse per tipo di seduta (vuoto = importo sopra)' : 'Prezzo al paziente per tipo di seduta (€)'}
              </p>
              {treatments.map((t) => (
                <label key={t.id} className="row-between" style={{ gap: 10 }}>
                  <span className="small grow">{t.name}</span>
                  <input
                    className="input num"
                    style={{ maxWidth: 110 }}
                    inputMode="decimal"
                    value={prices[t.id] ?? ''}
                    placeholder={model === 'seduta' ? amount || '—' : '€'}
                    aria-label={`${t.name}: ${model === 'seduta' ? 'compenso' : 'prezzo al paziente'}`}
                    onChange={(e) => {
                      const next = { ...prices, [t.id]: e.target.value }
                      setPrices(next)
                      emit({}, { prices: next })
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
            <input className="input" type="month" value={value?.trackFrom ?? ''} onChange={(e) => e.target.value && emit({ trackFrom: e.target.value })} />
          </label>
        </>
      )}
    </fieldset>
  )
}
