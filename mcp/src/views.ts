/**
 * Viste in sola lettura sui dati decifrati, scritte come testo per l'AI.
 * Tutto ciò che esce passa da `Privacy` (codici al posto dei nomi, note pulite).
 * Riusa la logica dell'app (src/domain) per richiami, sondaggio e preparazione.
 */
import type { Appointment, ISODate, Patient, Visit } from '../../src/data/types'
import { addDays, ageAt, formatDate, formatLong, formatMonth, startOfWeek, today } from '../../src/domain/dates'
import { buildPrepare } from '../../src/domain/giornale'
import { comparePerio, hasPerioData, perioSummary } from '../../src/domain/perio'
import { remindersBlocked } from '../../src/domain/informativa'
import { DEFAULT_RECALL_MONTHS, RECALL_LOOKAHEAD_DAYS, addMonths, lastSession, recallDue, recallMonthsFor, recallState, type LastSession } from '../../src/domain/recalls'
import { notesAsText } from '../../src/domain/tidyNotes'
import type { Dataset } from './backup'
import { Privacy, patientCode } from './privacy'

const STATUS: Record<Appointment['status'], string> = {
  previsto: 'previsto',
  fatto: 'fatto',
  annullato: 'annullato',
  non_presentato: 'non presentato',
}

export class Views {
  private d: Dataset
  private p: Privacy
  private now: () => ISODate
  private patients = new Map<string, Patient>()
  private studios = new Map<string, string>()
  private treatments = new Map<string, Dataset['treatmentTypes'][number]>()
  private visitsByPatient = new Map<string, Visit[]>()

  /** true se i dati vengono dalla sincronizzazione (aggiornati), false se da un backup. */
  live = false

  constructor(d: Dataset, now: () => ISODate = () => today()) {
    this.d = d
    this.p = new Privacy(d.patients)
    this.now = now
    for (const p of d.patients) this.patients.set(p.id, p)
    for (const s of d.studios) this.studios.set(s.id, s.name)
    for (const t of d.treatmentTypes) this.treatments.set(t.id, t)
    for (const v of d.visits) {
      const list = this.visitsByPatient.get(v.patientId) ?? []
      list.push(v)
      this.visitsByPatient.set(v.patientId, list)
    }
    // Sedute dalla più recente.
    for (const list of this.visitsByPatient.values()) list.sort((a, b) => b.date.localeCompare(a.date))
  }

  get privacy(): Privacy {
    return this.p
  }

  // ---------- utilità ----------

