import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { store } from '../data'
import { SIGNER_ROLES, type Consent, type SignerRole } from '../data/types'
import { formatDate, today } from '../domain/dates'
import { CHOICE_LABEL, currentConsent, INFORMATIVA_VERSION, informativaText } from '../domain/informativa'
import { fullName, nameAndBirth } from '../domain/patients'
import { buildConsentPdf } from '../share/consentPdf'
import { deliverPdf } from '../share/deliver'
import { PageHeader, useToast } from '../ui/Feedback'
import { useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'

type Choices = Consent['choices']

export function ConsentPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { data } = useQuery(async () => {
    const [patient, consents, settings] = await Promise.all([store.patients.get(id), store.consents.byPatient(id), store.settings.get()])
    return { patient, consents, settings }
  }, [id])
  const [controller, setController] = useState<string>()
  const [signerName, setSignerName] = useState<string>()
  const [signerRole, setSignerRole] = useState<SignerRole>('paziente')
  const [choices, setChoices] = useState<Choices>({ cura: true, foto: true, condivisione: true, promemoria: true })
  const [signed, setSigned] = useState(false)
  const [busy, setBusy] = useState(false)
  const pad = useRef<SignaturePadHandle>(null)

  if (!data) return <main className="page" aria-busy="true" />
  const { patient, consents, settings } = data
  if (!patient) return <main className="page"><PageHeader title="Paziente non trovato" /></main>
  const ctrl = controller ?? settings.privacyController ?? ''
  const signer = signerName ?? fullName(patient)
  const text = informativaText(ctrl)
  const current = currentConsent(consents)

  const save = async () => {
    if (!ctrl.trim()) return toast('Scrivi il titolare del trattamento')
    if (!signer.trim()) return toast('Scrivi chi firma')
    const signature = pad.current?.jpeg()
    if (!signed || !signature) return toast('Manca la firma')
    setBusy(true)
    try {
      if (ctrl.trim() !== settings.privacyController) await store.settings.save({ ...settings, privacyController: ctrl.trim() })
      await store.consents.save({
        patientId: id,
        date: today(),
        textVersion: INFORMATIVA_VERSION,
        text,
        controller: ctrl.trim(),
        signerName: signer.trim(),
        signerRole,
        choices,
        signature,
      })
      toast('Consenso salvato')
      navigate(`/pazienti/${id}`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Consenso non salvato: riprova')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="page">
      <PageHeader
        eyebrow={nameAndBirth(patient)}
        title="Informativa e consenso"
        back={<button className="btn btn-ghost" onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>}
      />

      {current && (
        <section className="callout callout-neutral">
          <p className="callout-title"><Icon name="fatto" size={20} strokeWidth={2} /> Consenso firmato il {formatDate(current.date)}</p>
          <p className="small">Firmandone uno nuovo, quello vecchio resta nello storico.</p>
        </section>
      )}

      <section className="box">
        <label className="field">
          <span>Titolare del trattamento</span>
          <input className="input" value={ctrl} onChange={(e) => setController(e.target.value)} placeholder="Es. Anna Verdi, igienista dentale" />
        </label>
        <p className="muted small">Se le schede sono dello studio, qui va lo studio. Il testo è un modello: fallo rivedere a chi segue la privacy.</p>
      </section>

      <section className="box">
        <p className="eyebrow">Informativa</p>
        {text.split('\n').map((l, i) => <p key={i} className="small">{l}</p>)}
      </section>

      <section className="box">
        <p className="eyebrow">Consensi</p>
        {(Object.keys(CHOICE_LABEL) as (keyof Choices)[]).map((k) => (
          <label key={k} className="checkbox">
            <input type="checkbox" checked={choices[k]} disabled={k === 'cura'}
              onChange={(e) => setChoices({ ...choices, [k]: e.target.checked } as Choices)} />
            {CHOICE_LABEL[k]}
          </label>
        ))}
      </section>

      <section className="box">
        <p className="eyebrow">Firma</p>
        <label className="field">
          <span>Chi firma</span>
          <input className="input" value={signer} onChange={(e) => setSignerName(e.target.value)} />
        </label>
        <div className="segmented" role="radiogroup" aria-label="In qualità di">
          {SIGNER_ROLES.map((r) => (
            <button key={r} type="button" role="radio" aria-checked={signerRole === r} className={`btn ${signerRole === r ? 'btn-dark' : ''}`} onClick={() => setSignerRole(r)}>
              {r[0].toUpperCase() + r.slice(1)}
            </button>
          ))}
        </div>
        <SignaturePad ref={pad} onChange={setSigned} />
      </section>

      <button className="btn btn-primary btn-block" disabled={busy} onClick={save}>{busy ? 'Salvo…' : 'Salva il consenso firmato'}</button>

      {consents.length > 0 && (
        <section className="box">
          <p className="eyebrow">Storico consensi</p>
          {consents.map((c) => (
            <div key={c.id} className="row-between">
              <span className="small">
                {formatDate(c.date)} · {c.signerName}
                {c.revokedAt ? ` · revocato il ${formatDate(c.revokedAt.slice(0, 10))}` : ''}
                {!c.choices.condivisione ? ' · no condivisione' : ''}
              </span>
              <span className="row" style={{ gap: 4 }}>
                <button className="btn btn-ghost small" aria-label="PDF del consenso" onClick={() =>
                  deliverPdf(buildConsentPdf(c, fullName(patient)), `Consenso-${c.date}.pdf`, 'Consenso privacy')}>
                  <Icon name="pdf" size={18} />
                </button>
                {!c.revokedAt && (
                  <button className="btn btn-ghost small" onClick={async () => {
                    if (!confirm('Il paziente revoca questo consenso?')) return
                    await store.consents.save({ ...c, revokedAt: new Date().toISOString() })
                    toast('Consenso revocato')
                  }}>Revoca</button>
                )}
              </span>
            </div>
          ))}
        </section>
      )}
    </main>
  )
}

export interface SignaturePadHandle {
  /** Firma come JPEG su fondo bianco (data URL), o undefined se vuota. */
  jpeg(): string | undefined
}

function SignaturePad({ ref, onChange }: { ref: React.Ref<SignaturePadHandle>; onChange: (signed: boolean) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawn = useRef(false)
  const reset = () => {
    const c = canvas.current
    if (!c) return
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    c.width = c.clientWidth * ratio
    c.height = c.clientHeight * ratio
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.lineWidth = 2.2 * ratio
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#111'
    drawn.current = false
    onChange(false)
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reset, [])
  useImperativeHandle(ref, () => ({
    jpeg: () => (drawn.current ? canvas.current?.toDataURL('image/jpeg', 0.85) : undefined),
  }))

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const k = e.currentTarget.width / r.width
    return [(e.clientX - r.left) * k, (e.clientY - r.top) * k] as const
  }
  return (
    <div className="stack-sm">
      <canvas
        ref={canvas}
        aria-label="Spazio per la firma"
        style={{ width: '100%', height: 160, border: '1px solid var(--color-border)', borderRadius: 12, touchAction: 'none', background: '#fff' }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          const ctx = e.currentTarget.getContext('2d')!
          const [x, y] = point(e)
          ctx.beginPath()
          ctx.moveTo(x, y)
          ctx.lineTo(x + 0.1, y + 0.1)
          ctx.stroke()
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
          const ctx = e.currentTarget.getContext('2d')!
          const [x, y] = point(e)
          ctx.lineTo(x, y)
          ctx.stroke()
          if (!drawn.current) {
            drawn.current = true
            onChange(true)
          }
        }}
      />
      <div className="row-between">
        <span className="muted small">Firma qui con il dito</span>
        <button type="button" className="btn btn-ghost small" onClick={reset}>Cancella firma</button>
      </div>
    </div>
  )
}
