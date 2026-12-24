import type { HHmm, ISODate } from '../data/types'
import { addDays, ageAt, formatDate, formatLong, fromISODate, fromMinutes, monthName, numberWord, toMinutes, weekdayOf } from './dates'
import type { Giornale, GiornaleItem } from './giornale'
import { notesAsText } from './tidyNotes'

/**
 * Il giornale parlato, in stile "assistente personale": ti saluta per nome,
 * ti racconta la giornata e cambia le frasi ogni giorno. Dura quanto serve:
 * mezzo minuto per una giornata leggera, qualche minuto per una piena
 * (tetto di circa 8 minuti). Non inventa niente: legge solo ciò che è scritto.
 * Tutto composto qui sul telefono (nessuna AI esterna, nessun dato esce):
 * le frasi sono scelte da un repertorio in modo fisso per ogni data,
 * così riascoltandolo nello stesso giorno resta uguale.
 */

/** "9", "9 e 30": come lo direbbe una persona. */
export function spokenTime(t: HHmm | undefined): string {
  if (!t) return ''
  const [h, m] = t.split(':').map(Number)
  return m ? `${h} e ${m}` : `${h}`
}

/** "alle 9", "all'una". */
export function at(t: HHmm): string {
  return Number(t.slice(0, 2)) === 1 ? `all'${spokenTime(t).replace(/^1/, 'una')}` : `alle ${spokenTime(t)}`
}

/** Numero piccolo (fino a 12) in parole, che la voce legge bene. */
export const n2w = (n: number) => (n === 1 ? 'una' : numberWord(n).toLowerCase())

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

/** Scelta "a caso" ma stabile per giorno e per punto del testo. */
function pick<T>(list: T[], seed: string): T {
  return list[hash(seed) % list.length]
}

const fill = (tpl: string, vars: Record<string, string>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '')

/** Toglie la punteggiatura finale per incollare frasi senza doppi punti. */
const clean = (s: string) =>
  s.trim().replace(/[.;:,\s]+$/, '').replace(/\s*[.\n]+\s*/g, ', ').replace(/, ([A-ZÀ-Ý])([a-zà-ÿ])/g, (_, a: string, b: string) => `, ${a.toLowerCase()}${b}`)

function who(it: GiornaleItem): string {
  return it.patient ? `${it.patient.firstName} ${it.patient.lastName}`.trim() : 'un paziente'
}

function visitLine(it: GiornaleItem): string {
  const parts = [who(it)]
  if (it.treatment) parts.push(it.treatment.name.toLowerCase())
  if (it.previousVisits === 0) parts.push('è la prima volta')
  return `${at(it.appointment.time)}, ${parts.join(', ')}`
}

function minutes(m: number): string {
  if (m < 60) return `${m} minuti`
  const h = Math.floor(m / 60)
  const r = m % 60
  return `${h === 1 ? "un'ora" : `${n2w(h).replace('una', 'un')} ore`}${r ? ` e ${r} minuti` : ''}`
}

/** "il 3 dicembre", "a giugno", "a giugno del 2025". */
function whenSpoken(d: ISODate, ref: ISODate): string {
  const days = Math.round((fromISODate(ref).getTime() - fromISODate(d).getTime()) / 864e5) // arrotondato: ora legale
  if (days <= 31) {
    const dm = formatDate(d).replace(/ \d{4}$/, '')
    return /^(8|11) /.test(dm) ? `l'${dm}` : `il ${dm}`
  }
  const m = monthName(fromISODate(d).getMonth())
  return d.slice(0, 4) === ref.slice(0, 4) ? `a ${m}` : `a ${m} del ${d.slice(0, 4)}`
}

