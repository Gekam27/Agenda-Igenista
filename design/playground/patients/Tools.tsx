import { useState, type FormEvent } from 'react'
import { Dialog, Warning, Indices } from './Common'
import { Files } from './Files'
import {
  dateText,
  format,
  today,
  treatments,
  practices,
  type Booking,
  type Visit,
  type Patient,
} from './data'
import { Icon } from '../oggi/Icon'

const titles = {
  nuovo: 'Nuovo paziente',
  anagrafica: 'Anagrafica',
  visita: 'Nuova visita',
  poltrona: 'In poltrona',
  appuntamenti: 'Appuntamenti',
  foto: 'Foto e documenti',
  sondaggio: 'Sondaggio parodontale',
  indici: 'Indici clinici',
  privacy: 'Consenso e privacy',
  mostra: 'I tuoi progressi',
  altro: 'Altre azioni',
  ai: 'Esporta per la tua AI',
  condividi: 'Condividi la scheda',
}
export type Action = { type: keyof typeof titles; v?: Visit; a?: Booking; form?: boolean }
type Props = {
  patch: (p: Patient) => void
  p: Patient
  items: Patient[]
  action: Action
  open: (action: Action) => void
  close: () => void
  change: (p: Patient, remove?: boolean) => void
}
function Trend({ p }: { p: Patient }) {
  return (
    <>
      {p.visits.length > 6 && <small>Grafici · ultime 6 misurazioni per indice</small>}
      <Indices visits={p.visits} />
      {p.visits.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Visita</th>
              <th>Placca</th>
              <th>Sanguinamento</th>
            </tr>
          </thead>
          <tbody>
            {p.visits.map((v) => (
              <tr key={v.id}>
                <td>{format(v.date)}</td>
                <td>{v.plaqueIndex != null ? v.plaqueIndex + '%' : '—'}</td>
                <td>{v.bleedingIndex != null ? v.bleedingIndex + '%' : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}
function Perio({ p }: { p: Patient }) {
  const [compare, toggle] = useState(false)
  if (p.id !== 'p0') return <p>Nessun sondaggio disponibile.</p>
  return (
    <>
      <h3>10 settembre 2026</h3>
      <p>Profondità in mm · Estratto dimostrativo</p>
      <button type="button" aria-pressed={compare} onClick={() => toggle(!compare)}>
        {compare ? 'Torna alle misure' : 'Confronta con 11 giugno 2026'}
      </button>
      <table>
        <thead>
          <tr>
            <th>Dente</th>
            <th>Vestibolare</th>
            <th>Palatale</th>
          </tr>
        </thead>
        <tbody>
          {['16', '15', '14', '13', '12', '11'].map((tooth, i) => (
            <tr key={tooth}>
              <th>{tooth}</th>
              {[0, 1].map((side) => (
                <td key={side}>
                  {[0, 1, 2]
                    .map((j) => {
                      const val = 2 + ((i * 2 + j + side) % 3)
                      return (
                        <span key={j}>
                          {' '}
                          {val}
                          {compare && ' / ' + (val + ((i + j) % 2))}{' '}
                        </span>
                      )
                    })
                    .reduce<React.ReactNode[]>((r, n, j) => [...r, j ? ' · ' : '', n], [])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <small>Distale · centrale · mesiale{compare && ' — settembre / giugno'}</small>
    </>
  )
}
const profileFields = [
  'firstName',
  'lastName',
  'birthDate',
  'phone',
  'email',
  'taxCode',
  'dentist',
  'orthodontist',
] as const
const labels = [
  'Nome',
  'Cognome',
  'Data di nascita',
  'Telefono',
  'Email',
  'Codice fiscale',
  'Dentista',
  'Ortodontista',
]
export function Tools({ patch, p, items, action, open, close, change }: Props) {
  const { type, a, v, form } = action
  const [error, setError] = useState('')
  const [confirm, ask] = useState(false)
  const [chart, show] = useState(false)

  const [text, write] = useState(v?.notes || '')
  const [confirmed, consent] = useState(false)
  const name = p.firstName + ' ' + p.lastName
  const profile = type === 'nuovo' || type === 'anagrafica'
  const chair = type === 'poltrona'
  const visit = chair || type === 'visita'
  const confirmation = (message: string, commit: () => void) => (
    <div className="confirm">
      <p>{message}</p>
      <button onClick={() => ask(false)}>Indietro</button>
      <button className="danger" onClick={commit}>
        Conferma eliminazione
      </button>
    </div>
  )
  const upcoming = p.appointments
    .filter((x) => x.status === 'Previsto' && x.date >= today)
    .sort((x, y) => (x.date + x.time).localeCompare(y.date + y.time))
  const title = form
    ? a
      ? 'Modifica appuntamento'
      : 'Fissa appuntamento'
    : v
      ? 'Visita del ' + dateText(v.date)
      : titles[type]
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const get = (k: string) => String(data.get(k) ?? '').trim()
    const number = (k: string) => (get(k) ? Number(get(k)) : undefined)
    if (profile) {
      const firstName = get('firstName'),
        lastName = get('lastName')
      if (!firstName || !lastName) return setError('Inserisci nome e cognome.')
      const dup = items.filter(
        (x) =>
          x.id !== p.id &&
          ((get('taxCode') && x.taxCode === get('taxCode').toUpperCase()) ||
            (x.firstName + ' ' + x.lastName).toLowerCase() === (firstName + ' ' + lastName).toLowerCase()),
      )
      if (!p.id && dup.length && !confirmed)
        return setError('Possibile duplicato · ' + dup.map((x) => dateText(x.birthDate)).join(', '))
      change({
        ...p,
        id: p.id || crypto.randomUUID(),
        firstName,
        lastName,
        studioIds: data.getAll('studios').map(String),
        phone: get('phone'),
        email: get('email'),
        taxCode: get('taxCode').toUpperCase(),
        birthDate: get('birthDate'),
        allergies: get('allergies'),
        medicalNotes: get('medicalNotes'),
        dentist: get('dentist'),
        orthodontist: get('orthodontist'),
        recallMonths: number('recallMonths') ?? 0,
        archived: data.has('archive'),
      })
      return
    }
    const base = { date: get('date'), treatment: get('treatment'), studioId: get('studioId') }
    if (visit) {
      const newVisit: Visit = {
        ...base,
        id: v?.id || crypto.randomUUID(),
        notes: text,
        plaqueIndex: number('plaque'),
        bleedingIndex: number('bleeding'),
        nextTime: get('nextTime'),
        nextRecall: get('nextRecall'),
        probing: get('probing'),
      }
      change({
        ...p,
        appointments: p.appointments.map((x) =>
          chair && x.id === get('booking') ? { ...x, status: 'Fatto' } : x,
        ),
        visits: [newVisit, ...p.visits.filter((x) => x !== v)].sort((x, y) => y.date.localeCompare(x.date)),
      })
    } else {
      const next = {
        ...base,
        id: a?.id || crypto.randomUUID(),
        durationMin: Number(get('duration')),
        time: get('time'),
        notes: get('notes'),
        status: get('status') || 'Previsto',
      }
      change({ ...p, appointments: [next, ...p.appointments.filter((x) => x !== a)] })
    }
  }
  const next = upcoming[0]
  if (type === 'mostra')
    return (
      <Dialog title={title} full close={close}>
        <div className="presentation">
          <h1>Ciao {p.firstName}</h1>
          <p>Il percorso delle tue visite</p>
          <Trend p={p} />
          {next && (
            <p>
              Prossimo appuntamento · {format(next.date)} alle {next.time}
            </p>
          )}
        </div>
      </Dialog>
    )
  return (
    <Dialog
      title={title}
      full={chair}
      close={close}
      subject={
        p.id && (
          <div className="subject">
            <strong>{name}</strong> · {dateText(p.birthDate)}
          </div>
        )
      }
    >
      {(visit || form) && <Warning p={p} />}
      {profile && (
        <form
          onSubmit={save}
          onChange={() => {
            consent(false)
            setError('')
          }}
        >
          <div className="fields">
            {profileFields.map((f, i) => (
              <label key={f}>
                {labels[i]}
                <input
                  name={f}
                  max={f === 'birthDate' ? today : undefined}
                  type={['text', 'text', 'date', 'tel', 'email'][i] || 'text'}
                  defaultValue={p[f]}
                  required={i < 2}
                />
              </label>
            ))}
          </div>
          <fieldset>
            <legend>Studi</legend>
            {practices.map((s, i) => (
              <label key={s}>
                <input
                  type="checkbox"
                  name="studios"
                  value={i + 1}
                  defaultChecked={p.studioIds.includes(String(i + 1))}
                />
                {s}
              </label>
            ))}
          </fieldset>
          <label>
            Allergie
            <input name="allergies" defaultValue={p.allergies} />
          </label>
          <label>
            Anamnesi e avvertenze
            <textarea name="medicalNotes" defaultValue={p.medicalNotes} />
          </label>
          <label>
            Richiamo in mesi
            <select name="recallMonths" defaultValue={p.recallMonths}>
              <option value={0}>Impostazione generale</option>
              {[3, 4, 6, 9, 12].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          {p.id && (
            <label className="check">
              <input type="checkbox" name="archive" defaultChecked={p.archived} />
              Archivia mantenendo lo storico
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          {error.startsWith('Possibile') && (
            <label className="check" onChange={(e) => e.stopPropagation()}>
              <input type="checkbox" checked={confirmed} onChange={(e) => consent(e.target.checked)} />
              Ho verificato che si tratta di un’altra persona
            </label>
          )}
          <button className="primary">Salva anagrafica</button>
        </form>
      )}
      {(visit || form) && (
        <form key={a?.id || v?.id || type} onSubmit={save} className={chair ? 'chairform' : ''}>
          {chair && p.visits[0] && (
            <details>
              <summary>Ultima visita · {format(p.visits[0].date)}</summary>
              <p>{p.visits[0].notes}</p>
              {p.visits[0].nextTime && <p>{p.visits[0].nextTime}</p>}
            </details>
          )}
          {chair && (
            <label>
              Appuntamento di oggi
              <select
                name="booking"
                defaultValue=""
                onChange={(e) => {
                  const booking = upcoming.find((x) => x.id === e.target.value)
                  const fields = e.currentTarget.form!.elements
                  if (booking) {
                    for (const key of ['date', 'studioId', 'treatment'] as const)
                      (fields.namedItem(key) as HTMLInputElement).value = booking[key]
                  }
                }}
              >
                <option value="">Senza appuntamento</option>
                {upcoming
                  .filter((x) => x.date === today)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.time} · {x.treatment} · {practices[+x.studioId - 1]}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <div className="fields">
            <label>
              Data
              <input name="date" type="date" required defaultValue={a?.date || v?.date || today} />
            </label>
            <label>
              Studio
              <select name="studioId" defaultValue={a?.studioId || v?.studioId || p.studioIds[0]}>
                {practices.map((s, i) => (
                  <option value={i + 1} key={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Seduta
            <select name="treatment" defaultValue={v?.treatment || a?.treatment || next?.treatment}>
              {treatments.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          {visit ? (
            <>
              <label>
                Note cliniche
                <textarea
                  rows={chair ? 6 : 4}
                  placeholder="Solo dati di fantasia"
                  value={text}
                  onChange={(e) => write(e.target.value)}
                />
              </label>
              {chair && (
                <div className="templates">
                  {['Igiene professionale', 'Controllo domiciliare'].map((t) => (
                    <button key={t} type="button" onClick={() => write([text, t].filter(Boolean).join('\n'))}>
                      + {t}
                    </button>
                  ))}
                </div>
              )}
              <div className="fields">
                <label>
                  Placca (%)
                  <input type="number" name="plaque" min="0" max="100" defaultValue={v?.plaqueIndex} />
                </label>
                <label>
                  Sanguinamento (%)
                  <input type="number" name="bleeding" min="0" max="100" defaultValue={v?.bleedingIndex} />
                </label>
              </div>
              <label>
                Sondaggio · note
                <input name="probing" defaultValue={v?.probing} />
              </label>
              <button type="button" aria-expanded={chart} onClick={() => show(!chart)}>
                Consulta ultimo sondaggio <Icon name="down" size={16} />
              </button>
              {chart && (
                <section>
                  <Perio p={p} />
                </section>
              )}
              <label>
                Per la prossima volta
                <textarea name="nextTime" defaultValue={v?.nextTime} />
              </label>
              <label>
                Prossimo richiamo
                <input type="month" name="nextRecall" defaultValue={v?.nextRecall} />
              </label>
            </>
          ) : (
            <>
              <div className="fields">
                <label>
                  Ora
                  <input required type="time" step={300} name="time" defaultValue={a?.time || '09:00'} />
                </label>
                <label>
                  Durata (min)
                  <input
                    required
                    type="number"
                    name="duration"
                    min={5}
                    max={480}
                    step={5}
                    defaultValue={a?.durationMin || 60}
                  />
                </label>
              </div>
              {a && (
                <label>
                  Stato
                  <select name="status" defaultValue={a.status}>
                    {['Previsto', 'Fatto', 'Annullato', 'Non presentato'].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Note
                <textarea name="notes" defaultValue={a?.notes} />
              </label>
              <small>Simulazione della singola cartella. Disponibilità degli studi non verificata.</small>
            </>
          )}
          <div className={chair ? 'savebar' : ''}>
            <button className={chair ? 'primary conclude' : 'primary'}>
              {visit ? (chair ? 'Concludi e salva' : 'Salva visita') : 'Salva appuntamento'}
            </button>
          </div>
          {(v || a) && (
            <button type="button" className="danger" onClick={() => ask(true)}>
              Elimina
            </button>
          )}
        </form>
      )}
      {confirm &&
        (a || v) &&
        confirmation('Eliminare questa voce dal prototipo?', () =>
          change({
            ...p,
            appointments: p.appointments.filter((x) => x !== a),
            visits: p.visits.filter((x) => x !== v),
          }),
        )}
      {type === 'appuntamenti' && !form && (
        <>
          <button className="primary" onClick={() => open({ type, form: true })}>
            Fissa appuntamento
          </button>
          {['In programma', 'Passati e annullati'].map((h, i) => {
            const list = i
              ? p.appointments
                  .filter((x) => !upcoming.includes(x))
                  .sort((x, y) => y.date.localeCompare(x.date))
              : upcoming
            return (
              <section key={h}>
                <h3>{h}</h3>
                {!list.length && <p>Nessun appuntamento</p>}
                {list.map((x) => (
                  <button key={x.id} className="link" onClick={() => open({ type, form: true, a: x })}>
                    <span>
                      {format(x.date)} · {x.time}
                      <small>
                        {x.treatment} · {practices[+x.studioId - 1]} · {x.status}
                      </small>
                    </span>
                    <Icon name="right" />
                  </button>
                ))}
              </section>
            )
          })}
        </>
      )}
      {type === 'foto' && <Files p={p} update={patch} />}
      {type === 'sondaggio' && <Perio p={p} />}
      {type === 'indici' && <Trend p={p} />}
      {type === 'altro' &&
        (
          ['anagrafica', 'appuntamenti', 'foto', 'sondaggio', 'indici', 'privacy', 'condividi', 'ai'] as const
        ).map((t) => (
          <button className="link" key={t} onClick={() => open({ type: t })}>
            {titles[t]}
            <Icon name="right" />
          </button>
        ))}
      {type === 'privacy' && (
        <>
          <h3>Consenso</h3>
          <p>{p.consent ? 'Registrato nella simulazione' : 'Non registrato'}</p>
          <button onClick={() => change({ ...p, consent: !p.consent })}>
            {p.consent ? 'Simula revoca' : 'Simula registrazione'}
          </button>
          <button className="link" onClick={() => open({ type: 'condividi' })}>
            Condividi la scheda <Icon name="right" />
          </button>
          <button className="danger" onClick={() => ask(true)}>
            Elimina definitivamente il paziente
          </button>
          {confirm &&
            confirmation('Rimuovere la persona e lo storico dalla simulazione?', () => change(p, true))}
        </>
      )}
      {type === 'condividi' && (
        <>
          <h3>Anteprima · Nessun invio</h3>
          <p>
            {p.visits.length} visite · {p.files.length} immagini
          </p>
          <p>PDF e trasferimento della scheda sono disattivati nel laboratorio.</p>
        </>
      )}
      {type === 'ai' && (
        <>
          <h3>Anteprima locale</h3>
          <p>Verifica il testo prima di condividerlo. Nessun dato viene inviato.</p>
          {p.visits.slice(0, 4).map((x) => (
            <p key={x.id}>
              {format(x.date)} · {x.treatment}
            </p>
          ))}
        </>
      )}
      <small className="demo">
        Laboratorio · Solo dati di fantasia. Le modifiche si perdono ricaricando.
      </small>
    </Dialog>
  )
}