  /** "oggi", "domani", "ieri", "lunedì"… oppure 'YYYY-MM-DD'. */
  resolveDate(input: string | undefined): ISODate {
    const t = this.now()
    const s = (input ?? 'oggi').trim().toLowerCase()
    if (!s || s === 'oggi') return t
    if (s === 'domani') return addDays(t, 1)
    if (s === 'dopodomani') return addDays(t, 2)
    if (s === 'ieri') return addDays(t, -1)
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
    const m = s.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/)
    if (m) {
      const y = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : t.slice(0, 4)
      return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
    }
    throw new Error(`Data non riconosciuta: "${input}". Usa oggi, domani, ieri, AAAA-MM-GG o GG/MM/AAAA.`)
  }

  private noReminders(patientId: string) {
    const no = remindersBlocked(this.d.consents.filter((c) => c.patientId === patientId))
    return no ? ' · NON VUOLE PROMEMORIA: non proporre messaggi o telefonate' : ''
  }

  private studio(id?: string) {
    return (id && this.studios.get(id)) || 'studio non indicato'
  }

  private treatment(id?: string) {
    return (id && this.treatments.get(id)?.name) || 'seduta'
  }

  private age(p: Patient, at: ISODate): string {
    return p.birthDate ? `${ageAt(p.birthDate, at)} anni` : 'età non indicata'
  }

  private indices(v: Visit): string {
    const parts: string[] = []
    if (v.plaqueIndex != null) parts.push(`placca ${v.plaqueIndex}%`)
    if (v.bleedingIndex != null) parts.push(`sanguinamento ${v.bleedingIndex}%`)
    const perio = perioSummary(v.perio)
    if (perio) parts.push(`sondaggio: ${perio}`)
    return parts.join(', ')
  }

  private visitLine(v: Visit): string {
    const bits = [`${formatDate(v.date)} · ${this.treatment(v.treatmentTypeId)} · ${this.studio(v.studioId)}`]
    const idx = this.indices(v)
    if (idx) bits.push(`  Indici: ${idx}`)
    if (v.notes?.trim()) bits.push(`  Note: ${this.p.text(notesAsText(v.notes.trim()))}`)
    if (v.probing?.trim()) bits.push(`  Note sondaggio: ${this.p.text(v.probing.trim())}`)
    if (v.nextTime?.trim()) bits.push(`  Per la prossima volta: ${this.p.text(v.nextTime.trim())}`)
    if (v.nextRecall) bits.push(`  Prossimo richiamo consigliato: ${formatMonth(v.nextRecall)}`)
    return bits.join('\n')
  }

  private studioFilter(name?: string): ((id?: string) => boolean) | null {
    if (!name?.trim()) return null
    const q = name.trim().toLowerCase()
    const ids = this.d.studios.filter((s) => s.name.toLowerCase().includes(q)).map((s) => s.id)
    if (!ids.length) throw new Error(`Nessuno studio corrisponde a "${name}". Studi: ${this.d.studios.map((s) => s.name).join(', ')}.`)
    return (id?: string) => !!id && ids.includes(id)
  }

  private header(): string {
    const mode = 'Pazienti indicati con un codice anonimo: la legenda dei codici è solo sul PC dell’igienista.'
    const src = this.live
      ? 'Fonte: Agenda Igienista sincronizzata (dati aggiornati).'
      : `Fonte: backup dell’Agenda Igienista del ${formatDate(this.d.exportedAt.slice(0, 10))} (i dati più recenti potrebbero mancare).`
    return `${src} ${mode}`
  }

  // ---------- strumenti ----------

  dayAgenda(dateInput?: string, studioName?: string): string {
    const date = this.resolveDate(dateInput)
    const inStudio = this.studioFilter(studioName)
    const appts = this.d.appointments
      .filter((a) => a.date === date && (!inStudio || inStudio(a.studioId)))
      .sort((a, b) => a.time.localeCompare(b.time))
    const out = [`# Agenda di ${formatLong(date)} ${date.slice(0, 4)}`, this.header(), '']
    if (!appts.length) {
      out.push('Nessun appuntamento in agenda.')
      return out.join('\n')
    }
    const active = appts.filter((a) => a.status !== 'annullato')
    out.push(`${active.length} appuntamenti${appts.length > active.length ? ` (+${appts.length - active.length} annullati)` : ''}.`)
    const byStudio = new Map<string, Appointment[]>()
    for (const a of appts) byStudio.set(a.studioId, [...(byStudio.get(a.studioId) ?? []), a])
    for (const [studioId, list] of byStudio) {
      out.push('', `## ${this.studio(studioId)}`)
      for (const a of list) {
        const pat = this.patients.get(a.patientId)
        const visits = (this.visitsByPatient.get(a.patientId) ?? []).filter((v) => v.date < date)
        const last = visits[0]
        const tt = this.treatments.get(a.treatmentTypeId)
        const { toPrepare, alerts } = buildPrepare(pat, tt, last, visits.length)
        out.push(
          '',
          `### ${a.time} · ${this.p.label(pat)} · ${tt?.name ?? 'seduta'} (${a.durationMin} min) · ${STATUS[a.status]}`,
        )
        if (pat) out.push(`- ${this.age(pat, date)}, ${visits.length} sedute precedenti`)
        if (a.notes?.trim()) out.push(`- Nota appuntamento: ${this.p.text(a.notes.trim())}`)
        for (const al of alerts) out.push(`- ⚠️ ${this.p.text(al)}`)
        if (toPrepare.length) out.push(`- Da preparare: ${toPrepare.map((t) => this.p.text(t)).join('; ')}`)
        if (last) out.push(`- Ultima seduta: ${this.visitLine(last).replace(/\n {2}/g, '\n  - ')}`)
      }
    }
    return out.join('\n')
  }

  period(fromInput: string, toInput: string, studioName?: string): string {
    const from = this.resolveDate(fromInput)
    const to = this.resolveDate(toInput)
    if (to < from) throw new Error('La data finale è prima di quella iniziale.')
    if (addDays(from, 92) < to) throw new Error('Periodo troppo lungo: massimo 3 mesi alla volta.')
    const inStudio = this.studioFilter(studioName)
    const appts = this.d.appointments
      .filter((a) => a.date >= from && a.date <= to && (!inStudio || inStudio(a.studioId)))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
    const out = [`# Agenda dal ${formatDate(from)} al ${formatDate(to)}`, this.header(), '']
    if (!appts.length) return [...out, 'Nessun appuntamento nel periodo.'].join('\n')
    let day = ''
    for (const a of appts) {
      if (a.date !== day) {
        day = a.date
        out.push('', `## ${formatLong(day)}`)
      }
      out.push(
        `- ${a.time} · ${this.studio(a.studioId)} · ${this.p.label(this.patients.get(a.patientId))} · ${this.treatment(a.treatmentTypeId)} · ${STATUS[a.status]}`,
      )
    }
    return out.join('\n')
  }

  /** Trova pazienti per codice o nome (il confronto col nome avviene solo qui, in locale). */
  findPatients(query: string): Patient[] {
    return this.d.patients.filter((p) => !p.archived && this.p.matches(p, query))
  }

  searchPatients(query: string): string {
    const found = this.findPatients(query).slice(0, 20)
    if (!found.length) return `Nessun paziente trovato per "${query}".`
    const t = this.now()
    const lines = found.map((p) => {
      const last = this.visitsByPatient.get(p.id)?.[0]
      const next = this.nextAppointment(p.id, t)
      const studi = p.studioIds.map((id) => this.studio(id)).join(', ')
      return `- ${this.p.label(p)} · ${this.age(p, t)} · ${studi || 'nessuno studio'} · ultima seduta: ${
        last ? formatDate(last.date) : 'mai'
      } · prossimo appuntamento: ${next ? `${formatDate(next.date)} ${next.time}` : 'nessuno'}`
    })
    return [`${found.length} pazienti trovati:`, ...lines].join('\n')
  }

  private nextAppointment(patientId: string, from: ISODate): Appointment | undefined {
    return this.d.appointments
      .filter((a) => a.patientId === patientId && a.date >= from && a.status === 'previsto')
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0]
  }

  patientCard(query: string, maxVisits = 10): string {
    const found = this.findPatients(query)
    if (!found.length) return `Nessun paziente trovato per "${query}".`
    if (found.length > 1) {
      return `Più pazienti corrispondono a "${query}": indica il codice.\n${this.searchPatients(query)}`
    }
    const p = found[0]
    const t = this.now()
    const visits = this.visitsByPatient.get(p.id) ?? []
    const out = [`# Scheda ${this.p.label(p)}`, this.header(), '']
    out.push(`- Età: ${this.age(p, t)}`)
    out.push(`- Studi: ${p.studioIds.map((id) => this.studio(id)).join(', ') || 'nessuno'}`)
    if (p.allergies?.trim()) out.push(`- ⚠️ Allergie: ${this.p.text(p.allergies.trim())}`)
    if (p.medicalNotes?.trim()) out.push(`- Anamnesi e avvertenze: ${this.p.text(p.medicalNotes.trim())}`)
    out.push(`- Sedute registrate: ${visits.length}`)
    const last = lastSession(visits, this.d.appointments.filter((a) => a.patientId === p.id), t)
    if (last) {
      const due = recallDue(p, last, this.d.settings)
      out.push(`- Richiamo: ogni ${recallMonthsFor(p, this.d.settings)} mesi, prossimo ${formatMonth(due)}${this.noReminders(p.id)}`)
    }
    const next = this.nextAppointment(p.id, t)
    out.push(`- Prossimo appuntamento: ${next ? `${formatLong(next.date)} ${next.time}, ${this.studio(next.studioId)}` : 'nessuno'}`)

    // Andamento degli indici.
    const withPlaque = visits.filter((v) => v.plaqueIndex != null || v.bleedingIndex != null).slice(0, 6).reverse()
    if (withPlaque.length > 1) {
      out.push(
        '',
        '## Andamento indici (dal più vecchio)',
        ...withPlaque.map(
          (v) => `- ${formatDate(v.date)}: placca ${v.plaqueIndex ?? '–'}%, sanguinamento ${v.bleedingIndex ?? '–'}%`,
        ),
      )
    }
    const perioVisits = visits.filter((v) => hasPerioData(v.perio))
    if (perioVisits.length) {
      out.push('', '## Sondaggio parodontale', `- Ultimo (${formatDate(perioVisits[0].date)}): ${perioSummary(perioVisits[0].perio)}`)
      const worst = Object.entries(perioVisits[0].perio?.teeth ?? {})
        .map(([tooth, v]) => ({ tooth, max: Math.max(...v.pd.filter((x): x is number => x != null), 0) }))
        .filter((x) => x.max >= 4)
        .sort((a, b) => b.max - a.max)
        .slice(0, 12)
      if (worst.length) out.push(`- Denti con tasche ≥ 4 mm: ${worst.map((w) => `${w.tooth} (${w.max} mm)`).join(', ')}`)
      if (perioVisits[1]) {
        const c = comparePerio(perioVisits[0].perio, perioVisits[1].perio)
        out.push(
          `- Rispetto al ${formatDate(perioVisits[1].date)}: ${c.better} siti migliorati, ${c.worse} peggiorati, ${c.same} invariati` +
            (c.worseTeeth.length ? ` (peggiorati: ${c.worseTeeth.join(', ')})` : ''),
        )
      }
    }
    out.push('', `## Sedute (ultime ${Math.min(maxVisits, visits.length)} di ${visits.length})`)
    if (!visits.length) out.push('Nessuna seduta registrata.')
    for (const v of visits.slice(0, maxVisits)) out.push(`- ${this.visitLine(v)}`)
    return out.join('\n')
  }

  recalls(studioName?: string, includeBooked = false): string {
    const date = this.now()
    const inStudio = this.studioFilter(studioName)
    const month = date.slice(0, 7)
    const horizon = addDays(date, RECALL_LOOKAHEAD_DAYS).slice(0, 7)
    const rows: { p: Patient; due: string; state: string; last: LastSession; next?: Appointment }[] = []
    for (const p of this.d.patients) {
      if (p.archived) continue
      if (inStudio && !p.studioIds.some((id) => inStudio(id))) continue
      const last = lastSession(this.visitsByPatient.get(p.id) ?? [], this.d.appointments.filter((a) => a.patientId === p.id), date)
      if (!last) continue
      const due = recallDue(p, last, this.d.settings)
      if (due > horizon) continue
      const next = this.nextAppointment(p.id, date)
      const state = recallState(p, due, !!next)
      if (state === 'prenotato' && !includeBooked) continue
      rows.push({ p, due, state, last, next })
    }
    const rank: Record<string, number> = { da_contattare: 0, contattato: 1, prenotato: 2 }
    rows.sort((a, b) => rank[a.state] - rank[b.state] || a.due.localeCompare(b.due))
    const out = [`# Richiami (scadenze fino a ${formatMonth(horizon)})`, this.header()]
    // Le impostazioni restano su ogni telefono: la sincronizzazione non le porta.
    if (this.live) out.push(`Attenzione: l’intervallo predefinito scelto nell’app qui non è noto. Per chi non ha un richiamo suo si usano ${DEFAULT_RECALL_MONTHS} mesi: se nell’app è diverso, la lista giusta è quella dell’app.`)
    out.push('')
    if (!rows.length) return [...out, 'Nessun paziente da richiamare.'].join('\n')
    for (const r of rows) {
      const late = r.due < month ? ` (in ritardo di ${monthsBetween(r.due, month)} mesi)` : ''
      out.push(
        `- ${this.p.label(r.p)} · scadenza ${formatMonth(r.due)}${late} · stato: ${r.state.replace('_', ' ')} · ultima seduta ${formatDate(
          r.last.date,
        )} (${this.treatment(r.last.treatmentTypeId)}, ${this.studio(r.last.studioId)})` +
          this.noReminders(r.p.id) +
          (r.next ? ` · prenotato il ${formatDate(r.next.date)}` : ''),
      )
    }
    return out.join('\n')
  }

  stats(fromInput?: string, toInput?: string): string {
    const t = this.now()
    const from = fromInput ? this.resolveDate(fromInput) : startOfWeek(t)
    const to = toInput ? this.resolveDate(toInput) : addDays(from, 6)
    if (to < from) throw new Error('La data finale è prima di quella iniziale.')
    const appts = this.d.appointments.filter((a) => a.date >= from && a.date <= to)
    const visits = this.d.visits.filter((v) => v.date >= from && v.date <= to)
    const count = <T,>(items: T[], key: (x: T) => string) => {
      const m = new Map<string, number>()
      for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1)
      return [...m.entries()].sort((a, b) => b[1] - a[1])
    }
    const avg = (xs: (number | undefined)[]) => {
      const v = xs.filter((x): x is number => x != null)
      return v.length ? `${Math.round(v.reduce((a, b) => a + b, 0) / v.length)}%` : '–'
    }
    const done = appts.filter((a) => a.status === 'fatto')
    const patientsSeen = new Set(visits.map((v) => v.patientId)).size
    const newPatients = this.d.patients.filter((p) => {
      const vs = this.visitsByPatient.get(p.id) ?? []
      const first = vs[vs.length - 1]
      return first && first.date >= from && first.date <= to
    }).length
    const out = [`# Statistiche dal ${formatDate(from)} al ${formatDate(to)}`, this.header(), '']
    out.push(
      `- Appuntamenti: ${appts.length} (fatti ${done.length}, previsti ${appts.filter((a) => a.status === 'previsto').length}, annullati ${
        appts.filter((a) => a.status === 'annullato').length
      }, non presentati ${appts.filter((a) => a.status === 'non_presentato').length})`,
      `- Sedute registrate: ${visits.length}, pazienti diversi: ${patientsSeen}, nuovi pazienti: ${newPatients}`,
      `- Media placca: ${avg(visits.map((v) => v.plaqueIndex))}, media sanguinamento: ${avg(visits.map((v) => v.bleedingIndex))}`,
      `- Sondaggi parodontali registrati: ${visits.filter((v) => hasPerioData(v.perio)).length}`,
      '',
      '## Per studio',
      ...count(appts.filter((a) => a.status !== 'annullato'), (a) => this.studio(a.studioId)).map(([k, n]) => `- ${k}: ${n}`),
      '',
      '## Per tipo di seduta',
      ...count(appts.filter((a) => a.status !== 'annullato'), (a) => this.treatment(a.treatmentTypeId)).map(([k, n]) => `- ${k}: ${n}`),
    )
    return out.join('\n')
  }

  overview(): string {
    const t = this.now()
    const future = this.d.appointments.filter((a) => a.date >= t && a.status === 'previsto')
    return [
      this.header(),
      `- Studi: ${this.d.studios.filter((s) => !s.archived).map((s) => s.name).join(', ') || 'nessuno'}`,
      `- Pazienti: ${this.d.patients.filter((p) => !p.archived).length}`,
      `- Sedute registrate: ${this.d.visits.length}`,
      `- Appuntamenti futuri: ${future.length}`,
      `- Tipi di seduta: ${this.d.treatmentTypes.filter((x) => !x.archived).map((x) => x.name).join(', ')}`,
    ].join('\n')
  }

  /** Legenda codice → nome, SOLO per la pagina locale sul PC (mai verso l'AI). */
  legend(): { code: string; name: string; birthDate?: string }[] {
    return this.d.patients
      .filter((p) => !p.archived)
      .map((p) => ({ code: patientCode(p.id), name: `${p.lastName} ${p.firstName}`, birthDate: p.birthDate }))
      .sort((a, b) => a.name.localeCompare(b.name, 'it'))
  }
}

function monthsBetween(a: string, b: string): number {
  let n = 0
  while (addMonths(a, n) < b && n < 600) n++
  return n
}
