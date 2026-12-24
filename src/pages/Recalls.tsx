import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { store } from '../data'
import type { Appointment, RecallContactStatus, Studio, TreatmentType } from '../data/types'
import { addDays, capitalize, displayTime, formatMonth, formatShort, startOfWeek, today, weekdayOf, weekdayShort } from '../domain/dates'
import { DEFAULT_SLOT_MIN, STUDIO_DAYS_HORIZON, studioDays, studioDaysText, type StudioDay } from '../domain/recallDays'
import {
  DEFAULT_RECALL_MESSAGE,
  buildRecallList,
  contactedDay,
  fillRecallMessage,
  setRecallContact,
  telLink,
  whatsappLink,
  type RecallItem,
  type RecallState,
} from '../domain/recalls'
import { remindersBlocked } from '../domain/informativa'
import { Avatar } from '../ui/Avatar'
import { Empty, PageHeader, Sheet, useToast } from '../ui/Feedback'
import { errorMessage, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { StudioBadge } from '../ui/studio'

/** Fumetto per WhatsApp (non c'è nel set del design system). */
function ChatIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>
      <path d="M4.5 19.5l1.2-3.6A7.8 7.8 0 1 1 8.6 18.6z" />
      <path d="M9 10.5h6M9 13.5h4" />
    </svg>
  )
}

const SECTIONS: { state: RecallState; title: string; empty: string }[] = [
  { state: 'da_contattare', title: 'Da contattare', empty: 'Nessuno da contattare: ottimo lavoro.' },
  { state: 'contattato', title: 'Contattati, in attesa di risposta', empty: '' },
  { state: 'prenotato', title: 'Prenotati', empty: '' },
]

