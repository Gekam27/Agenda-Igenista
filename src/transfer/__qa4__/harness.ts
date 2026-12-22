/**
 * QA Fase 4: banco di prova comune (orologio e timer finti, remoto avversario/intermittente/registrato, dati
 * sintetici). Usa solo l'adattatore: nessun import dai moduli in prova.
 *
 * Nota guardia degli import (src/domain/chair/testing/importGuard.ts): questo file non è un test e non importa nulla
 * da src/domain/chair. L'impronta della nota approvata (approvedNoteHash) la passa il file di test.
 */
import type { Obj, QaApi, QaServer, Clock } from './adapter'
import { makeClock } from './adapter'

/** Marcatore degli appunti "Solo personale" sintetici: non deve MAI comparire fuori dal telefono. */
export const PERSONAL = 'MARCATORE-PERSONALE-ZX9'
export const PERSONAL_LINE = `Ricordarmi di chiamare il commercialista ${PERSONAL}`

export const REMOTE_METHODS = ['createSession', 'putTransfer', 'revoke', 'phoneStatus', 'pcPoll', 'pcTake', 'pcEnd'] as const
export type RemoteMethod = (typeof REMOTE_METHODS)[number]

export interface CallLog {
  method: RemoteMethod
  args: unknown[]
  result?: unknown
  error?: unknown
}

/**
 * Controllo di un remoto: rete giù (la richiesta non arriva), risposta persa (arriva e viene eseguita, ma il
 * chiamante riceve un errore di rete), ganci per un server malevolo (modifica argomenti/risultati).
 */
export interface RemoteCtl {
  down: Set<RemoteMethod | '*'>
  lost: Set<RemoteMethod | '*'>
  before: Partial<Record<RemoteMethod, (args: unknown[]) => unknown[]>>
  after: Partial<Record<RemoteMethod, (res: unknown, args: unknown[]) => unknown>>
  log: CallLog[]
}

export function newCtl(): RemoteCtl {
  return { down: new Set(), lost: new Set(), before: {}, after: {}, log: [] }
}

export function wrapRemote(api: QaApi, inner: Obj, ctl: RemoteCtl): Obj {
  const out: Obj = {}
  const net = () => new api.T.TransferError('rete-assente', 'rete assente (simulata)')
  for (const m of REMOTE_METHODS) {
    out[m] = async (...a: unknown[]) => {
      const args = ctl.before[m] ? ctl.before[m]!(a) : a
      const entry: CallLog = { method: m, args }
      ctl.log.push(entry)
      if (ctl.down.has(m) || ctl.down.has('*')) {
        entry.error = 'down'
        throw net()
      }
      try {
        let res = await inner[m](...args)
        if (ctl.after[m]) res = await ctl.after[m]!(res, args)
        entry.result = res
        if (ctl.lost.has(m) || ctl.lost.has('*')) {
          entry.error = 'lost'
          throw net()
        }
        return res
      } catch (e) {
        entry.error ??= e
        throw e
      }
    }
  }
  return out
}

/** Timer finti legati all'orologio finto. */
export class FakeTimers {
  private seq = 0
  private timers = new Map<number, { at: number; fn: () => void }>()
  private clock: Clock
  constructor(clock: Clock) {
    this.clock = clock
  }
  setTimer = (fn: () => void, ms: number): number => {
    const id = ++this.seq
    this.timers.set(id, { at: this.clock.now() + Math.max(0, ms ?? 0), fn })
    return id
  }
  clearTimer = (id: unknown): void => {
    this.timers.delete(id as number)
  }
  pending(): number {
    return this.timers.size
  }
  /** Avanza l'orologio di `ms` eseguendo i timer scaduti in ordine. */
  async tick(ms: number): Promise<void> {
    const end = this.clock.now() + ms
    for (;;) {
      let next: [number, { at: number; fn: () => void }] | undefined
      for (const e of this.timers) if (e[1].at <= end && (!next || e[1].at < next[1].at)) next = e
      if (!next) break
      this.timers.delete(next[0])
      if (next[1].at > this.clock.now()) this.clock.set(next[1].at)
      next[1].fn()
      await settle()
    }
    this.clock.set(end)
    await settle()
  }
}

/** Lascia completare promesse e operazioni WebCrypto (che girano fuori dal thread principale). */
export async function settle(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 1))
}

export type Hasher = (n: { text: string; sections: { section: string; lines: string[] }[]; originals?: unknown }) => string

export const TITLES: Record<string, string> = {
  prestazioni: 'Prestazioni effettuate',
  osservazioni: 'Osservazioni cliniche',
  riferito: 'Informazioni riferite dal paziente',
  indici: 'Indici e misurazioni',
  domiciliari: 'Indicazioni domiciliari',
  monitorare: 'Elementi da monitorare',
  richiamo: 'Richiamo',
  da_classificare: 'Informazioni da classificare',
  personali: 'Promemoria personali',
}