/** I dettagli di una visita, come li direbbe una collega: solo ciò che è scritto. */
function visitDetails(it: GiornaleItem, date: ISODate, maxNoteWords: number): string[] {
  const out: string[] = []
  const p = it.patient
  const facts: string[] = []
  if (p?.birthDate) facts.push(`ha ${ageAt(p.birthDate, date)} anni`)
  if (it.previousVisits > 0) facts.push(it.previousVisits === 1 ? 'ha già fatto una visita con te' : `ha già fatto ${it.previousVisits <= 12 ? n2w(it.previousVisits) : it.previousVisits} visite con te`)
  if (facts.length) out.push(`${capFirst(facts.join(' e '))}.`)
  if (it.alerts.length) out.push(`Attenzione: ${it.alerts.map((a) => clean(a).toLowerCase()).join('; ')}.`)
  const v = it.lastVisit
  if (v) {
    const bits: string[] = []
    if (v.notes?.trim()) bits.push(`avevi scritto: ${trimWords(clean(notesAsText(v.notes)), maxNoteWords)}`)
    const idx: string[] = []
    if (v.plaqueIndex != null) idx.push(`placca al ${v.plaqueIndex} per cento`)
    if (v.bleedingIndex != null) idx.push(`sanguinamento al ${v.bleedingIndex} per cento`)
    if (idx.length) bits.push(bits.length ? idx.join(' e ') : `indici: ${idx.join(' e ')}`)
    if (bits.length) out.push(`L'ultima volta, ${whenSpoken(v.date, date)}, ${bits.join('. Indici: ')}.`)
  }
  if (it.appointment.notes?.trim()) out.push(`Nota sull'appuntamento: ${clean(it.appointment.notes)}.`)
  const prep = it.toPrepare.filter((x) => !x.startsWith('Nuovo paziente')).map(clean)
  if (prep.length) out.push(`Da preparare: ${prep.join('; ')}.`)
  return out
}

function trimWords(t: string, max: number): string {
  const w = t.split(/\s+/)
  return w.length <= max ? t : `${w.slice(0, max).join(' ')}, e altro che trovi nella scheda`
}

/** Circa 140 parole al minuto: 8 minuti sono poco più di 1100 parole. */
export const MAX_WORDS = 1100

const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export interface BriefOptions {
  /** Data di oggi (per dire "oggi" o "domani"). */
  today: ISODate
  /** Ora attuale, per scegliere buongiorno / buon pomeriggio / buonasera. */
  now?: HHmm
  /** Nome per il saluto. */
  name?: string
  /** Parole massime per le note dell'ultima visita (si accorciano solo se si superano gli 8 minuti). */
  maxNoteWords?: number
}

const GREET_MORNING = ['Buongiorno{n}!', 'Buongiorno{n}, eccoci qua.', 'Ciao{n}, buongiorno!', 'Buongiorno{n}. Pronti a partire?']
const GREET_AFTERNOON = ['Buon pomeriggio{n}!', 'Ciao{n}, buon pomeriggio.']
const GREET_EVENING = ['Buonasera{n}.', 'Ciao{n}, buonasera.', 'Buonasera{n}, diamo un’occhiata al programma.']

const DATE_TODAY = ['Oggi è {day}.', 'Siamo a {day}.', 'È {day}.']
const DATE_OTHER = ['Ecco il programma di {day}.', 'Vediamo {day}.']

const WEEKDAY_FLAVOUR: Record<number, string[]> = {
  1: ['Si riparte con una settimana nuova.', 'Lunedì: si ricomincia.'],
  5: ['Ultima tappa prima del fine settimana.', 'È venerdì, ultimo sforzo.'],
}

const PROGRAM = [
  '{when} in programma abbiamo {n} {visite} {where}, dalle {from} alle {to}.',
  '{when} ci aspettano {n} {visite} {where}. Si comincia alle {from} e si finisce verso le {to}.',
  '{when} hai {n} {visite} {where}, dalle {from} alle {to}.',
]

const LOAD_LIGHT = ['Una giornata tranquilla.', 'Ritmo leggero.']
const LOAD_HEAVY = ['Giornata piena: ritmo serrato.', 'Tanta gente, ma ce la facciamo.']

const ONE_BY_ONE = ['Vediamole una per una.', 'Ecco le visite, in ordine.', 'Andiamo con ordine.']
const START = ['Iniziamo con la prima: {v}', 'Si parte {v}', 'La prima visita è {v}']
const THEN = ['Poi {v}', 'A seguire {v}', 'Dopo, {v}', 'La prossima: {v}']
const LAST = ['Si chiude {v}', 'L’ultima visita è {v}']

const PAUSE = ['Alle {from} c’è una pausa fino alle {to}.', 'Pausa dalle {from} alle {to}: goditela.']

const CLOSE_TODAY = ['È tutto. Buona giornata!', 'Questo è il programma. Buon lavoro!', 'Fine del giornale. In bocca al lupo!', 'Tutto chiaro? Allora buona giornata.']
const CLOSE_OTHER = ['È tutto. Buon riposo!', 'Questo è il programma.', 'Fine del giornale.']

