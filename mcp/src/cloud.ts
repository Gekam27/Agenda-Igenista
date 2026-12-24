/**
 * Collegamento del PC alla sincronizzazione cifrata (Supabase UE), come un
 * altro telefono: legge i dati e scrive SOLO le note dell'AI (tabella aiNotes).
 *
 * Il server vede solo testo cifrato (doppia cifratura, AAD "sync:<tabella>:<id>:v1"),
 * esattamente come per i telefoni: vedi src/sync/engine.ts.
 *
 * Sul PC restano, in un file solo leggibile dall'utente:
 * - la cassaforte (DEK incartata: senza frase segreta non serve a nulla);
 * - il "refresh token" del cloud, CIFRATO con la DEK. Così l'accesso col
 *   secondo fattore si fa una volta sola, e senza frase segreta il file non apre niente.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { aad, decryptJson, encryptJson } from '../../src/data/crypto/crypto'
import type { AiNote } from '../../src/data/types'
import type { RemoteRecord, RemoteVault } from '../../src/sync/engine'
import { decodeTables, TABLES, type Dataset, type Row } from './backup'

/** La parte del cloud che serve al PC. */
export interface CloudRemote {
  getVault(): Promise<RemoteVault | null>
  pull(afterRev: number, limit: number): Promise<RemoteRecord[]>
  push(records: Omit<RemoteRecord, 'rev'>[]): Promise<void>
}

/** Accesso al cloud: la prima volta con email, password e codice; poi col token salvato. */
export interface CloudAuth {
  signIn(email: string, password: string, totp: string): Promise<{ remote: CloudRemote; refreshToken: string }>
  resume(refreshToken: string): Promise<{ remote: CloudRemote; refreshToken: string }>
}

export interface CloudState {
  v: 1
  email?: string
  /** Record della cassaforte del cloud (nessun segreto in chiaro). */
  vault: unknown
  /** Refresh token cifrato con la DEK. */
  session: string
}

const SESSION_AAD = aad('mcp', 'sessione')
const CHECK_AAD = aad('vault', 'check')
const PULL_BATCH = 500
/** Lo stesso di SYNC_PROTOCOL (src/sync/engine.ts), copiato per non portarsi dietro Dexie. */
export const PROTOCOL = 3

export async function readState(path: string): Promise<CloudState | null> {
  try {
    const s = JSON.parse(await readFile(path, 'utf8')) as CloudState
    return s?.v === 1 && s.vault && typeof s.session === 'string' ? s : null
  } catch {
    return null
  }
}

export async function writeState(path: string, state: CloudState): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.tmp`
  await writeFile(tmp, JSON.stringify(state), { mode: 0o600 })
  await rename(tmp, path)
}

export const sealToken = (dek: CryptoKey, token: string) => encryptJson(dek, token, SESSION_AAD)
export const openToken = (dek: CryptoKey, sealed: string) => decryptJson<string>(dek, sealed, SESSION_AAD)

/** Controlla che la cassaforte del cloud sia la stessa agenda (stessa DEK). */
export async function sameDek(dek: CryptoKey, check: string): Promise<boolean> {
  try {
    return (await decryptJson<string>(dek, check, CHECK_AAD)) === 'agenda-igienista'
  } catch {
    return false
  }
}

/** Scarica tutto e decifra le tabelle che servono (le foto no). */
export async function pullAll(remote: CloudRemote, dek: CryptoKey): Promise<Dataset> {
  const latest = new Map<string, RemoteRecord>()
  let cursor = 0
  for (;;) {
    const recs = await remote.pull(cursor, PULL_BATCH)
    for (const r of recs) {
      latest.set(`${r.tbl}:${r.id}`, r)
      cursor = Math.max(cursor, r.rev)
    }
    if (recs.length < PULL_BATCH) break
  }
  const tables: Record<string, Row[]> = {}
  for (const r of latest.values()) {
    if (r.deleted || !(TABLES as readonly string[]).includes(r.tbl)) continue
    const row = await decryptJson<Row>(dek, r.payload, aad(`sync:${r.tbl}`, r.id))
    ;(tables[r.tbl] ??= []).push(row)
  }
  return decodeTables(tables, dek, new Date().toISOString())
}

/** Id stabile (formato UUID) per una nota: rifare l'attività sovrascrive invece di duplicare. */
export function noteId(kind: AiNote['kind'], date: string, appointmentId?: string): string {
  const h = createHash('sha256').update(`agenda-igienista:ai:${kind}:${date}:${appointmentId ?? ''}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** Cifra una nota come farebbe il telefono (riga IndexedDB) e poi per il cloud. */
