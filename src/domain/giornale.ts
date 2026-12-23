import type { DataStore } from '../data/store'
import type {
  Appointment,
  ISODate,
  HHmm,
  Patient,
  Studio,
  TreatmentType,
  Visit,
} from '../data/types'
import { addDays, addMinutes, displayTime, fromMinutes, toMinutes } from './dates'
import { perioPrepareNote } from './perio'

/** Una riga del "giornale": appuntamento con tutto il contesto per prepararsi. */
export interface GiornaleItem {
  appointment: Appointment
  patient?: Patient
  studio?: Studio
  treatment?: TreatmentType
  /** Ultima visita prima di questa data. */
  lastVisit?: Visit
  /** Numero di visite precedenti: 0 = nuovo paziente. */
  previousVisits: number
  endTime: HHmm
  /** Cose da preparare per questa seduta, già in frasi brevi. */
  toPrepare: string[]
  /** Una chiave stabile per ogni voce di toPrepare (solo id, nessun dato clinico): serve alle spunte. */
  prepareKeys: string[]
  /** Avvertenze cliniche da tenere a mente (allergie, anamnesi). */
  alerts: string[]
}

export interface GiornaleStudio {
  studio?: Studio
  count: number
  firstTime: HHmm
  endTime: HHmm
}

export interface Giornale {
  date: ISODate
  items: GiornaleItem[]
  /** Appuntamenti annullati del giorno (mostrati a parte). */
  cancelled: Appointment[]
  studios: GiornaleStudio[]
  count: number
  firstTime?: HHmm
  endTime?: HHmm
  /** Cose da preparare di tutta la giornata, con il nome del paziente. */
  prepareSummary: string[]
}

/** Quando finisce l'ultima seduta: si confrontano i minuti, perché "00:30" viene dopo "23:30". */
export function lastEnd(appts: Pick<Appointment, 'time' | 'durationMin'>[]): HHmm {
  return fromMinutes(Math.max(...appts.map((a) => toMinutes(a.time) + a.durationMin)))
}

const ACTIVE = (a: Appointment) => a.status !== 'annullato'

export function buildPrepare(
  patient: Patient | undefined,
  treatment: TreatmentType | undefined,
  lastVisit: Visit | undefined,
  previousVisits: number,
  /** Visite precedenti (servono per confrontare i sondaggi). */
  history: Visit[] = [],
): { toPrepare: string[]; keys: string[]; alerts: string[] } {
  const toPrepare: string[] = []
  const keys: string[] = []
  const alerts: string[] = []
  const add = (key: string, text: string) => {
    keys.push(key)
    toPrepare.push(text)
  }
  if (treatment?.prepare?.trim()) add(`tipo:${treatment.id}`, treatment.prepare.trim())
  if (lastVisit?.nextTime?.trim()) add(`promemoria:${lastVisit.id}`, lastVisit.nextTime.trim())
  const perio = perioPrepareNote(history)
  if (perio) add(`sondaggio:${lastVisit?.id ?? ''}`, perio)
  if (previousVisits === 0) add('nuovo', 'Nuovo paziente: foto profilo e anamnesi')
  if (patient?.allergies?.trim()) alerts.push(`Allergie: ${patient.allergies.trim()}`)
  if (patient?.medicalNotes?.trim()) alerts.push(patient.medicalNotes.trim())
  return { toPrepare, keys, alerts }
}

/** Costruisce il giornale di una giornata leggendo dal livello dati. */
export async function buildGiornale(store: DataStore, date: ISODate): Promise<Giornale> {
  const appts = await store.appointments.range(date, date)
  const active = appts.filter(ACTIVE)
  const [patients, studios, treatments] = await Promise.all([
    store.patients.getMany([...new Set(active.map((a) => a.patientId))]),
    store.studios.list({ includeArchived: true }),
    store.treatmentTypes.list({ includeArchived: true }),
  ])
  const pMap = new Map(patients.map((p) => [p.id, p]))
  const sMap = new Map(studios.map((s) => [s.id, s]))
  const tMap = new Map(treatments.map((t) => [t.id, t]))

  const items: GiornaleItem[] = await Promise.all(
    active.map(async (a) => {
      const patient = pMap.get(a.patientId)
      const treatment = tMap.get(a.treatmentTypeId)
      const history = (await store.visits.byPatient(a.patientId)).filter((v) => v.date < date)
      const lastVisit = history[0]
      const { toPrepare, keys, alerts } = buildPrepare(patient, treatment, lastVisit, history.length, history)
      return {
        appointment: a,
        patient,
        studio: sMap.get(a.studioId),
        treatment,
        lastVisit,
        previousVisits: history.length,
        endTime: addMinutes(a.time, a.durationMin),
        toPrepare,
        prepareKeys: keys.map((k) => `${a.id}:${k}`),
        alerts,
      }
    }),
  )

  const byStudio = new Map<string, GiornaleItem[]>()
  for (const it of items) {
    const list = byStudio.get(it.appointment.studioId) ?? []
    list.push(it)
    byStudio.set(it.appointment.studioId, list)
  }
  const studioSummaries: GiornaleStudio[] = [...byStudio.entries()]
    .map(([id, list]) => ({
      studio: sMap.get(id),
      count: list.length,
      firstTime: list[0].appointment.time,
      endTime: lastEnd(list.map((i) => i.appointment)),
    }))
    .sort((a, b) => a.firstTime.localeCompare(b.firstTime))

  const prepareSummary: string[] = []
  for (const it of items) {
    const name = it.patient ? `${it.patient.firstName} ${it.patient.lastName}` : 'Paziente'
    for (const p of it.toPrepare) prepareSummary.push(`${displayTime(it.appointment.time)} ${name}: ${p}`)
    for (const al of it.alerts) prepareSummary.push(`${displayTime(it.appointment.time)} ${name}: ${al}`)
  }

  return {
    date,
    items,
    cancelled: appts.filter((a) => !ACTIVE(a)),
    studios: studioSummaries,
    count: items.length,
    firstTime: items[0]?.appointment.time,
    endTime: items.length ? lastEnd(active) : undefined,
    prepareSummary,
  }
}

/** Il prossimo giorno lavorativo (con appuntamenti) dopo una data, entro 14 giorni. */
export async function nextWorkingDay(
  store: DataStore,
  after: ISODate,
): Promise<{ date: ISODate; count: number; firstTime: HHmm; studioIds: string[] } | undefined> {
  const appts = (await store.appointments.range(addDays(after, 1), addDays(after, 14))).filter(ACTIVE)
  if (!appts.length) return undefined
  const date = appts[0].date
  const sameDay = appts.filter((a) => a.date === date)
  return {
    date,
    count: sameDay.length,
    firstTime: sameDay[0].time,
    studioIds: [...new Set(sameDay.map((a) => a.studioId))],
  }
}
