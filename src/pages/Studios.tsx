import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { store } from '../data'
import type { Studio, TreatmentType } from '../data/types'
import { weekdayName } from '../domain/dates'
import { Empty, PageHeader, Sheet, useToast } from '../ui/Feedback'
import { useAsyncAction, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { StudioBadge, StudioChip, studioHex, studioMark, studioVars } from '../ui/studio'
import { STUDIO_PALETTE, distance } from '../ui/color'
import { NativeDateTime } from '../ui/NativeDateTime'
import { StudioPayEditor } from './StudioPayEditor'

const WEEK = [1, 2, 3, 4, 5, 6, 0]

export function StudioList() {
  const { data: studios } = useQuery(() => store.studios.list({ includeArchived: true }), [])
  const { data: counts } = useQuery(async () => {
    const ps = await store.patients.list()
    const m = new Map<string, number>()
    for (const p of ps) for (const s of p.studioIds) m.set(s, (m.get(s) ?? 0) + 1)
    return m
  }, [])
  const navigate = useNavigate()
  return (
    <main className="page">
      <PageHeader
        back={<button className="btn btn-ghost" onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>}
        title="Studi"
        action={<Link className="btn btn-primary" to="/studi/nuovo"><Icon name="plus" size={18} /> Nuovo</Link>}
      />
      {studios?.length === 0 && <Empty><p>Aggiungi gli studi in cui lavori.</p></Empty>}
      <div className="stack" style={{ gap: 10 }}>
        {studios?.map((s) => (
          <Link key={s.id} to={`/studi/${s.id}`} className="card" style={{ alignItems: 'center', opacity: s.archived ? 0.55 : 1, background: studioVars(s).soft }}>
            <StudioBadge studio={s} size={32} />
            <div className="grow stack-sm" style={{ gap: 2 }}>
              <p className="strong">{s.name}{s.archived ? ' (archiviato)' : ''}</p>
              <p className="muted">{s.weekdays.length ? WEEK.filter((d) => s.weekdays.includes(d)).map((d) => weekdayName(d)).join(', ') : 'Nessun giorno fisso'}{s.startTime ? ` · ${s.startTime}–${s.endTime ?? ''}` : ''}</p>
              {s.address && <p className="muted">{s.address}</p>}
            </div>
            <p className="muted">{counts?.get(s.id) ?? 0} paz.</p>
          </Link>
        ))}
      </div>
    </main>
  )
}

export function StudioForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { data: existing } = useQuery(async () => (id ? (await store.studios.get(id)) ?? null : null), [id])
  const { data: all } = useQuery(() => store.studios.list({ includeArchived: true }), [])
  const [form, setForm] = useState<Partial<Studio>>()
  useEffect(() => {
    if (form || existing === undefined || !all) return
    const used = all.filter((s) => !s.archived).map((s) => studioHex(s))
    const free = STUDIO_PALETTE.find((c) => used.every((u) => distance(u, c.hex) > 12))
    setForm(existing ?? { name: `Studio ${all.length + 1}`, color: free?.hex ?? STUDIO_PALETTE[0].hex, weekdays: [] })
  }, [existing, all, form])

  const save = useAsyncAction(async () => {
    if (!form?.name?.trim()) throw new Error('Dai un nome allo studio.')
    const saved = await store.studios.save({
      ...(form as Studio),
      name: form.name.trim(),
      address: form.address?.trim() || undefined,
      secretaryContact: form.secretaryContact?.trim() || undefined,
      startTime: form.startTime || undefined,
      endTime: form.endTime || undefined,
    })
    toast(id ? 'Studio aggiornato' : 'Studio aggiunto')
    if (id) navigate(-1)
    else navigate('/studi', { replace: true })
    return saved
  })

  if (!form) return <main className="page" aria-busy="true" />
  const upd = (p: Partial<Studio>) => setForm((f) => ({ ...f, ...p }))
  return (
    <main className="page">
      <PageHeader back={<button className="btn btn-ghost" onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>} title={id ? 'Modifica studio' : 'Nuovo studio'} />
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <label className="field">
          <span>Nome</span>
          <input className="input" value={form.name ?? ''} onChange={(e) => upd({ name: e.target.value })} required />
        </label>
        <label className="field">
          <span>Indirizzo</span>
          <input className="input" value={form.address ?? ''} onChange={(e) => upd({ address: e.target.value })} placeholder="Via Roma 12, Milano" />
        </label>
        <ColorPicker
          value={form.color}
          name={form.name || 'Studio'}
          others={(all ?? []).filter((s) => s.id !== id && !s.archived)}
          onChange={(color) => upd({ color })}
        />
        <div className="field">
          <span>Giorni fissi</span>
          <div className="segmented">
            {WEEK.map((d) => {
              const on = form.weekdays?.includes(d)
              return (
                <button key={d} type="button" className={`btn ${on ? 'btn-dark' : ''}`} aria-pressed={on}
                  onClick={() => upd({ weekdays: on ? form.weekdays!.filter((x) => x !== d) : [...(form.weekdays ?? []), d] })}>
                  {weekdayName(d).slice(0, 3)}
                </button>
              )
            })}
          </div>
        </div>
        <div className="grid-2">
          <label className="field">
            <span>Dalle</span>
            <NativeDateTime className="input" type="time" value={form.startTime ?? ''} onChange={(e) => upd({ startTime: e.target.value })} />
          </label>
          <label className="field">
            <span>Alle</span>
            <NativeDateTime className="input" type="time" value={form.endTime ?? ''} onChange={(e) => upd({ endTime: e.target.value })} />
          </label>
        </div>
        <label className="field">
          <span>Contatto della segreteria</span>
          <input className="input" value={form.secretaryContact ?? ''} onChange={(e) => upd({ secretaryContact: e.target.value })} placeholder="Nome e telefono" />
        </label>
        <StudioPayEditor value={form.pay} onChange={(pay) => upd({ pay })} />
        {id && (
          <label className="checkbox">
            <input type="checkbox" checked={!!form.archived} onChange={(e) => upd({ archived: e.target.checked })} />
            Non lavoro più qui (archivia, lo storico resta)
          </label>
        )}
        {save.error && <p role="alert" className="error-text">{save.error}</p>}
        <div className="form-actions">
          <button className="btn btn-primary" disabled={save.busy}>Salva</button>
        </div>
      </form>
    </main>
  )
}