function composeBrief(g: Giornale, opts: BriefOptions): string {
  const seed = (k: string) => `${g.date}:${k}`
  const name = opts.name?.trim()
  const isToday = g.date === opts.today
  const isTomorrow = g.date === addDays(opts.today, 1)
  const hour = opts.now ? Number(opts.now.slice(0, 2)) : 7
  const parts: string[] = []

  const greetings = hour >= 18 ? GREET_EVENING : hour >= 13 ? GREET_AFTERNOON : GREET_MORNING
  parts.push(fill(pick(greetings, seed('greet')), { n: name ? ` ${name}` : '' }))
  const day = formatLong(g.date)
  parts.push(
    isToday
      ? fill(pick(DATE_TODAY, seed('date')), { day })
      : fill(pick(DATE_OTHER, seed('date')), { day: isTomorrow ? `domani, ${day}` : day }),
  )

  const when = isToday ? 'Oggi' : isTomorrow ? 'Domani' : day.charAt(0).toUpperCase() + day.split(' ')[0].slice(1)
  if (!g.count) {
    parts.push(`${when} non ci sono appuntamenti. Giornata libera${isToday ? ': goditela!' : '.'}`)
    return parts.join(' ')
  }

  const flavour = WEEKDAY_FLAVOUR[weekdayOf(g.date)]
  if (flavour && isToday) parts.push(pick(flavour, seed('wd')))

  const where =
    g.studios.length === 1
      ? `allo ${g.studios[0].studio?.name ?? 'studio'}`
      : `tra ${g.studios.map((s) => s.studio?.name ?? 'studio').join(' e ')}`
  parts.push(
    fill(pick(PROGRAM, seed('prog')), {
      when,
      n: n2w(g.count),
      visite: g.count === 1 ? 'visita' : 'visite',
      where,
      from: spokenTime(g.firstTime),
      to: spokenTime(g.endTime),
    }),
  )
  if (g.count <= 2) parts.push(pick(LOAD_LIGHT, seed('load')))
  else if (g.count >= 9) parts.push(pick(LOAD_HEAVY, seed('load')))

  // Più studi: il giro della giornata.
  if (g.studios.length > 1) {
    parts.push(
      g.studios.map((s, i) => `${i === 0 ? 'Si parte' : 'poi'} ${at(s.firstTime)} allo ${s.studio?.name ?? 'studio'}`).join(', ') + '.',
    )
  }

  // Le visite una per una, con le pause nel punto giusto.
  const items = g.items
  if (items.length > 1) parts.push(pick(ONE_BY_ONE, seed('obo')))
  items.forEach((it, i) => {
    if (i > 0) {
      const prev = items[i - 1]
      // Con le sovrapposizioni la seduta prima può non essere l'ultima a finire.
      const busyUntil = Math.max(...items.slice(0, i).map((x) => toMinutes(x.appointment.time) + x.appointment.durationMin))
      const gap = toMinutes(it.appointment.time) - busyUntil
      if (it.appointment.studioId !== prev.appointment.studioId)
        parts.push(`Poi ti sposti allo ${it.studio?.name ?? 'studio'}${gap > 0 ? `: hai ${minutes(gap)} per arrivare` : ''}.`)
      else if (gap >= 30) parts.push(fill(pick(PAUSE, seed(`pause${i}`)), { from: spokenTime(fromMinutes(busyUntil)), to: spokenTime(it.appointment.time) }))
    }
    const lead = i === 0 ? pick(START, seed('start')) : i === items.length - 1 && items.length > 2 ? pick(LAST, seed('last')) : pick(THEN, seed(`then${i}`))
    parts.push(fill(lead, { v: visitLine(it) }) + '.')
    parts.push(...visitDetails(it, g.date, opts.maxNoteWords ?? 200))
  })

  // Da preparare: tutto, raggruppato.
  const prep = [...new Set(items.flatMap((it) => it.toPrepare.filter((p) => !p.startsWith('Nuovo paziente')).map(clean)))]
  if (prep.length > 1 && items.length > 1) parts.push(`Riepilogo delle cose da preparare: ${prep.join('; ')}.`)

  parts.push(pick(isToday ? CLOSE_TODAY : CLOSE_OTHER, seed('close')))
  return parts.join(' ')
}

/** Il giornale da leggere: completo, e accorcia le note lunghe solo se supera gli 8 minuti. */
export function buildBriefText(g: Giornale, opts: BriefOptions): string {
  let text = composeBrief(g, opts)
  for (const max of [60, 30, 12, 0]) {
    if (text.split(/\s+/).length <= MAX_WORDS) break
    text = composeBrief(g, { ...opts, maxNoteWords: max })
  }
  return text
}

/** Durata stimata a voce normale, in minuti (arrotondata, almeno 1). */
export function briefMinutes(text: string, rate = 1): number {
  return Math.max(1, Math.round(text.split(/\s+/).length / (140 * rate)))
}
