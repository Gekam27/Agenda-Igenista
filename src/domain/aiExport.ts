/**
 * "Esporta per la tua AI": trasforma giornata, settimana o scheda di un paziente
 * in un testo Markdown da incollare in Claude, ChatGPT o un'altra AI.
 *
 * Nessuna AI dentro l'app e nessuna chiamata di rete: qui si costruisce solo
 * il testo. È SEMPRE anonimo (revisione di sicurezza, dicembre 2026): iniziali
 * al posto dei nomi, età al posto della data di nascita, niente dentista;
 * codice fiscale, telefono, email e indirizzi non escono mai.
 */
import type { DataStore } from '../data/store'
import type { Appointment, ISODate, Patient, Studio, TreatmentType, Visit } from '../data/types'
import { addDays, ageAt, capitalize, displayTime, formatDate, formatLong, formatMonth, formatShort, startOfWeek } from './dates'
import { buildPrepare } from './giornale'
import { initials } from './patients'
import { perioSummary } from './perio'
import { remindersBlocked } from './informativa'
import { buildRecallList, lastSession, recallDue } from './recalls'
import { summarize } from './recap'
import { notesAsText } from './tidyNotes'

export type AiScope = 'giorno' | 'settimana' | 'paziente'

export interface AiExportOptions {
  /** La domanda da fare all'AI, messa in fondo al testo. */
  request?: string
  /** Data di oggi (per età e richiami); di default la data esportata. */
  today?: ISODate
}

export interface AiExport {
  title: string
  text: string
  /** Quanti pazienti compaiono nel testo. */
  patients: number
}

/** Domande d'esempio per ogni tipo di esportazione. */
export const AI_PROMPTS: Record<AiScope, string[]> = {
  giorno: [
    'Preparami una scaletta della giornata: per ogni paziente cosa preparare e a cosa fare attenzione.',
    'Scrivi per ogni paziente due righe di promemoria da leggere prima della seduta.',
    'Riordina le note di oggi in modo chiaro e professionale, senza inventare nulla.',
  ],
  settimana: [
    'Fammi un riassunto della settimana: cosa è andato bene, cosa posso migliorare.',
    'Chi devo richiamare e con quale priorità? Spiegami il perché.',
    'Aiutami a organizzare la settimana prossima: carichi di lavoro e cose da preparare.',
  ],
  paziente: [
    'Riassumi la storia clinica in un paragrafo da mandare al dentista.',
    'Com’è andato nel tempo l’andamento di placca, sanguinamento e tasche?',
    'Suggeriscimi su cosa rimotivare il paziente all’igiene domiciliare alla prossima seduta.',
  ],
}

// ---------------------------------------------------------------------------
// Anonimizzazione

const TAX_CODE = /\b[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]\b/gi
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g
// Numeri di telefono: 9+ cifre (una data ne ha 8), anche con spazi, punti o trattini, prefisso + facoltativo.
const PHONE = /(\+\d{1,3}[\s.-]?)?\d(?:[\s.-]?\d){8,}/g

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Parti di cognome che sono anche parole comuni: da sole non dicono chi è ("Della mucosa…"). */
const PARTICLES = new Set(['del', 'dal', 'dei', 'dai', 'della', 'dalla', 'delle', 'dalle', 'dello', 'dallo', 'degli', 'dagli'])