export async function encodeAiNote(dek: CryptoKey, note: AiNote): Promise<Omit<RemoteRecord, 'rev'>> {
  const { id, createdAt, updatedAt, date, patientId, appointmentId, ...secret } = note
  const row: Record<string, unknown> = { id, createdAt, updatedAt, date, payload: await encryptJson(dek, secret, aad('aiNotes', id)) }
  if (patientId) row.patientId = patientId
  if (appointmentId) row.appointmentId = appointmentId
  return { tbl: 'aiNotes', id, updatedAt, deleted: false, payload: await encryptJson(dek, row, aad('sync:aiNotes', id)) }
}

// ---------------- Supabase vero ----------------

function fail(error: { message: string } | null): void {
  if (!error) return
  const m = error.message || 'Errore del cloud.'
  if (/invalid login credentials/i.test(m)) throw new Error('Email o password del cloud non corrette.')
  if (/invalid totp|code.*(invalid|expired)/i.test(m)) throw new Error('Codice a 6 cifre non valido o scaduto.')
  if (/refresh token/i.test(m)) throw new Error('Accesso al cloud scaduto: ricollega il PC dalla pagina di sblocco.')
  if (/fetch|network/i.test(m)) throw new Error('Nessuna connessione con il cloud.')
  throw new Error(m)
}

export function supabaseAuth(url: string, anonKey: string): CloudAuth {
  async function client() {
    const { createClient } = await import('@supabase/supabase-js')
    return createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
  }
  type SB = Awaited<ReturnType<typeof client>>

  /**
   * Il server può chiedere un protocollo minimo (migrazione 0014): senza `proto` la nota varrebbe come scritta da
   * un'app vecchia. Finché la migrazione non c'è la colonna non esiste e non va inviata.
   */
  async function proto(sb: SB): Promise<{ proto?: number }> {
    const { data, error } = await sb.from('sync_config').select('min_protocol').maybeSingle()
    if (error && !['PGRST205', '42P01'].includes(error.code) && !/schema cache|does not exist/i.test(error.message)) fail(error)
    return data ? { proto: PROTOCOL } : {}
  }

  function remoteFor(sb: SB, uid: string): CloudRemote {
    return {
      async getVault() {
        const { data, error } = await sb.from('vaults').select('record, dek_check, updated_at').maybeSingle()
        fail(error)
        return data ? { record: data.record, dekCheck: data.dek_check, updatedAt: data.updated_at } : null
      },
      async pull(after, limit) {
        const { data, error } = await sb
          .from('records')
          .select('tbl, id, updated_at, deleted, payload, rev')
          .gt('rev', after)
          .order('rev')
          .limit(limit)
        fail(error)
        return (data ?? []).map((r) => ({
          tbl: r.tbl,
          id: r.id,
          updatedAt: r.updated_at,
          deleted: r.deleted,
          payload: r.payload,
          rev: Number(r.rev),
        }))
      },
      async push(records) {
        // Il PC scrive SOLO note dell'AI: qualsiasi altra tabella è un errore di programma.
        if (records.some((r) => r.tbl !== 'aiNotes')) throw new Error('Il PC può scrivere solo le note dell’AI.')
        const line = await proto(sb)
        const { error } = await sb.from('records').upsert(
          records.map((r) => ({ ...line, owner_id: uid, tbl: r.tbl, id: r.id, updated_at: r.updatedAt, deleted: r.deleted, payload: r.payload })),
          { onConflict: 'owner_id,tbl,id' },
        )
        fail(error)
      },
    }
  }

  async function ready(sb: SB) {
    const { data, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel()
    fail(error)
    if (data?.currentLevel !== 'aal2') throw new Error('Serve il codice a 6 cifre dell’app di autenticazione.')
    const { data: s } = await sb.auth.getSession()
    if (!s.session) throw new Error('Accesso al cloud non riuscito.')
    return { remote: remoteFor(sb, s.session.user.id), refreshToken: s.session.refresh_token }
  }

  return {
    async signIn(email, password, totp) {
      const sb = await client()
      const { error } = await sb.auth.signInWithPassword({ email, password })
      fail(error)
      const { data: factors, error: e2 } = await sb.auth.mfa.listFactors()
      fail(e2)
      const id = factors?.totp.find((f) => f.status === 'verified')?.id
      if (!id) throw new Error('Attiva prima il secondo fattore dall’app sul telefono (Impostazioni › Sincronizzazione).')
      const { error: e3 } = await sb.auth.mfa.challengeAndVerify({ factorId: id, code: totp.replace(/\s/g, '') })
      fail(e3)
      return ready(sb)
    },
    async resume(refreshToken) {
      const sb = await client()
      const { error } = await sb.auth.refreshSession({ refresh_token: refreshToken })
      fail(error)
      return ready(sb)
    },
  }
}
