/**
 * In poltrona, Fase 4 — remoto Supabase del TELEFONO (migrazione 0015, NON applicata alla produzione).
 *
 * Usa il client supabase-js già autenticato (aal2) di src/sync/cloud.ts: RLS owner + aal2 sulle tabelle
 * `poltrona_sessions` / `poltrona_transfers`, stato con la RPC `poltrona_phone_status`. I metodi del PC qui non
 * esistono: la pagina PC usa pcRemote.ts (solo fetch anonimo) e non importa questo file.
 */
import { toHex } from './encoding'
import { serverError } from './pcRemote'
import type { PhoneStatus, TransferRemote } from './remote'
import { TransferError } from './types'

/** bytea per PostgREST: formato esadecimale di Postgres. */
const bytea = (b: Uint8Array) => `\\x${toHex(b)}`

const pcOnly = () => Promise.reject(new TransferError('errore-server', 'Metodo riservato alla pagina PC.'))

/** Il minimo di supabase-js che serve al telefono (per i test basta un oggetto con la stessa forma). */
export interface PhoneSupabase {
  from(table: string): {
    insert(row: Record<string, unknown>): PromiseLike<{ error: { message: string; code?: string } | null }>
    update(row: Record<string, unknown>): { eq(col: string, v: string): PromiseLike<{ error: { message: string; code?: string } | null }> }
  }
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>
}

/** Remoto del telefono su un client supabase-js autenticato (aal2). */
export function phoneRemoteFrom(sb: PhoneSupabase): TransferRemote {
  const run = async (p: PromiseLike<{ error: { message: string; code?: string } | null }>) => {
    let r
    try {
      r = await p
    } catch (e) {
      throw serverError({ message: e instanceof Error ? e.message : String(e) })
    }
    if (r.error) throw serverError(r.error)
  }
  return {
    createSession: (r) =>
      run(
        sb.from('poltrona_sessions').insert({
          id: r.id,
          pc_secret_hash: bytea(r.pcSecretHash),
          phone_pub: bytea(r.phonePub),
          expires_at: r.expiresAt,
        }),
      ),
    putTransfer: (r) => run(sb.from('poltrona_transfers').insert({ id: r.id, session_id: r.sessionId, seq: r.seq, ciphertext: r.ciphertext })),
    revoke: (id) => run(sb.from('poltrona_sessions').update({ revoked: true }).eq('id', id)),
    phoneStatus: async (id): Promise<PhoneStatus | null> => {
      let r
      try {
        r = await sb.rpc('poltrona_phone_status', { p_session: id })
      } catch (e) {
        throw serverError({ message: e instanceof Error ? e.message : String(e) })
      }
      if (r.error) throw serverError(r.error)
      const d = r.data as { revoked?: boolean; expires_at?: string; pc_seen_at?: string | null; taken_at?: string | null; pending?: number } | null
      if (!d || typeof d.expires_at !== 'string') return null
      return {
        revoked: !!d.revoked,
        expiresAt: d.expires_at,
        pcSeenAt: d.pc_seen_at ?? undefined,
        takenAt: d.taken_at ?? undefined,
        pending: Number(d.pending ?? 0),
      }
    },
    pcPoll: pcOnly,
    pcTake: pcOnly,
    pcEnd: pcOnly,
  }
}

/**
 * Remoto del telefono con l'accesso cloud dell'app. Errori chiari: `cloud-non-configurato` se la build non ha il
 * cloud, `non-autenticato` senza sessione aal2 (accesso con il secondo fattore).
 */
export async function phoneTransferRemote(): Promise<TransferRemote> {
  const cloud = await import('../sync/cloud')
  if (!cloud.cloudConfigured()) throw new TransferError('cloud-non-configurato')
  let session
  try {
    session = await cloud.currentSession()
  } catch {
    throw new TransferError('rete-assente')
  }
  if (!session) throw new TransferError('non-autenticato')
  return phoneRemoteFrom((await cloud.client()) as unknown as PhoneSupabase)
}