export const CLINICAL = [
  { section: 'prestazioni', lines: ['Igiene professionale completa (sintetico)', 'Lucidatura'] },
  { section: 'osservazioni', lines: ['Non si osserva sanguinamento al sondaggio', 'Gengiva lievemente arrossata in 3.1'] },
  { section: 'indici', lines: ['Indice di placca 18%'] },
  { section: 'richiamo', lines: ['Richiamo tra 4 mesi'] },
]

export function md(sections: { section: string; lines: string[] }[]): string {
  const out: string[] = []
  for (const s of sections) {
    out.push(`**${TITLES[s.section]}**`)
    for (const l of s.lines) out.push(`- ${l}`)
  }
  return out.join('\n')
}

export interface SyntheticOpts {
  id?: string
  sections?: { section: string; lines: string[] }[]
  /** Visit.notes ≠ testo approvato (modificate dopo l'approvazione). */
  editedAfter?: boolean
  /** Nota approvata corrotta con una sezione 'personali' (hash ricalcolato, quindi "valida"). */
  corruptPersonal?: boolean
  /** Hash non corrispondente al contenuto. */
  badHash?: boolean
  noApproved?: boolean
}

export function syntheticPatient(id = 'paz-qa-1'): Obj {
  return {
    id,
    firstName: 'Zelinda',
    lastName: 'Quaglierini',
    birthDate: '1961-03-14',
    taxCode: 'QGLZLN61C54Z000X',
    phone: '+39 000 0000000',
    email: 'sintetico@example.invalid',
    studioIds: ['studio-qa'],
    allergies: `Allergia sintetica ${PERSONAL}`,
    medicalNotes: `Anamnesi sintetica riservata ${PERSONAL}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

export function syntheticVisit(hash: Hasher, o: SyntheticOpts = {}): Obj {
  const sections = (o.sections ?? CLINICAL).map((s) => ({ ...s, lines: [...s.lines] }))
  if (o.corruptPersonal) sections.push({ section: 'personali', lines: [PERSONAL_LINE] })
  const text = md(sections)
  const approved: Obj = {
    version: 1,
    text,
    sections,
    approvedAt: '2026-12-22T08:50:00.000Z',
    fromDraftId: 'bozza-qa',
    fromDraftVersion: 1,
    sourceFingerprint: 'f'.repeat(64),
    sources: [],
    segmentOrder: [],
    appliedFields: [],
    originals: [{ section: 'indici', line: 'Indice di placca 18%', original: 'indice di placca diciotto per cento' }],
    engine: { level: 'L1', name: 'qa', version: '0' },
    hash: '',
  }
  approved.hash = o.badHash ? '0'.repeat(64) : hash(approved as never)
  const visit: Obj = {
    id: o.id ?? 'vis-qa-1',
    patientId: 'paz-qa-1',
    date: '2026-12-22',
    notes: o.editedAfter ? `${text}\n- aggiunta a mano dopo l'approvazione` : text,
    nextTime: `Promemoria prossima seduta ${PERSONAL}`,
    probing: 'Sondaggio sintetico',
    notesHistory: [{ text: `Testo precedente con ${PERSONAL_LINE}`, at: '2026-12-22T08:40:00.000Z', reason: 'prima-dell-approvazione' }],
    createdAt: '2026-12-22T08:00:00.000Z',
    updatedAt: '2026-12-22T08:50:00.000Z',
  }
  if (!o.noApproved) visit.approvedNote = approved
  return visit
}

/** Un mondo di prova: orologio, server fake, telefoni e PC. */
export class World {
  clock = makeClock()
  timers = new FakeTimers(this.clock)
  server: QaServer
  visits = new Map<string, { visit: Obj; patient: Obj }>()
  private ids = 0
  readonly api: QaApi
  readonly hash: Hasher
  constructor(api: QaApi, hash: Hasher) {
    this.api = api
    this.hash = hash
    this.server = api.makeServer(this.clock)
    this.addVisit(syntheticVisit(hash), syntheticPatient())
  }
  addVisit(visit: Obj, patient: Obj = syntheticPatient()): void {
    this.visits.set(visit.id, { visit, patient })
  }
  newId = (): string => {
    const n = (++this.ids).toString(16).padStart(12, '0')
    return `0a0a0a0a-0000-4000-8000-${n}`
  }
  phone(user = 'utente-a', ctl = newCtl()): { phone: Obj; ctl: RemoteCtl; states: string[]; errors: unknown[] } {
    const remote = wrapRemote(this.api, this.server.phone(user), ctl)
    const phone = new this.api.PhoneTransfer({
      remote,
      now: () => this.clock.now(),
      newId: this.newId,
      loadVisit: async (id: string) => {
        const v = this.visits.get(id)
        if (!v) throw new Error('visita inesistente')
        return structuredClone(v)
      },
      // Deps del contratto: remote, now, newId, loadVisit. PhoneTransfer accetta anche `buildPayload`; il banco passa
      // quello REALE di payload.ts (o, se manca, un costruttore provvisorio). Che il predefinito senza `buildPayload`
      // sia payload.ts lo verifica a parte F0 (flow.qa.test.ts).
      buildPayload: this.api.hasPayload ? this.api.buildTransferPayload : interimBuilder(this.api, this.hash),
    })
    const states: string[] = []
    const errors: unknown[] = []
    phone.subscribe?.((s: string, e?: unknown) => {
      states.push(s)
      if (e) errors.push(e)
    })
    return { phone, ctl, states, errors }
  }
  pc(ctl = newCtl()): { pc: Obj; ctl: RemoteCtl; states: string[]; errors: unknown[] } {
    const remote = wrapRemote(this.api, this.server.pc(), ctl)
    const pc = new this.api.PcReceiver({
      remote,
      now: () => this.clock.now(),
      setTimer: this.timers.setTimer,
      clearTimer: this.timers.clearTimer,
    })
    const states: string[] = []
    const errors: unknown[] = []
    pc.subscribe((s: string, e?: unknown) => {
      states.push(s)
      if (e) errors.push(e)
    })
    return { pc, ctl, states, errors }
  }
  /** Avanza a passi di 2 s (intervallo di polling) finché `pred` è vero o finisce il tempo simulato. */
  async until(pred: () => boolean, maxMs = 20_000, step = 2_000): Promise<boolean> {
    await settle()
    for (let t = 0; t <= maxMs; t += step) {
      if (pred()) return true
      await this.timers.tick(step)
      await settle()
    }
    return pred()
  }
}

