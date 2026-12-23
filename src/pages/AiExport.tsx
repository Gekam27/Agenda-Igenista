import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { store } from '../data'
import { AI_PROMPTS, exportDay, exportPatient, exportWeek, withRequest, type AiScope } from '../domain/aiExport'
import { addDays, capitalize, formatLong, formatShort, startOfWeek, today } from '../domain/dates'
import { PageHeader, useToast } from '../ui/Feedback'
import { downloadBlob } from '../ui/format'
import { useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'

const SCOPE_LABEL: Record<AiScope, string> = { giorno: 'Giornata', settimana: 'Settimana', paziente: 'Paziente' }

/** Copia negli appunti, con un ripiego per i browser senza Clipboard API. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}

/**
 * "Esporta per la tua AI": crea un testo da incollare in Claude, ChatGPT o
 * un'altra AI. Tutto resta sul telefono finché non lo copi o condividi tu.
 */
export function AiExport() {
  const navigate = useNavigate()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const patientId = params.get('paziente') ?? undefined
  const scope = (params.get('tipo') as AiScope | null) ?? (patientId ? 'paziente' : 'giorno')
  const date = params.get('data') ?? today()
  // La domanda vale per il tipo scelto: cambiando tipo (anche da un link) torna quella proposta.
  const [custom, setCustom] = useState<{ scope: AiScope; text: string }>()
  const request = custom?.scope === scope ? custom.text : AI_PROMPTS[scope][0]
  const setRequest = (text: string) => setCustom({ scope, text })

  const set = (next: Record<string, string>) => {
    const p = new URLSearchParams(params)
    for (const [k, v] of Object.entries(next)) p.set(k, v)
    setParams(p, { replace: true })
  }

  // Il testo si ricostruisce solo se cambiano i dati; la domanda si aggiunge dopo.
  const { data: base } = useQuery(async () => {
    const opts = { today: today() }
    if (scope === 'paziente' && patientId) return exportPatient(store, patientId, opts)
    if (scope === 'settimana') return exportWeek(store, date, opts)
    return exportDay(store, date, opts)
  }, [scope, date, patientId])
  const out = base && { ...base, text: withRequest(base.text, request) }

  const step = scope === 'settimana' ? 7 : 1
  const period =
    scope === 'settimana'
      ? `${formatShort(startOfWeek(date))} – ${formatShort(addDays(startOfWeek(date), 6))}`
      : capitalize(formatLong(date))

  const copy = async () => {
    if (!out) return
    toast((await copyText(out.text)) ? 'Copiato: incollalo nella tua AI' : 'Non riesco a copiare: usa Condividi')
  }
  const share = async () => {
    if (!out) return
    try {
      await navigator.share({ title: out.title, text: out.text })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast('Condivisione non riuscita')
    }
  }
  const download = () => {
    if (!out) return
    const name = `${out.title.toLowerCase().replace(/[^a-z0-9àèéìòù]+/gi, '-').replace(/^-|-$/g, '')}.md`
    downloadBlob(new Blob([out.text], { type: 'text/markdown;charset=utf-8' }), name)
  }

  return (
    <main className="page">
      <PageHeader
        back={<button className="btn btn-ghost" onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>}
        eyebrow="Per la tua AI"
        title="Esporta per la tua AI"
      />
      <p className="soft">
        Crea un testo da incollare in Claude, ChatGPT o l'AI che usi già: così lavora sui tuoi dati con il tuo abbonamento.
        Nessun dato esce dal telefono finché non lo copi tu.
      </p>

      <div className="segmented" role="radiogroup" aria-label="Cosa esportare">
        {(['giorno', 'settimana', ...(patientId ? (['paziente'] as const) : [])] as AiScope[]).map((s) => (
          <button key={s} type="button" role="radio" aria-checked={scope === s} className={`btn ${scope === s ? 'btn-dark' : ''}`} onClick={() => {
              set({ tipo: s })
              setCustom(undefined)
            }}>
            {SCOPE_LABEL[s]}
          </button>
        ))}
      </div>

      {scope !== 'paziente' && (
        <div className="row-between">
          <button className="btn btn-ghost" style={{ padding: '0 10px' }} onClick={() => set({ data: addDays(date, -step) })} aria-label="Prima"><Icon name="indietro" /></button>
          <p className="strong">{period}</p>
          <button className="btn btn-ghost" style={{ padding: '0 10px' }} onClick={() => set({ data: addDays(date, step) })} aria-label="Dopo"><Icon name="avanti" /></button>
        </div>
      )}

      <section className="box">
        <p className="eyebrow">Privacy</p>
        <p className="small muted">
          Il testo è sempre anonimo: i pazienti sono indicati con le iniziali, l’età al posto della data di nascita.
          Nomi, codice fiscale, telefono, email, indirizzi e dentista non vengono mai inclusi. Dalle note si tolgono
          i nomi dei pazienti, ma controlla prima di incollare: un filtro automatico non è perfetto.
        </p>
      </section>

      <section className="box">
        <p className="eyebrow">Cosa chiedere</p>
        <div className="stack-sm">
          {AI_PROMPTS[scope].map((p) => (
            <button key={p} type="button" aria-pressed={request === p} className={`btn small ${request === p ? 'btn-dark' : ''}`} style={{ justifyContent: 'flex-start', textAlign: 'left', height: 'auto', padding: '8px 12px' }} onClick={() => setRequest(p)}>
              {p}
            </button>
          ))}
        </div>
        <label className="field">
          <span>La tua domanda (puoi scriverla tu)</span>
          <textarea className="input" value={request} onChange={(e) => setRequest(e.target.value)} />
        </label>
      </section>

      <div className="stack-sm">
        <button className="btn btn-primary btn-block" onClick={copy} disabled={!out}><Icon name="check" size={18} /> Copia il testo</button>
        <div className="row" style={{ gap: 8 }}>
          {'share' in navigator && <button className="btn grow" onClick={share} disabled={!out}><Icon name="condividi" size={18} /> Condividi</button>}
          <button className="btn grow" onClick={download} disabled={!out}><Icon name="pdf" size={18} /> Scarica .md</button>
        </div>
        <p className="small muted">L'AI può sbagliare: le decisioni cliniche restano tue.</p>
      </div>

      <section className="box" aria-label="Anteprima">
        <div className="row-between">
          <p className="eyebrow">Anteprima</p>
          {out && <p className="small muted">{out.patients} {out.patients === 1 ? 'paziente' : 'pazienti'}</p>}
        </div>
        <pre className="ai-preview" role="region" aria-label="Anteprima del testo" tabIndex={0}>{out?.text ?? (base === undefined ? '…' : 'Paziente non trovato.')}</pre>
      </section>
    </main>
  )
}