export function Recalls() {
  const [params, setParams] = useSearchParams()
  const studioId = params.get('studio') ?? ''
  const date = today()
  const { data: studios } = useQuery(() => store.studios.list(), [])
  const { data: settings } = useQuery(() => store.settings.get(), [])
  const { data: list } = useQuery(() => buildRecallList(store, date, { studioId: studioId || undefined }), [date, studioId])
  const { data: upcoming } = useQuery(() => store.appointments.range(addDays(date, 1), addDays(date, STUDIO_DAYS_HORIZON)), [date])
  const { data: treatments } = useQuery(() => store.treatmentTypes.list({ includeArchived: true }), [])
  const toContact = (list ?? []).filter((x) => x.state !== 'prenotato').map((x) => x.patient.id)
  // Finché la risposta di un paziente non si sa (undefined) non si propone di contattarlo.
  const { data: contacts } = useQuery(async () => {
    const read = async (id: string): Promise<[string, Contact]> => {
      try {
        return [id, remindersBlocked(await store.consents.byPatient(id)) ? 'no' : 'si']
      } catch {
        return [id, 'illeggibile'] // riguarda solo lui, non tutto l'elenco
      }
    }
    return new Map(await Promise.all(toContact.map(read)))
  }, [toContact.join()])
  const [open, setOpen] = useState<RecallItem>()
  const [showDone, setShowDone] = useState(false)

  // Il no arrivato a messaggio aperto lo chiude davvero: un sì firmato dopo non lo riapre.
  if (open && contacts && contacts.get(open.patient.id) !== 'si') setOpen(undefined)
  if (!list || !studios || !settings || !upcoming || !treatments) return <main className="page" aria-busy="true" />
  const sMap = new Map(studios.map((s) => [s.id, s]))
  const count = (st: RecallState) => list.filter((x) => x.state === st).length
  const template = settings.recallMessage || DEFAULT_RECALL_MESSAGE
  const tMap = new Map(treatments.map((t) => [t.id, t]))
  const known = new Map<string, StudioDay[]>()
  const daysFor = (x: RecallItem) => suggestedDays(x, studioOf(x, sMap, studioId), upcoming, tMap, date, known)

  return (
    <main className="page">
      <PageHeader
        eyebrow={`Settimana del ${formatShort(startOfWeek(date))}`}
        title="Richiami"
        back={<Link className="btn btn-ghost" to="/recap"><Icon name="back" size={18} /> Recap</Link>}
      />
      <p className="soft">
        Chi ha l’igiene in scadenza entro le prossime 4 settimane o già scaduta, e non ha ancora un appuntamento.
      </p>

      {studios.length > 1 && (
        <div className="segmented studio-filter" role="group" aria-label="Filtra per studio">
          <button type="button" aria-pressed={!studioId} className={`btn ${!studioId ? 'btn-dark' : ''}`} onClick={() => setParams({}, { replace: true })}>Tutti</button>
          {studios.map((s) => (
            <button key={s.id} type="button" aria-pressed={studioId === s.id} className={`btn ${studioId === s.id ? 'btn-dark' : ''}`} onClick={() => setParams({ studio: s.id }, { replace: true })}>
              <StudioBadge studio={s} /> {s.name}
            </button>
          ))}
        </div>
      )}

      <div className="grid-2" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <div className="box" style={{ gap: 2 }}><p className="big-number" style={{ fontSize: 34 }}>{count('da_contattare')}</p><p className="muted small">da sentire</p></div>
        <div className="box" style={{ gap: 2 }}><p className="big-number" style={{ fontSize: 34 }}>{count('contattato')}</p><p className="muted small">contattati</p></div>
        <div className="box" style={{ gap: 2 }}><p className="big-number" style={{ fontSize: 34 }}>{count('prenotato')}</p><p className="muted small">prenotati</p></div>
      </div>

      {list.length === 0 ? (
        <Empty><p>Nessun richiamo in scadenza{studioId ? ' in questo studio' : ''}.</p></Empty>
      ) : (
        SECTIONS.map(({ state, title, empty }) => {
          const items = list.filter((x) => x.state === state)
          if (state === 'prenotato' && items.length && !showDone) {
            return (
              <button key={state} type="button" className="btn btn-block" onClick={() => setShowDone(true)}>
                {items.length === 1 ? 'Mostra il paziente già prenotato' : `Mostra i ${items.length} già prenotati`}
              </button>
            )
          }
          if (!items.length && !empty) return null
          return (
            <section key={state} className="stack" style={{ gap: 8 }} aria-label={title}>
              <p className="eyebrow">{title} ({items.length})</p>
              {!items.length && <p className="muted">{empty}</p>}
              {items.map((x) => (
                <RecallCard key={x.patient.id} item={x} studios={sMap} studio={studioOf(x, sMap, studioId)} days={daysFor(x)} contact={contacts?.get(x.patient.id)} onMessage={() => setOpen(x)} />
              ))}
            </section>
          )
        })
      )}

      <p className="muted small">
        L’intervallo si cambia nella scheda di ogni paziente (predefinito: {settings.recallMonthsDefault || 6} mesi, in{' '}
        <Link to="/impostazioni#richiami" style={{ textDecoration: 'underline' }}>Impostazioni</Link>). Se nell’ultima seduta hai indicato il prossimo richiamo, vale quello.
      </p>

      {open && contacts?.get(open.patient.id) === 'si' && (
        <MessageSheet
          item={open}
          studio={studioOf(open, sMap, studioId)}
          template={template}
          days={daysFor(open)}
          onClose={() => setOpen(undefined)}
        />
      )}
    </main>
  )
}

/** Lo studio del filtro, altrimenti quello dell'ultima seduta, altrimenti il primo in cui è seguito. */
function studioOf({ patient: p, lastVisit }: RecallItem, sMap: Map<string, Studio>, preferred?: string): Studio | undefined {
  if (preferred && p.studioIds.includes(preferred)) return sMap.get(preferred)
  if (lastVisit.studioId && p.studioIds.includes(lastVisit.studioId) && sMap.has(lastVisit.studioId)) return sMap.get(lastVisit.studioId)
  return p.studioIds.map((id) => sMap.get(id)).find(Boolean)
}