/** Costruttore provvisorio con la semantica del contratto (solo per provare il flusso prima di payload.ts). */
function interimBuilder(api: QaApi, hash: Hasher) {
  return ({ visit, patient, sections, now }: Obj): Obj => {
    const err = (c: string) => new api.T.TransferError(c)
    const n = visit.approvedNote
    if (!n || hash(n) !== n.hash) throw err('nota-non-approvata')
    if (visit.notes !== n.text) throw err('nota-cambiata')
    const chosen = (n.sections as { section: string; lines: string[] }[])
      .filter((s) => s.section !== 'personali' && (!sections || sections.includes(s.section)))
      .map((s) => ({ section: s.section, title: TITLES[s.section], lines: [...s.lines] }))
    if (!chosen.length) throw err('nessuna-sezione')
    return {
      v: 1,
      kind: 'nota-approvata',
      patient: { initials: `${patient.firstName[0]}.${patient.lastName[0]}.`, birthDate: patient.birthDate },
      visitDate: visit.date,
      noteVersion: n.version,
      noteHash: n.hash,
      sections: chosen,
      sentAt: now.toISOString(),
    }
  }
}

/** Ultimo stato emesso. */
export const last = (a: string[]): string | undefined => a[a.length - 1]

/** Codice di errore di una promessa rifiutata (o di una funzione che lancia). */
export async function errCode(p: Promise<unknown> | (() => unknown)): Promise<string | undefined> {
  try {
    await (typeof p === 'function' ? p() : p)
  } catch (e) {
    return (e as { code?: string }).code ?? `non-TransferError:${String(e)}`
  }
  return undefined
}

/** Abbinamento completo: PC avviato, QR letto dal telefono, PC che vede il codice. */
export async function pairUp(w: World, label = 'Poltrona QA') {
  const P = w.pc()
  const F = w.phone()
  const { inviteText } = await P.pc.start(label)
  const invite = F.phone.parseQr(inviteText)
  const paired = await F.phone.pair(invite)
  const ok = await w.until(() => P.pc.code !== undefined && last(P.states) === 'abbinato')
  return { P, F, inviteText, invite, paired, ok }
}

/** Abbinamento + conferma + invio + ritiro sul PC. */
export async function sendAndReceive(w: World, visitId = 'vis-qa-1', sections?: string[]) {
  const r = await pairUp(w)
  r.F.phone.confirmStation(r.P.pc.code)
  const sent = await r.F.phone.send(visitId, sections)
  const got = await w.until(() => last(r.P.states) === 'nota-pronta')
  return { ...r, sent, got }
}

export function b64uDecode(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  return Uint8Array.from(b, (c) => c.charCodeAt(0))
}

export function b64uEncode(u: Uint8Array): string {
  let s = ''
  for (const x of u) s += String.fromCharCode(x)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const hex = (u: Uint8Array): string => [...u].map((x) => x.toString(16).padStart(2, '0')).join('')

/** Tutto ciò che il server ha visto, come testo (per cercare il marcatore personale o il testo della nota). */
export function serverSaw(...ctls: RemoteCtl[]): string {
  const parts: string[] = []
  const ser = (v: unknown): string =>
    JSON.stringify(v, (_k, x) => (x instanceof Uint8Array ? `bytes:${hex(x)}` : x)) ?? ''
  for (const c of ctls) for (const e of c.log) parts.push(e.method, ser(e.args), ser(e.result))
  return parts.join('\n')
}
