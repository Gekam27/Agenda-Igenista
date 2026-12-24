// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parsePoll, pcTransferRemote, serverError } from './pcRemote'
import { phoneRemoteFrom, type PhoneSupabase } from './supabaseRemote'
import { TransferError } from './types'

const SID = '11111111-1111-4111-8111-111111111111'

describe('remoto del PC (fetch anonimo)', () => {
  it('POST con chiave anon, segreto solo nel corpo, niente cookie', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const f = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ status: 'paired', phone_pub: 'BA' + 'A'.repeat(85), expires_at: '2026-12-22T10:00:00Z', pending: [{ id: 'x', seq: 1 }] }), { status: 200 })
    }) as unknown as typeof fetch
    const r = pcTransferRemote('http://127.0.0.1:3000/', 'anon-finta', f)
    const res = await r.pcPoll(SID, 'segreto-sintetico-123456')
    expect(res.status).toBe('paired')
    if (res.status === 'paired') {
      expect(res.phonePub.length).toBe(65)
      expect(res.pending).toEqual([{ id: 'x', seq: 1 }])
    }
    expect(calls[0].url).toBe('http://127.0.0.1:3000/rest/v1/rpc/poltrona_pc_poll')
    expect(calls[0].url).not.toContain('segreto')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.credentials).toBe('omit')
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ p_session: SID, p_secret: 'segreto-sintetico-123456' })
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer anon-finta')
    await expect(r.createSession({ id: SID, pcSecretHash: new Uint8Array(16), phonePub: new Uint8Array(65), expiresAt: '' })).rejects.toThrow(TransferError)
  })
  it('base64 di Postgres con a capo', () => {
    const b64 = 'B' + 'A'.repeat(75) + '\n' + 'A'.repeat(11) + '='
    const r = parsePoll({ status: 'paired', phone_pub: b64, expires_at: 'x', pending: [] })
    expect(r.status === 'paired' && r.phonePub.length).toBe(65)
  })
  it('rete assente ed errori HTTP', async () => {
    const down = pcTransferRemote('http://x', 'k', (async () => {
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch)
    await expect(down.pcPoll(SID, 's')).rejects.toMatchObject({ code: 'rete-assente' })
    const err = pcTransferRemote('http://x', 'k', (async () => new Response('{"message":"boom"}', { status: 500 })) as unknown as typeof fetch)
    await expect(err.pcTake(SID, 's', 't')).rejects.toMatchObject({ code: 'errore-server' })
    expect(() => pcTransferRemote('', 'k')).toThrow(TransferError)
  })
  it('take e end', async () => {
    const answers = [{ status: 'ok', seq: 1, ciphertext: 'abc' }, { status: 'used' }, { status: 'gone' }, { status: 'gone' }]
    const r = pcTransferRemote('http://x', 'k', (async () => new Response(JSON.stringify(answers.shift()))) as unknown as typeof fetch)
    expect(await r.pcTake(SID, 's', 't')).toEqual({ status: 'ok', seq: 1, ciphertext: 'abc' })
    expect(await r.pcTake(SID, 's', 't')).toEqual({ status: 'used' })
    expect(await r.pcTake(SID, 's', 't')).toEqual({ status: 'gone' })
    await r.pcEnd(SID, 's')
  })
})

describe('errori del server', () => {
  it('codici dei trigger 0015', () => {
    expect(serverError({ message: 'troppe-postazioni' }).code).toBe('troppe-postazioni')
    expect(serverError({ message: 'gia-inviata' }).code).toBe('gia-inviata')
    expect(serverError({ message: 'new row violates row-level security policy' }).code).toBe('non-autenticato')
    expect(serverError({ message: 'TypeError: Failed to fetch' }).code).toBe('rete-assente')
    expect(serverError({ message: 'altro' }).code).toBe('errore-server')
  })

  it('migrazione 0015 non applicata: "non ancora attivo", non un errore generico', () => {
    expect(serverError({ code: 'PGRST202', message: 'Could not find the function public.poltrona_pc_poll(p_secret, p_session) in the schema cache' }).code).toBe('servizio-non-attivo')
    expect(serverError({ code: 'PGRST205', message: "Could not find the table 'public.poltrona_sessions' in the schema cache" }).code).toBe('servizio-non-attivo')
    expect(serverError({ code: '42P01', message: 'relation "public.poltrona_sessions" does not exist' }).code).toBe('servizio-non-attivo')
    expect(serverError({ message: '', status: 404 }).code).toBe('servizio-non-attivo')
  })
})

describe('remoto del telefono (supabase-js)', () => {
  function fakeSb() {
    const ops: unknown[] = []
    const sb: PhoneSupabase = {
      from: (table) => ({
        insert: async (row) => (ops.push(['insert', table, row]), { error: null }),
        update: (row) => ({ eq: async (c, v) => (ops.push(['update', table, row, c, v]), { error: null }) }),
      }),
      rpc: async (fn, args) => (ops.push(['rpc', fn, args]), { data: { revoked: false, expires_at: 'e', pc_seen_at: null, taken_at: 't', pending: 0 }, error: null }),
    }
    return { sb, ops }
  }
  it('righe e bytea in esadecimale', async () => {
    const { sb, ops } = fakeSb()
    const r = phoneRemoteFrom(sb)
    await r.createSession({ id: SID, pcSecretHash: new Uint8Array(16).fill(0xab), phonePub: new Uint8Array(65).fill(4), expiresAt: '2026-12-22T10:00:00Z' })
    await r.putTransfer({ id: 't1', sessionId: SID, seq: 1, ciphertext: 'c' })
    await r.revoke(SID)
    expect(await r.phoneStatus(SID)).toEqual({ revoked: false, expiresAt: 'e', pcSeenAt: undefined, takenAt: 't', pending: 0 })
    expect(ops[0]).toEqual(['insert', 'poltrona_sessions', { id: SID, pc_secret_hash: '\\x' + 'ab'.repeat(16), phone_pub: '\\x' + '04'.repeat(65), expires_at: '2026-12-22T10:00:00Z' }])
    expect(ops[1]).toEqual(['insert', 'poltrona_transfers', { id: 't1', session_id: SID, seq: 1, ciphertext: 'c' }])
    expect(ops[2]).toEqual(['update', 'poltrona_sessions', { revoked: true }, 'id', SID])
    expect(ops[3]).toEqual(['rpc', 'poltrona_phone_status', { p_session: SID }])
    await expect(r.pcPoll(SID, 's')).rejects.toThrow(TransferError)
  })
  it('errore del trigger → codice', async () => {
    const sb: PhoneSupabase = {
      from: () => ({ insert: async () => ({ error: { message: 'troppe-postazioni' } }), update: () => ({ eq: async () => ({ error: null }) }) }),
      rpc: async () => ({ data: null, error: null }),
    }
    const r = phoneRemoteFrom(sb)
    await expect(r.createSession({ id: SID, pcSecretHash: new Uint8Array(16), phonePub: new Uint8Array(65), expiresAt: '' })).rejects.toMatchObject({ code: 'troppe-postazioni' })
    expect(await r.phoneStatus(SID)).toBeNull()
  })
})
