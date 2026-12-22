/**
 * SOLO PER I TEST di phone.ts/pc.ts (agente 1): remoto in memoria minimo. Il fake con la semantica completa della SQL
 * è fakeRemote.ts (agente 2). Non usare nell'app.
 */
import { secretHash } from './crypto'
import { equalBytes } from './encoding'
import type { PcPollResult, PcTakeResult, PhoneStatus, TransferRemote } from './remote'
import { MAX_CIPHERTEXT, TransferError } from './types'

interface Sess {
  id: string
  hash: Uint8Array
  phonePub: Uint8Array
  expiresAt: number
  revoked: boolean
  failures: number
  pcSeenAt?: number
  takenAt?: number
}

export function memoryRemote(now: () => number) {
  const sessions = new Map<string, Sess>()
  const transfers = new Map<string, { id: string; sessionId: string; seq: number; ciphertext: string }>()
  let offline = false
  const net = () => {
    if (offline) throw new TypeError('Failed to fetch')
  }
  const live = (s?: Sess) => s && !s.revoked && s.expiresAt > now()
  async function check(id: string, secret: string): Promise<Sess | null> {
    const s = sessions.get(id)
    if (!s) return null
    if (!equalBytes(await secretHash(secret), s.hash)) {
      s.failures++
      if (s.failures >= 5) s.revoked = true
      return null
    }
    return s
  }
  const remote: TransferRemote = {
    async createSession(r) {
      net()
      if (sessions.has(r.id)) throw new TransferError('errore-server')
      if ([...sessions.values()].filter(live).length >= 3) throw new TransferError('troppe-postazioni')
      sessions.set(r.id, { id: r.id, hash: r.pcSecretHash, phonePub: r.phonePub, expiresAt: Date.parse(r.expiresAt), revoked: false, failures: 0 })
    },
    async putTransfer(r) {
      net()
      const s = sessions.get(r.sessionId)
      if (!live(s)) throw new TransferError(s?.revoked ? 'sessione-revocata' : 'sessione-scaduta')
      if (r.ciphertext.length > MAX_CIPHERTEXT) throw new TransferError('troppo-grande')
      if ([...transfers.values()].some((t) => t.sessionId === r.sessionId && t.seq === r.seq) || s!.takenAt) throw new TransferError('gia-inviata')
      transfers.set(r.id, { ...r })
    },
    async revoke(id) {
      net()
      const s = sessions.get(id)
      if (!s) return
      s.revoked = true
      for (const [k, t] of transfers) if (t.sessionId === id) transfers.delete(k)
    },
    async phoneStatus(id): Promise<PhoneStatus | null> {
      net()
      const s = sessions.get(id)
      if (!s) return null
      return {
        revoked: s.revoked,
        expiresAt: new Date(s.expiresAt).toISOString(),
        pcSeenAt: s.pcSeenAt ? new Date(s.pcSeenAt).toISOString() : undefined,
        takenAt: s.takenAt ? new Date(s.takenAt).toISOString() : undefined,
        pending: [...transfers.values()].filter((t) => t.sessionId === id).length,
      }
    },
    async pcPoll(id, secret): Promise<PcPollResult> {
      net()
      if (!sessions.has(id)) return { status: 'waiting' }
      const s = await check(id, secret)
      if (!live(s ?? undefined)) return { status: 'gone' }
      s!.pcSeenAt = now()
      return {
        status: 'paired',
        phonePub: s!.phonePub,
        expiresAt: new Date(s!.expiresAt).toISOString(),
        pending: [...transfers.values()].filter((t) => t.sessionId === id).map((t) => ({ id: t.id, seq: t.seq })),
      }
    },
    async pcTake(id, secret, transferId): Promise<PcTakeResult> {
      net()
      const s = await check(id, secret)
      if (!live(s ?? undefined)) return { status: 'gone' }
      const t = transfers.get(transferId)
      if (!t || t.sessionId !== id) return { status: 'used' }
      transfers.delete(transferId)
      s!.takenAt = now()
      return { status: 'ok', seq: t.seq, ciphertext: t.ciphertext }
    },
    async pcEnd(id, secret) {
      net()
      const s = await check(id, secret)
      if (s) s.revoked = true
    },
  }
  return {
    remote,
    sessions,
    transfers,
    setOffline(v: boolean) {
      offline = v
    },
  }
}