/** Parole del nome (almeno 3 lettere, per non rovinare il testo). */
function nameWords(p: Pick<Patient, 'firstName' | 'lastName'>): string[] {
  return `${p.firstName ?? ''} ${p.lastName ?? ''}`.normalize('NFC').split(/[\s'’-]+/).filter((w) => w.length >= 3 && !PARTICLES.has(w.toLowerCase()))
}

/**
 * Dà a ogni paziente un'etichetta stabile per tutto il testo: iniziali
 * ("M.R."), con un numero se due pazienti hanno le stesse ("M.R. (2)").
 * Toglie dal testo libero contatti, codici fiscali e i nomi dei pazienti.
 */
export class Anonymizer {
  private labels = new Map<string, string>()
  private used = new Map<string, number>()
  private known: Patient[] = []
  private others: { words: RegExp | null; full: RegExp | null } = { words: null, full: null }

  /**
   * Tutti i pazienti dell'agenda, anche se non compaiono nel testo: una nota può citarne un altro (un
   * familiare in cura) e anche quel nome va tolto.
   */
  hide(all: Patient[]) {
    const words = new Set<string>()
    const full = new Set<string>()
    for (const p of all) {
      for (const f of [`${p.firstName} ${p.lastName}`, `${p.lastName} ${p.firstName}`]) if (f.trim().length >= 3) full.add(f.trim().normalize('NFC'))
      for (const w of nameWords(p)) {
        const cap = w[0].toLocaleUpperCase('it') + w.slice(1)
        for (const x of [cap, cap[0] + cap.slice(1).toLocaleLowerCase('it'), w.toLocaleUpperCase('it')]) words.add(x)
      }
    }
    const alt = (set: Set<string>) => [...set].sort((a, b) => b.length - a.length).map(escapeRe).join('|')
    const re = (set: Set<string>, flags: string) => (set.size ? new RegExp(`(?<![\\p{L}])(?:${alt(set)})(?![\\p{L}])`, flags) : null)
    // Le singole parole solo con l'iniziale maiuscola: "gengiva rosa" resta anche se una paziente si chiama Rosa.
    this.others = { full: re(full, 'giu'), words: re(words, 'gu') }
  }

  label(p: Patient | undefined): string {
    if (!p) return 'Paziente'
    const got = this.labels.get(p.id)
    if (got) return got
    this.known.push(p)
    const base = initials(p).split('').join('.') + '.'
    const n = (this.used.get(base) ?? 0) + 1
    this.used.set(base, n)
    const label = n === 1 ? base : `${base} (${n})`
    this.labels.set(p.id, label)
    return label
  }

  get count(): number {
    return this.labels.size
  }

  /** Testo libero (note) ripulito. */
  scrub(text: string | undefined): string {
    let t = (text ?? '').normalize('NFC').trim()
    if (!t) return ''
    t = t.replace(TAX_CODE, '[codice fiscale]').replace(EMAIL, '[email]').replace(PHONE, '[telefono]')
    for (const p of this.known) {
      const label = this.labels.get(p.id)!
      const full = [`${p.firstName} ${p.lastName}`, `${p.lastName} ${p.firstName}`]
      for (const f of full) t = t.replace(new RegExp(`(?<![\\p{L}])${escapeRe(f.trim())}(?![\\p{L}])`, 'giu'), label)
      for (const part of [p.firstName, p.lastName]) {
        const w = part.trim()
        if (w.length >= 3) t = t.replace(new RegExp(`(?<![\\p{L}])${escapeRe(w)}(?![\\p{L}])`, 'giu'), label)
      }
    }
    if (this.others.full) t = t.replace(this.others.full, '[nome]')
    if (this.others.words) t = t.replace(this.others.words, '[nome]')
    return t
  }
}

// ---------------------------------------------------------------------------
// Pezzi di testo

interface Lookup {
  studios: Map<string, Studio>
  treatments: Map<string, TreatmentType>
}

const STATUS: Record<Appointment['status'], string> = {
  previsto: 'previsto',
  fatto: 'fatto',
  annullato: 'annullato',
  non_presentato: 'non presentato',
}

function oneLine(s: string): string {
  return s.replace(/\s*\n+\s*/g, ' / ')
}

/** Una frase su una riga, con il punto finale se manca. */
function sentence(s: string): string {
  const t = oneLine(s)
  return /[.!?…:]$/.test(t) ? t : `${t}.`
}

function patientLine(p: Patient | undefined, an: Anonymizer, at: ISODate): string {
  const parts = [an.label(p)]
  if (p?.birthDate) parts.push(`${ageAt(p.birthDate, at)} anni`)
  return parts.join(', ')
}

/** Una visita in una o due righe. */
export function visitText(v: Visit, an: Anonymizer, lk: Lookup): string {
  const head = [formatDate(v.date), lk.studios.get(v.studioId ?? '')?.name, lk.treatments.get(v.treatmentTypeId ?? '')?.name]
    .filter(Boolean)
    .join(' · ')
  const bits: string[] = []
  const notes = an.scrub(notesAsText(v.notes ?? ''))
  if (notes) bits.push(sentence(notes))
  const idx: string[] = []
  if (v.plaqueIndex != null) idx.push(`placca ${v.plaqueIndex}%`)
  if (v.bleedingIndex != null) idx.push(`sanguinamento ${v.bleedingIndex}%`)
  if (idx.length) bits.push(`Indici: ${idx.join(', ')}.`)
  const perio = perioSummary(v.perio)
  if (perio) bits.push(`Sondaggio parodontale: ${perio}.`)
  const probing = an.scrub(v.probing)
  if (probing) bits.push(`Note sondaggio: ${sentence(probing)}`)
  const next = an.scrub(v.nextTime)
  if (next) bits.push(`Per la prossima volta: ${sentence(next)}`)
  if (v.nextRecall) bits.push(`Richiamo consigliato: ${formatMonth(v.nextRecall)}.`)
  return `**${head}**${bits.length ? ` — ${bits.join(' ')}` : ''}`
}

function header(title: string, generated: ISODate): string[] {
  return [
    `# ${title}`,
    '',
    `> Dati esportati il ${formatDate(generated)} dall'agenda personale di un'igienista dentale che lavora in più studi.`,
    '> Dati anonimi: i pazienti sono indicati con le iniziali. Codice fiscale, telefono ed email non sono inclusi.',
    "> Rispondi in italiano, in modo pratico. Usa solo i dati qui sotto e dimmi se manca qualcosa: non inventare dati clinici.",
    '',
  ]
}

function footer(opts: AiExportOptions): string[] {
  const req = opts.request?.trim()
  return req ? ['', '## Cosa ti chiedo', '', req, ''] : ['']
}

/** Aggiunge (o cambia) la domanda in fondo a un testo già esportato senza domanda. */
export function withRequest(text: string, request: string | undefined): string {
  return text.replace(/\n+$/, '') + '\n' + footer({ request }).join('\n')
}

async function lookup(store: DataStore): Promise<Lookup> {
  const [studios, treatments] = await Promise.all([
    store.studios.list({ includeArchived: true }),
    store.treatmentTypes.list({ includeArchived: true }),
  ])
  return { studios: new Map(studios.map((s) => [s.id, s])), treatments: new Map(treatments.map((t) => [t.id, t])) }
}

// ---------------------------------------------------------------------------
// Giornata

export async function exportDay(store: DataStore, date: ISODate, opts: AiExportOptions): Promise<AiExport> {
  const lk = await lookup(store)
  const an = new Anonymizer()
  an.hide(await store.patients.list({ includeArchived: true }))
  const now = opts.today ?? date
  const appts = (await store.appointments.range(date, date)).filter((a) => a.status !== 'annullato')
  const patients = new Map((await store.patients.getMany([...new Set(appts.map((a) => a.patientId))])).map((p) => [p.id, p]))
  // Prima tutte le etichette, così le note possono citare anche gli altri pazienti.
  for (const a of appts) an.label(patients.get(a.patientId))

  const title = `Giornata di ${formatLong(date)} ${date.slice(0, 4)}`
  const out = header(title, now)
  if (!appts.length) out.push('Nessun appuntamento in questa giornata.')
  else {
    const studios = [...new Set(appts.map((a) => lk.studios.get(a.studioId)?.name ?? 'Studio'))]
    out.push(`${appts.length} ${appts.length === 1 ? 'appuntamento' : 'appuntamenti'} (${studios.join(', ')}).`, '')
  }

  for (const a of appts) {
    const p = patients.get(a.patientId)
    const treatment = lk.treatments.get(a.treatmentTypeId)
    const history = (await store.visits.byPatient(a.patientId)).filter((v) => v.date < date)
    const { toPrepare, alerts } = buildPrepare(p, treatment, history[0], history.length, history)
    out.push(
      `## ${displayTime(a.time)} · ${patientLine(p, an, date)}`,
      '',
      `- Seduta: ${treatment?.name ?? 'non indicata'}, ${a.durationMin} min, ${lk.studios.get(a.studioId)?.name ?? 'studio'} (${STATUS[a.status]})`,
      `- ${history.length ? `Visite precedenti: ${history.length}` : 'Prima visita'}`,
    )
    const note = an.scrub(a.notes)
    if (note) out.push(`- Note sull'appuntamento: ${oneLine(note)}`)
    for (const al of alerts) out.push(`- Attenzione: ${oneLine(an.scrub(al))}`)
    for (const t of toPrepare) out.push(`- Da preparare: ${oneLine(an.scrub(t))}`)
    if (history.length) {
      out.push('- Ultime visite:')
      for (const v of history.slice(0, 3)) out.push(`  - ${visitText(v, an, lk)}`)
    }
    const today = await store.visits.byAppointment(a.id)
    if (today) out.push(`- Visita di oggi: ${visitText(today, an, lk)}`)
    out.push('')
  }
  out.push(...footer(opts))
  return { title, text: out.join('\n'), patients: an.count }
}

// ---------------------------------------------------------------------------
// Settimana

/** Da mettere accanto a un richiamo se il paziente ha negato o revocato i promemoria. */
async function reminderNote(store: DataStore, patientId: string): Promise<string> {
  return remindersBlocked(await store.consents.byPatient(patientId)) ? '. Non vuole promemoria: non proporre messaggi o telefonate' : ''
}

export async function exportWeek(store: DataStore, date: ISODate, opts: AiExportOptions): Promise<AiExport> {
  const lk = await lookup(store)
  const an = new Anonymizer()
  an.hide(await store.patients.list({ includeArchived: true }))
  const now = opts.today ?? date
  const from = startOfWeek(date)
  const to = addDays(from, 6)
  const nextTo = addDays(to, 7)
  const appts = await store.appointments.range(from, nextTo)
  const visits = await store.visits.range(from, to)
  const visitByAppt = new Map(visits.filter((v) => v.appointmentId).map((v) => [v.appointmentId!, v]))

  // Richiami scaduti o in scadenza (entro il mese della data) non ancora prenotati: stessa regola della Lista richiami.
  const month = now.slice(0, 7)
  const recalls = (await buildRecallList(store, now))
    .filter((x) => x.due <= month && x.state !== 'prenotato')
    .map((x) => ({ p: x.patient, due: x.due, last: x.lastVisit.date }))
    .sort((a, b) => a.due.localeCompare(b.due))
  const notes = new Map(await Promise.all(recalls.map(async (r) => [r.p.id, await reminderNote(store, r.p.id)] as const)))

  const ids = [...new Set(appts.map((a) => a.patientId))]
  const patients = new Map((await store.patients.getMany(ids)).map((p) => [p.id, p]))
  for (const a of appts) an.label(patients.get(a.patientId))
  for (const r of recalls) an.label(r.p)

  const title = `Settimana dal ${formatShort(from)} al ${formatShort(to)} ${to.slice(0, 4)}`
  const out = header(title, now)

  const s = summarize(from, to, appts, new Map())
  out.push(
    '## Numeri della settimana',
    '',
    `- Sedute fatte: ${s.seen} (${s.uniquePatients} pazienti diversi), ${Math.round(s.minutes / 6) / 10} ore in poltrona`,
    `- Non presentati: ${s.noShow} · Annullati: ${s.cancelled}`,
  )
  if (s.perStudio.length)
    out.push(`- Per studio: ${s.perStudio.map((x) => `${lk.studios.get(x.studioId)?.name ?? 'Studio'} ${x.count}`).join(', ')}`)
  if (s.perTreatment.length)
    out.push(`- Per tipo di seduta: ${s.perTreatment.map((x) => `${lk.treatments.get(x.treatmentTypeId)?.name ?? 'Altro'} ${x.count}`).join(', ')}`)
  out.push('')

  const dayBlock = (d: ISODate, withVisits: boolean) => {
    const list = appts.filter((a) => a.date === d)
    if (!list.length) return
    out.push(`### ${capitalize(formatLong(d))}`, '')
    for (const a of list) {
      const p = patients.get(a.patientId)
      const t = lk.treatments.get(a.treatmentTypeId)?.name ?? 'seduta'
      const line = `- ${displayTime(a.time)} ${an.label(p)} · ${t} · ${lk.studios.get(a.studioId)?.name ?? 'studio'} (${STATUS[a.status]})`
      const v = withVisits ? visitByAppt.get(a.id) : undefined
      out.push(v ? `${line}\n  - ${visitText(v, an, lk)}` : line)
    }
    out.push('')
  }

  out.push('## Giorno per giorno', '')
  for (let d = from; d <= to; d = addDays(d, 1)) dayBlock(d, true)
  // Visite senza appuntamento collegato.
  const loose = visits.filter((v) => !v.appointmentId || !appts.some((a) => a.id === v.appointmentId))
  if (loose.length) {
    out.push('### Altre visite registrate', '')
    const lp = new Map((await store.patients.getMany(loose.map((v) => v.patientId))).map((p) => [p.id, p]))
    for (const v of loose) out.push(`- ${an.label(lp.get(v.patientId))}: ${visitText(v, an, lk)}`)
    out.push('')
  }

  out.push('## Settimana prossima', '')
  const nextList = appts.filter((a) => a.date > to && a.date <= nextTo && a.status === 'previsto')
  if (!nextList.length) out.push('Nessun appuntamento previsto.', '')
  for (let d = addDays(to, 1); d <= nextTo; d = addDays(d, 1)) dayBlock(d, false)

  out.push('## Richiami da fissare', '')
  if (!recalls.length) out.push('Nessun richiamo scaduto senza appuntamento.')
  for (const r of recalls) {
    out.push(`- ${an.label(r.p)}: richiamo ${formatMonth(r.due)}, ultima visita ${formatDate(r.last)}${notes.get(r.p.id)}`)
  }
  out.push(...footer(opts))
  return { title, text: out.join('\n'), patients: an.count }
}

// ---------------------------------------------------------------------------
// Paziente

export async function exportPatient(store: DataStore, patientId: string, opts: AiExportOptions & { today: ISODate }): Promise<AiExport | undefined> {
  const p = await store.patients.get(patientId)
  if (!p) return undefined
  const lk = await lookup(store)
  const an = new Anonymizer()
  an.hide(await store.patients.list({ includeArchived: true }))
  const label = an.label(p)
  const [visits, appts, settings] = await Promise.all([
    store.visits.byPatient(p.id),
    store.appointments.byPatient(p.id),
    store.settings.get(),
  ])
  const title = `Scheda paziente ${label}`
  const out = header(title, opts.today)
  out.push('## Profilo', '')
  if (p.birthDate) out.push(`- Età: ${ageAt(p.birthDate, opts.today)} anni`)
  const studios = p.studioIds.map((id) => lk.studios.get(id)?.name).filter(Boolean)
  if (studios.length) out.push(`- Seguito in: ${studios.join(', ')}`)
  if (p.allergies?.trim()) out.push(`- Allergie: ${oneLine(an.scrub(p.allergies))}`)
  if (p.medicalNotes?.trim()) out.push(`- Anamnesi e avvertenze: ${oneLine(an.scrub(p.medicalNotes))}`)
  out.push(`- Visite registrate: ${visits.length}`)
  const last = lastSession(visits, appts, opts.today)
  if (last) out.push(`- Prossimo richiamo: ${formatMonth(recallDue(p, last, settings))}${await reminderNote(store, p.id)}`)
  out.push('')

  const upcoming = appts.filter((a) => a.date >= opts.today && a.status === 'previsto')
  if (upcoming.length) {
    out.push('## Prossimi appuntamenti', '')
    for (const a of upcoming)
      out.push(`- ${formatDate(a.date)} ${displayTime(a.time)} · ${lk.treatments.get(a.treatmentTypeId)?.name ?? 'seduta'} · ${lk.studios.get(a.studioId)?.name ?? 'studio'}`)
    out.push('')
  }
  const missed = appts.filter((a) => a.status === 'non_presentato').length
  if (missed) out.push(`Appuntamenti saltati in totale: ${missed}.`, '')

  out.push('## Storia delle visite (dalla più recente)', '')
  if (!visits.length) out.push('Nessuna visita registrata.')
  for (const v of visits) out.push(`- ${visitText(v, an, lk)}`)
  out.push(...footer(opts))
  return { title, text: out.join('\n'), patients: an.count }
}
