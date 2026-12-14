import type { HHmm, ISODate } from '../data/types'
import { addDays, formatLong, numberWord, toMinutes, weekdayOf } from './dates'
import type { Giornale, GiornaleItem } from './giornale'

/**
 * Il giornale parlato, in stile "assistente personale": ti saluta per nome,
 * ti racconta la giornata in circa 30–40 secondi e cambia le frasi ogni giorno.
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
  s.trim().replace(/[.;:,\s]+$/, '').replace(/\s*[.\n]+\s*/g, ', ')

function who(it: GiornaleItem): string {
  return it.patient ? `${it.patient.firstName} ${it.patient.lastName}`.trim() : 'un paziente'
}

function visitLine(it: GiornaleItem): string {
  const parts = [who(it)]
  if (it.treatment) parts.push(it.treatment.name.toLowerCase())
  if (it.previousVisits === 0) parts.push('è la prima volta')
  return `${at(it.appointment.time)}, ${parts.join(', ')}`
}

export interface BriefOptions {
  /** Data di oggi (per dire "oggi" o "domani"). */
  today: ISODate
  /** Ora attuale, per scegliere buongiorno / buon pomeriggio / buonasera. */
  now?: HHmm
  /** Nome per il saluto. */
  name?: string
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

const START = ['Iniziamo con la prima: {v}.', 'Si parte {v}.', 'La prima visita è {v}.']
const THEN = ['Poi {v}', 'A seguire {v}', 'Dopo, {v}']
const LAST = ['Si chiude {v}.', 'L’ultima visita è {v}.']

const PAUSE = ['Alle {from} c’è una pausa fino alle {to}.', 'Pausa dalle {from} alle {to}: goditela.']

const CLOSE_TODAY = ['È tutto. Buona giornata!', 'Questo è il programma. Buon lavoro!', 'Fine del giornale. In bocca al lupo!', 'Tutto chiaro? Allora buona giornata.']
const CLOSE_OTHER = ['È tutto. Buon riposo!', 'Questo è il programma.', 'Fine del giornale.']

/** Il giornale come testo da leggere ad alta voce. */
export function buildBriefText(g: Giornale, opts: BriefOptions): string {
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

  // La sequenza: tutte se sono poche, altrimenti prima e ultima.
  const items = g.items
  parts.push(fill(pick(START, seed('start')), { v: visitLine(items[0]) }))
  if (items.length <= 4) {
    const rest = items.slice(1).map((it, i) => (i === 0 ? fill(pick(THEN, seed('then')), { v: visitLine(it) }) : visitLine(it)))
    if (rest.length) parts.push(`${rest.join('; ')}.`)
  } else {
    const news = items.filter((it) => it.previousVisits === 0).length
    if (news) parts.push(`In mezzo, ${news === 1 ? 'un paziente nuovo' : `${n2w(news)} pazienti nuovi`}.`)
    parts.push(fill(pick(LAST, seed('last')), { v: visitLine(items.at(-1)!) }))
  }

  // Pausa lunga (un'ora o più).
  for (let i = 1; i < items.length; i++) {
    const gap = toMinutes(items[i].appointment.time) - toMinutes(items[i - 1].endTime)
    if (gap >= 60) {
      parts.push(fill(pick(PAUSE, seed('pause')), { from: spokenTime(items[i - 1].endTime), to: spokenTime(items[i].appointment.time) }))
      break
    }
  }

  // Attenzioni cliniche: le cose da non dimenticare.
  const alerts = items.flatMap((it) => it.alerts.map((a) => `${it.patient?.firstName ?? 'un paziente'}, ${clean(a).toLowerCase()}`))
  if (alerts.length) parts.push(`Occhio: ${alerts.slice(0, 3).join('; ')}.`)

  // Da preparare: al massimo tre cose, il resto lo vedi sul telefono.
  const prep = [...new Set(items.flatMap((it) => it.toPrepare.filter((p) => !p.startsWith('Nuovo paziente')).map(clean)))]
  if (prep.length) {
    parts.push(`Da preparare: ${prep.slice(0, 3).join('; ')}${prep.length === 4 ? ', e un’altra cosa sul telefono' : prep.length > 4 ? `, e altre ${n2w(prep.length - 3)} cose sul telefono` : ''}.`)
  }

  parts.push(pick(isToday ? CLOSE_TODAY : CLOSE_OTHER, seed('close')))
  return parts.join(' ')
}
