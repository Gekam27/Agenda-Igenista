/**
 * QA Fase 4 (Agente 3): ADATTATORE unico tra gli scenari QA e il codice degli Agenti 1 (crypto, telefono, PC,
 * remoto Supabase) e 2 (fake remoto, payload). Scritto dal contratto (docs/in-poltrona/FASE4-CONTRATTO.md) PRIMA
 * di leggere il codice: dove il contratto lascia aperto un nome o una firma, la scelta è isolata QUI.
 *
 * I moduli si caricano in modo pigro con import.meta.glob: finché non esistono il progetto compila lo stesso e gli
 * scenari falliscono con "QA4: esportazione assente: …".
 *
 * ASSUNZIONI (da verificare all'unione; vedi docs/in-poltrona/FASE4-QA.md §Adattatore)
 *  A1  src/transfer/types.ts esporta le costanti e TransferError del contratto (anche da crypto/phone/pc).
 *  A2  crypto.ts: generatePcIdentity, parseInvite, generatePhoneKeys, sasCode, sealPayload, openPayload, secretHash.
 *  A3  payload.ts: buildTransferPayload({ visit, patient, sections?, now }).
 *  A4  phone.ts: classe PhoneTransfer({ remote, now, newId, loadVisit }); pc.ts: classe PcReceiver({ remote, now,
 *      setTimer, clearTimer }), setTimer(fn, ms) → id come setTimeout.
 *  A5  Fake remoto (Agente 2) con la semantica della SQL, orologio iniettabile, più utenti (RLS owner).
 *  A6  L'invito corrente del PC (dopo la rigenerazione ogni 2 minuti) si legge da una proprietà `inviteText`.
 */
// oxlint-disable-next-line typescript/no-explicit-any
export type Obj = Record<string, any>

const loaders = import.meta.glob('../*.ts') as Record<string, () => Promise<unknown>>

async function mod(name: string): Promise<Obj | undefined> {
  const key = Object.keys(loaders).find((k) => k.endsWith(`/${name}.ts`))
  return key ? ((await loaders[key]()) as Obj) : undefined
}

function must<T>(v: T | undefined | null, what: string): T {
  if (v === undefined || v === null) throw new Error(`QA4: esportazione assente: ${what}`)
  return v
}

export interface Clock {
  now(): number
  set(t: number): void
  advance(ms: number): void
}

export function makeClock(start = Date.parse('2026-12-22T09:00:00Z')): Clock {
  let t = start
  return { now: () => t, set: (v) => (t = v), advance: (ms) => (t += ms) }
}

/** Server di prova: un remoto per ogni telefono (utente) e uno anonimo per i PC. */
export interface QaServer {
  phone(user?: string): Obj
  pc(): Obj
  raw: Obj
}

export interface QaApi {
  T: {
    INVITE_PREFIX: string
    INVITE_TTL_MS: number
    SESSION_TTL_MS: number
    PC_NOTE_TTL_MS: number
    MAX_CIPHERTEXT: number
    TransferError: new (code: string, message?: string) => Error & { code: string }
  }
  crypto: Obj
  buildTransferPayload(input: Obj): Obj
  PhoneTransfer: new (deps: Obj) => Obj
  PcReceiver: new (deps: Obj) => Obj
  makeServer(clock: Clock): QaServer
  /** true se payload.ts esiste (altrimenti il banco passa un costruttore provvisorio, vedi harness.ts). */
  hasPayload: boolean
  /** Invito corrente del PC (A6). */
  currentInvite(pc: Obj): string | undefined
}

let cached: QaApi | undefined

export async function loadQa(): Promise<QaApi> {
  if (cached) return cached
  const [types, crypto, payload, phone, pc] = await Promise.all([
    mod('types'),
    mod('crypto'),
    mod('payload'),
    mod('phone'),
    mod('pc'),
  ])
  const fake = (await mod('fakeRemote')) ?? (await mod('fake')) ?? (await mod('remoteFake'))
  const pick = (k: string) => types?.[k] ?? crypto?.[k] ?? phone?.[k] ?? pc?.[k]
  const T = {
    INVITE_PREFIX: must(pick('INVITE_PREFIX'), 'INVITE_PREFIX'),
    INVITE_TTL_MS: must(pick('INVITE_TTL_MS'), 'INVITE_TTL_MS'),
    SESSION_TTL_MS: must(pick('SESSION_TTL_MS'), 'SESSION_TTL_MS'),
    PC_NOTE_TTL_MS: must(pick('PC_NOTE_TTL_MS'), 'PC_NOTE_TTL_MS'),
    MAX_CIPHERTEXT: must(pick('MAX_CIPHERTEXT'), 'MAX_CIPHERTEXT'),
    TransferError: must(pick('TransferError'), 'TransferError'),
  }
  // A5 (verificata all'unione): FakeTransferServer(now) con client({ id, aal }) per il telefono e client() anonimo
  // per il PC.
  const makeServer = (clock: Clock): QaServer => {
    const f = must(fake, 'fakeRemote.ts')
    const raw: Obj = new (must(f.FakeTransferServer, 'FakeTransferServer'))(() => clock.now())
    return {
      phone: (user = 'utente-a') => raw.client({ id: user, aal: 'aal2' }),
      pc: () => raw.client(),
      raw,
    }
  }
  cached = {
    T,
    crypto: must(crypto, 'crypto.ts'),
    // Moduli che possono arrivare più tardi: l'errore scatta solo nello scenario che li usa.
    buildTransferPayload: (i: Obj) => must(payload?.buildTransferPayload, 'buildTransferPayload')(i),
    get PhoneTransfer() {
      return must(phone?.PhoneTransfer, 'PhoneTransfer')
    },
    get PcReceiver() {
      return must(pc?.PcReceiver, 'PcReceiver')
    },
    makeServer,
    hasPayload: typeof payload?.buildTransferPayload === 'function',
    currentInvite: (p) => p.inviteText ?? p.invite?.inviteText ?? p.currentInvite,
  }
  return cached
}