/**
 * Scelta del colore dello studio: 16 tinte pronte oppure qualunque colore col
 * selettore del telefono. L'anteprima mostra badge e chip in chiaro e in scuro,
 * già corretti per il contrasto; avvisa se il colore somiglia a quello di un altro studio.
 */
function ColorPicker({ value, name, others, onChange }: { value?: string; name: string; others: Studio[]; onChange: (c: string) => void }) {
  const hex = studioHex({ color: value ?? '' })
  const inPalette = STUDIO_PALETTE.some((c) => c.hex.toLowerCase() === hex.toLowerCase())
  const similar = others.find((o) => distance(studioHex(o), hex) < 10)
  const preview = { name, color: hex }
  return (
    <div className="field">
      <span>Colore</span>
      <div className="swatches" role="radiogroup" aria-label="Colore dello studio">
        {STUDIO_PALETTE.map((c) => {
          const on = c.hex.toLowerCase() === hex.toLowerCase()
          const taken = others.find((o) => studioHex(o).toLowerCase() === c.hex.toLowerCase())
          return (
            <button
              key={c.hex}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`${c.name}${taken ? ` (usato da ${taken.name})` : ''}`}
              title={c.name}
              className={`swatch${on ? ' on' : ''}${taken ? ' taken' : ''}`}
              style={{ background: c.hex }}
              onClick={() => onChange(c.hex)}
            >
              {on ? <Icon name="fatto" size={16} strokeWidth={2.5} /> : taken ? <span className="swatch-mark">{studioMark(taken)}</span> : null}
            </button>
          )
        })}
      </div>
      <label className={`swatch-custom${!inPalette ? ' on' : ''}`}>
        <span className="swatch" style={{ background: hex }} aria-hidden="true" />
        <span className="grow">
          <span className="strong">Su misura</span>
          <span className="muted small"> · qualsiasi tinta</span>
        </span>
        <span className="muted small num">{hex.toUpperCase()}</span>
        <input type="color" value={hex.toLowerCase()} onChange={(e) => onChange(e.target.value.toUpperCase())} aria-label="Scegli un colore su misura" />
      </label>
      <div className="swatch-preview">
        <div style={{ colorScheme: 'light', background: '#F5F3EE', color: '#1B1F27' }}>
          <StudioChip studio={preview} />
        </div>
        <div style={{ colorScheme: 'dark', background: '#121417', color: '#EDEBE6' }}>
          <StudioChip studio={preview} />
        </div>
      </div>
      <p className="muted small">
        {similar
          ? `Somiglia molto al colore di ${similar.name}: in agenda potresti confonderli.`
          : 'Testo e numero vengono schiariti o scuriti quanto serve per restare leggibili, di giorno e di notte.'}
      </p>
    </div>
  )
}