/** Giorni da proporre: quelli in cui sei già nello studio del paziente, con posto per la sua seduta. */
function suggestedDays(
  x: RecallItem,
  studio: Studio | undefined,
  upcoming: Appointment[],
  treatments: Map<string, TreatmentType>,
  date: string,
  /** Stesso studio e stessa durata danno gli stessi giorni: si calcolano una volta per elenco. */
  known: Map<string, StudioDay[]>,
): StudioDay[] {
  if (!studio || x.state === 'prenotato') return []
  const slotMin = treatments.get(x.lastVisit.treatmentTypeId ?? '')?.durationMin ?? DEFAULT_SLOT_MIN
  const key = `${studio.id}:${slotMin}`
  const days = known.get(key) ?? studioDays(studio, upcoming, date, { slotMin })
  known.set(key, days)
  return days
}

const dayLabel = (d: StudioDay) => `${weekdayShort(weekdayOf(d.date))} ${formatShort(d.date)}${d.time ? ` · ${displayTime(d.time)}` : ''}`

/** Si può mandare un promemoria? `no` = negato o revocato; `illeggibile` = il consenso non si apre. */
type Contact = 'si' | 'no' | 'illeggibile'

function RecallCard({
  item: x,
  studios,
  studio,
  days,
  contact,
  onMessage,
}: {
  item: RecallItem
  studios: Map<string, Studio>
  studio?: Studio
  days: StudioDay[]
  contact?: Contact
  onMessage: () => void
}) {
  const toast = useToast()
  const p = x.patient
  const tel = contact === 'si' ? telLink(p.phone) : undefined
  const canWa = contact === 'si' && !!whatsappLink(p.phone, '')
  const mark = async (status: RecallContactStatus | undefined, msg: string) => {
    try {
      await setRecallContact(store, p.id, x.due, status)
      toast(msg)
    } catch (e) {
      toast(errorMessage(e))
    }
  }
  return (
    <div className="card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
      <Link to={`/pazienti/${p.id}`} className="row" style={{ color: 'var(--color-text)' }}>
        <Avatar patient={p} />
        <div className="grow stack-sm" style={{ gap: 2, minWidth: 0 }}>
          <p className="strong truncate">{p.lastName} {p.firstName}</p>
          <p className="small" style={{ color: x.overdue && x.state === 'da_contattare' ? 'var(--color-danger-text)' : 'var(--color-text-muted)' }}>
            {x.overdue ? 'Scaduto' : 'Scade'} a {formatMonth(x.due)} · ultima seduta {formatShort(x.lastVisit.date)}
          </p>
        </div>
        <div className="row" style={{ gap: 4 }}>
          {p.studioIds.map((id) => studios.get(id)).filter(Boolean).map((s) => <StudioBadge key={s!.id} studio={s!} />)}
        </div>
      </Link>

      {x.state === 'prenotato' && x.nextAppointment ? (
        <Link to={`/appuntamento/${x.nextAppointment.id}`} className="chip" style={{ alignSelf: 'flex-start' }}>
          <Icon name="agenda" size={16} /> {capitalize(formatShort(x.nextAppointment.date))} alle {x.nextAppointment.time}
        </Link>
      ) : (
        <>
          {x.state === 'contattato' && x.contactedAt && (
            <p className="small muted">Contattato il {formatShort(contactedDay(x.contactedAt))}</p>
          )}
          {days.length > 0 && studio && (
            <div className="stack-sm" style={{ gap: 6 }}>
              <p className="small muted">Sei già {studio.name.toLowerCase().startsWith('studio') ? 'allo' : 'a'} {studio.name}:</p>
              <div className="row wrap" style={{ gap: 6 }}>
                {days.map((d) => (
                  <Link
                    key={d.date}
                    className="chip"
                    to={`/appuntamento/nuovo?patient=${p.id}&studio=${studio.id}&date=${d.date}${d.time ? `&time=${d.time}` : ''}`}
                    aria-label={`Fissa ${dayLabel(d)}`}
                  >
                    <Icon name="agenda" size={14} /> {dayLabel(d)}
                  </Link>
                ))}
              </div>
            </div>
          )}
          {contact === 'no' && (
            <p className="small muted">
              Non vuole promemoria dei richiami: telefonata e WhatsApp sono bloccati. Puoi fissare il prossimo appuntamento in studio.{' '}
              <Link to={`/pazienti/${p.id}/consenso`} style={{ textDecoration: 'underline' }}>Consenso</Link>
            </p>
          )}
          {contact === 'illeggibile' && <p className="small muted">Il suo consenso non si riesce a leggere su questo dispositivo: telefonata e WhatsApp restano bloccati.</p>}
          {p.phone && contact === 'si' && !tel && <p className="small muted">Il telefono in scheda non si riconosce (forse sono due numeri). <Link to={`/pazienti/${p.id}/modifica`}>Controllalo</Link></p>}
          {!p.phone && <p className="small muted">Nessun telefono in scheda. <Link to={`/pazienti/${p.id}/modifica`}>Aggiungilo</Link></p>}
          <div className="row wrap" style={{ gap: 8 }}>
            {tel && (
              <a className="btn" href={tel} onClick={() => x.state === 'da_contattare' && void setRecallContact(store, p.id, x.due, 'contattato').catch((e) => toast(errorMessage(e)))}>
                <Icon name="phone" size={18} /> Chiama
              </a>
            )}
            {canWa && (
              <button type="button" className="btn" onClick={onMessage}>
                <ChatIcon /> WhatsApp
              </button>
            )}
            <Link className="btn btn-dark" to={`/appuntamento/nuovo?patient=${p.id}${studio ? `&studio=${studio.id}` : ''}`}>
              <Icon name="plus" size={18} /> Fissa
            </Link>
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            {x.state === 'da_contattare' ? (
              <button type="button" className="btn btn-ghost small" onClick={() => mark('contattato', 'Segnato come contattato')}>
                <Icon name="check" size={16} /> Segna contattato
              </button>
            ) : (
              <button type="button" className="btn btn-ghost small" onClick={() => mark(undefined, 'Tornato tra i da contattare')}>
                Annulla “contattato”
              </button>
            )}
            {x.state !== 'prenotato' && (
              <button type="button" className="btn btn-ghost small" onClick={() => mark('prenotato', 'Segnato come prenotato')}>
                <Icon name="agenda" size={16} /> Prenotato altrove
              </button>
            )}
          </div>
        </>
      )}
      {x.state === 'prenotato' && !x.nextAppointment && (
        <button type="button" className="btn btn-ghost small" style={{ alignSelf: 'flex-start' }} onClick={() => mark(undefined, 'Tornato tra i da contattare')}>
          Annulla “prenotato”
        </button>
      )}
    </div>
  )
}

