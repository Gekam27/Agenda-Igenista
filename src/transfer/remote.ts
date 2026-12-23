/**
 * Confine con il server per il trasferimento (contratto Fase 4). Implementazioni: Supabase (supabaseRemote.ts) e
 * fake in memoria con la stessa semantica della SQL (fakeRemote.ts).
 */
export type PcPollResult =
  | { status: 'waiting' }
  | { status: 'gone' }
  | { status: 'paired'; phonePub: Uint8Array; expiresAt: string; pending: { id: string; seq: number }[] }

export type PcTakeResult = { status: 'ok'; seq: number; ciphertext: string } | { status: 'used' } | { status: 'gone' }

export interface PhoneStatus {
  revoked: boolean
  expiresAt: string
  pcSeenAt?: string
  takenAt?: string
  pending: number
}

export interface TransferRemote {
  // telefono: utente autenticato aal2, RLS owner
  createSession(r: { id: string; pcSecretHash: Uint8Array; phonePub: Uint8Array; expiresAt: string }): Promise<void>
  putTransfer(r: { id: string; sessionId: string; seq: number; ciphertext: string }): Promise<void>
  revoke(sessionId: string): Promise<void>
  phoneStatus(sessionId: string): Promise<PhoneStatus | null>
  // PC: anonimo, solo RPC POST protette dal segreto
  pcPoll(sessionId: string, secret: string): Promise<PcPollResult>
  pcTake(sessionId: string, secret: string, transferId: string): Promise<PcTakeResult>
  pcEnd(sessionId: string, secret: string): Promise<void>
}
