import type { HHmm, ISODate } from '../data/types'
import { addDays, formatLong, numberWord, toMinutes } from './dates'
import type { Giornale } from './giornale'

/** "alle 9", "alle 9 e 30": come lo direbbe una persona. */
export function spokenTime(t: HHmm | undefined): string {
  if (!t) return ''
  const [h, m] = t.split(':').map(Number)
  return m ? `${h} e ${m}` : `${h}`
}

function article(t: HHmm): string {
  // "all'una" non serve: in studio non si lavora all'1. Ma "alle 11", "alle 8".
  const h = Number(t.slice(0, 2))
  return h === 1 ? "all'" : 'alle '
}

const at = (t: HHmm) => `${article(t)}${spokenTime(t)}`

/** Nome per la voce: "Maria Rossi". */
function who(p: { firstName: string; lastName: string } | undefined): string {
  return p ? `${p.firstName} ${p.lastName}`.trim() : 'un paziente'
}

/** Toglie punteggiatura finale per incollare frasi senza doppi punti. */
const clean = (s: string) => s.trim().replace(/[.;:,\s]+$/, '')

/**
 * Il giornale del mattino come testo da leggere ad alta voce (circa 30 secondi,
 * 70–90 parole). Pensato per la macchina: niente sigle, orari detti a voce.
 */
export function buildBriefText(g: Giornale, opts: { today: ISODate; greeting?: boolean } = { today: g.date }): string {
  const parts: string[] = []
  const when =
    g.date === opts.today ? 'Oggi' : g.date === addDays(opts.today, 1) ? 'Domani' : `Per ${formatLong(g.date)}`
  if (opts.greeting !== false) {
    parts.push(g.date === opts.today ? `Buongiorno. È ${formatLong(g.date)}.` : `Ecco ${formatLong(g.date)}.`)
  }

  if (!g.count) {
    parts.push(`${when} non hai appuntamenti.`)
    return parts.join(' ')
  }

  const n = g.count === 1 ? 'un paziente' : `${numberWord(g.count).toLowerCase()} pazienti`
  const where =
    g.studios.length === 1
      ? `allo ${g.studios[0].studio?.name ?? 'studio'}`
      : `tra ${g.studios.map((s) => s.studio?.name ?? 'studio').join(' e ')}`
  parts.push(`${when} hai ${n} ${where}, dalle ${spokenTime(g.firstTime)} alle ${spokenTime(g.endTime)}.`)

  // Più studi: dove si va e quando.
  if (g.studios.length > 1) {
    parts.push(
      g.studios
        .map((s, i) => `${i === 0 ? 'Si parte' : 'poi'} ${at(s.firstTime)} allo ${s.studio?.name ?? 'studio'}`)
        .join(', ') + '.',
    )
  }

  // La sequenza: tutti se sono pochi, altrimenti primo e ultimo.
  const items = g.items
  const line = (it: (typeof items)[number]) =>
    `${at(it.appointment.time)} ${who(it.patient)}${it.treatment ? `, ${it.treatment.name.toLowerCase()}` : ''}${
      it.previousVisits === 0 ? ', prima visita' : ''
    }`
  if (items.length <= 4) {
    parts.push(`${items.map((it, i) => (i === 0 ? 'Si comincia ' : '') + line(it)).join('; ')}.`)
  } else {
    parts.push(`Si comincia ${line(items[0])}.`)
    const news = items.filter((it) => it.previousVisits === 0).length
    if (news) parts.push(`${news === 1 ? 'Un paziente nuovo' : `${numberWord(news)} pazienti nuovi`}.`)
    parts.push(`L'ultimo è ${line(items.at(-1)!)}.`)
  }

  // Pausa lunga (un'ora o più).
  for (let i = 1; i < items.length; i++) {
    const gap = toMinutes(items[i].appointment.time) - toMinutes(items[i - 1].endTime)
    if (gap >= 60) {
      parts.push(`Pausa dalle ${spokenTime(items[i - 1].endTime)} alle ${spokenTime(items[i].appointment.time)}.`)
      break
    }
  }

  // Attenzioni cliniche: sono le cose da non dimenticare.
  const alerts = items.flatMap((it) => it.alerts.map((a) => `${it.patient?.firstName ?? 'un paziente'}, ${clean(a).toLowerCase()}`))
  if (alerts.length) parts.push(`Attenzione: ${alerts.slice(0, 3).join('; ')}.`)

  // Da preparare: al massimo tre cose, il resto lo vedi sul telefono.
  const prep = items.flatMap((it) => it.toPrepare.filter((p) => !p.startsWith('Nuovo paziente')).map(clean))
  const uniq = [...new Set(prep)]
  if (uniq.length) {
    parts.push(
      `Da preparare: ${uniq.slice(0, 3).join('; ')}${uniq.length > 3 ? `, e altre ${uniq.length - 3} cose sul telefono` : ''}.`,
    )
  }

  parts.push(g.date === opts.today ? 'Buona giornata.' : 'Buon riposo.')
  return parts.join(' ')
}