function MessageSheet({
  item,
  studio,
  template,
  days,
  onClose,
}: {
  item: RecallItem
  studio?: Studio
  template: string
  days: StudioDay[]
  onClose: () => void
}) {
  const p = item.patient
  const [text, setText] = useState(() =>
    fillRecallMessage(template, {
      firstName: p.firstName,
      lastName: p.lastName,
      studio: studio?.name,
      months: item.monthsSince,
      days: studioDaysText(days) || undefined,
    }),
  )
  const toast = useToast()
  const href = whatsappLink(p.phone, text)
  return (
    <Sheet title={`Messaggio a ${p.firstName}`} onClose={onClose}>
      <label className="field">
        <span>Testo (puoi modificarlo prima di inviare)</span>
        <textarea className="input" rows={6} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {days.length > 0 && (
        <p className="small muted">Ho proposto i prossimi giorni in cui sei già lì e hai posto ({days.map(dayLabel).join(', ')}).</p>
      )}
      <p className="small muted">Si apre WhatsApp con il testo pronto: l’invio lo fai tu da lì.</p>
      {href && (
        <a
          className="btn btn-primary btn-block"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => {
            if (item.state === 'da_contattare') void setRecallContact(store, p.id, item.due, 'contattato').catch((e) => toast(errorMessage(e)))
            onClose()
          }}
        >
          <ChatIcon /> Apri WhatsApp
        </a>
      )}
    </Sheet>
  )
}