export function TreatmentList() {
  const { data: list } = useQuery(() => store.treatmentTypes.list({ includeArchived: true }), [])
  const [edit, setEdit] = useState<Partial<TreatmentType>>()
  const navigate = useNavigate()
  const toast = useToast()
  const save = useAsyncAction(async () => {
    if (!edit?.name?.trim()) throw new Error('Serve un nome.')
    await store.treatmentTypes.save({
      ...(edit as TreatmentType),
      name: edit.name.trim(),
      durationMin: Number(edit.durationMin) || 30,
      prepare: edit.prepare?.trim() || undefined,
      color: edit.color ?? 'neutral',
    })
    toast('Tipo di seduta salvato')
    setEdit(undefined)
  })
  return (
    <main className="page">
      <PageHeader
        back={<button className="btn btn-ghost" onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>}
        title="Tipi di seduta"
        action={<button className="btn btn-primary" onClick={() => setEdit({ durationMin: 40 })}><Icon name="plus" size={18} /> Nuovo</button>}
      />
      <p className="soft">La durata è quella proposta per i nuovi appuntamenti. “Cosa preparare” finisce nel giornale del giorno.</p>
      <div className="stack" style={{ gap: 8 }}>
        {list?.map((t) => (
          <button key={t.id} type="button" className="card" style={{ textAlign: 'left', cursor: 'pointer', opacity: t.archived ? 0.55 : 1 }} onClick={() => setEdit(t)}>
            <div className="grow stack-sm" style={{ gap: 2 }}>
              <p className="strong">{t.name}</p>
              <p className="muted">{t.durationMin} min{t.prepare ? ` · ${t.prepare}` : ''}</p>
            </div>
          </button>
        ))}
      </div>
      {edit && (
        <Sheet title={edit.id ? 'Modifica tipo di seduta' : 'Nuovo tipo di seduta'} onClose={() => setEdit(undefined)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run() }}>
            <label className="field">
              <span>Nome</span>
              <input className="input" value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus required />
            </label>
            <label className="field">
              <span>Durata (min)</span>
              <input className="input" type="number" min={5} step={5} value={edit.durationMin ?? ''} onChange={(e) => setEdit({ ...edit, durationMin: Number(e.target.value) })} />
            </label>
            <label className="field">
              <span>Cosa preparare</span>
              <textarea className="input" value={edit.prepare ?? ''} onChange={(e) => setEdit({ ...edit, prepare: e.target.value })} placeholder="Es. sonda parodontale e cartella sondaggio" />
            </label>
            {edit.id && (
              <label className="checkbox">
                <input type="checkbox" checked={!!edit.archived} onChange={(e) => setEdit({ ...edit, archived: e.target.checked })} />
                Non lo uso più (archivia)
              </label>
            )}
            {save.error && <p role="alert" className="error-text">{save.error}</p>}
            <div className="form-actions"><button className="btn btn-primary" disabled={save.busy}>Salva</button></div>
          </form>
        </Sheet>
      )}
    </main>
  )
}
