/**
 * In poltrona, Fase 4 — remoto del PC (pagina pc.html): solo `fetch` POST alle RPC anonime della migrazione 0015
 * (`poltrona_pc_poll`, `poltrona_pc_take`, `poltrona_pc_end`) con la chiave pubblica anon.
 *
 * Niente supabase-js, niente token, niente cookie, niente storage, niente import da src/sync: il PC non ha mai
 * accesso all'account personale. Id e segreto viaggiano solo nel CORPO della richiesta (mai nell'indirizzo).
 */
import { fromB64 } from './encoding'
import type { PcPollResult, PcTakeResult, TransferRemote } from './remote'
import { TransferError, type TransferErrorCode } from './types'

const SERVER_CODES: readonly TransferErrorCode[] = [
  'sessione-scaduta',
  'sessione-revocata',
  'qr-non-valido',
  'troppe-postazioni',
  'troppo-grande',
  'gia-inviata',
]

/** Errore del server (PostgREST/supabase-js) → TransferError. I trigger della 0015 alzano il codice come messaggio. */
export function serverError(err: { message?: string; code?: string; status?: number } | null | undefined): TransferError {
  const m = err?.message ?? ''
  const hit = SERVER_CODES.find((c) => m.includes(c))
  if (hit) return new TransferError(hit)
  if (/fetch|network|Load failed|offline/i.test(m)) return new TransferError('rete-assente')
  if (err?.code === '42501' || err?.status === 401 || err?.status === 403 || /JWT|permission denied|row-level security/i.test(m)) {
    return new TransferError('non-autenticato')
  }
  if (err?.code === '23505') return new TransferError('gia-inviata') // chiave doppia (una nota per sessione)
  // Tabelle o funzioni del trasferimento assenti (migrazione 0015 non applicata): PostgREST PGRST202/PGRST205,
  // Postgres 42P01/42883, oppure 404 sull'RPC.
  if (['PGRST202', 'PGRST205', '42P01', '42883'].includes(err?.code ?? '') || err?.status === 404 || /could not find the (function|table)|does not exist/i.test(m)) {
    return new TransferError('servizio-non-attivo')
  }
  return new TransferError('errore-server')
}

export const phoneOnly = () => Promise.reject(new TransferError('errore-server', 'Metodo riservato al telefono.'))

/** Lettura dello stato restituito da poltrona_pc_poll. */
export function parsePoll(data: unknown): PcPollResult {
  const r = data as { status?: string; phone_pub?: string; expires_at?: string; pending?: { id: string; seq: number }[] } | null
  if (!r || r.status === 'waiting') return { status: 'waiting' }
  if (r.status === 'gone') return { status: 'gone' }
  if (r.status === 'paired' && typeof r.phone_pub === 'string' && typeof r.expires_at === 'string') {
    let phonePub: Uint8Array
    try {
      phonePub = fromB64(r.phone_pub)
    } catch {
      throw new TransferError('errore-server')
    }
    const pending = Array.isArray(r.pending)
      ? r.pending.filter((p) => p && typeof p.id === 'string' && Number.isInteger(p.seq)).map((p) => ({ id: p.id, seq: p.seq }))
      : []
    return { status: 'paired', phonePub, expiresAt: r.expires_at, pending }
  }
  throw new TransferError('errore-server')
}

export function parseTake(data: unknown): PcTakeResult {
  const r = data as { status?: string; seq?: number; ciphertext?: string } | null
  if (r?.status === 'ok' && typeof r.ciphertext === 'string' && Number.isInteger(r.seq)) {
    return { status: 'ok', seq: r.seq!, ciphertext: r.ciphertext }
  }
  if (r?.status === 'used') return { status: 'used' }
  if (r?.status === 'gone' || !r) return { status: 'gone' }
  throw new TransferError('errore-server')
}

/**
 * Remoto del PC: solo fetch POST a /rest/v1/rpc/<funzione> con la chiave anon (pubblica). `fetchImpl` per i test.
 * Niente cookie (`credentials: 'omit'`), niente cache, niente referrer.
 */
export function pcTransferRemote(url: string, anonKey: string, fetchImpl: typeof fetch = (...a) => globalThis.fetch(...a)): TransferRemote {
  if (!url || !anonKey) throw new TransferError('cloud-non-configurato')
  const base = url.replace(/\/+$/, '')
  async function rpc(fn: string, body: Record<string, string>): Promise<unknown> {
    let res: Response
    try {
      res = await fetchImpl(`${base}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        keepalive: fn === 'poltrona_pc_end',
      })
    } catch {
      throw new TransferError('rete-assente')
    }
    if (!res.ok) {
      let err: { message?: string; code?: string } = {}
      try {
        err = await res.json()
      } catch {
        /* corpo non JSON */
      }
      throw serverError({ ...err, status: res.status })
    }
    try {
      return await res.json()
    } catch {
      throw new TransferError('errore-server')
    }
  }
  return {
    createSession: phoneOnly,
    putTransfer: phoneOnly,
    revoke: phoneOnly,
    phoneStatus: phoneOnly,
    pcPoll: async (sessionId, secret) => parsePoll(await rpc('poltrona_pc_poll', { p_session: sessionId, p_secret: secret })),
    pcTake: async (sessionId, secret, transferId) =>
      parseTake(await rpc('poltrona_pc_take', { p_session: sessionId, p_secret: secret, p_transfer: transferId })),
    pcEnd: async (sessionId, secret) => {
      await rpc('poltrona_pc_end', { p_session: sessionId, p_secret: secret })
    },
  }
}
