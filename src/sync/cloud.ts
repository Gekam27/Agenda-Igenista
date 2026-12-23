/**
 * Collegamento a Supabase (UE): configurazione, accesso con secondo fattore
 * (TOTP) e adattatore SyncRemote. supabase-js si carica solo quando serve,
 * così l'avvio dell'app non rallenta per chi non usa la sincronizzazione.
 *
 * Configurazione: variabili VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY al
 * momento della build (la chiave "anon" è pubblica per natura: la protezione
 * sono le regole RLS e la cifratura lato client).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { within } from './within'
import { SYNC_PROTOCOL, type RemoteRecord, type SyncRemote } from './engine'

export const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL ?? ''
export const SUPABASE_ANON_KEY: string = import.meta.env.VITE_SUPABASE_ANON_KEY ?? ''
export const cloudConfigured = () => !!(SUPABASE_URL && SUPABASE_ANON_KEY)

const SESSION_KEY = 'agenda-sync-auth'

let clientP: Promise<SupabaseClient> | null = null
export function client(): Promise<SupabaseClient> {
  if (!cloudConfigured()) return Promise.reject(new Error('Sincronizzazione non configurata in questa versione.'))
  clientP ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { storageKey: SESSION_KEY, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    }),
  )
  return clientP
}

/** Rete assente: ogni browser lo dice a modo suo (Safari su iPhone: "Load failed"). */
export const isNetworkMessage = (m: string) =>
  /fetch|network|load failed|connection (was|appears)|could not connect|timed out/i.test(m)

function fail(error: { message: string } | null, fallback?: string): void {
  if (!error) return
  const m = error.message || fallback || 'Errore del servizio cloud.'
  if (/invalid login credentials/i.test(m)) throw new Error('Email o password non corrette.')
  if (/email not confirmed/i.test(m)) throw new Error("Conferma prima l'email: controlla la posta.")
  if (/signups? not allowed|signup.*disabled/i.test(m))
    throw new Error("Le iscrizioni sono chiuse: l'account si crea dal pannello di Supabase. Se ce l'hai già, accedi.")
  if (/already registered/i.test(m)) throw new Error('Esiste già un account con questa email: accedi.')
  if (/invalid totp|code.*(invalid|expired)/i.test(m)) throw new Error('Codice non valido o scaduto.')
  if (isNetworkMessage(m)) throw new Error('Nessuna connessione con il cloud.')
  if (/aggiorna_app|Aggiorna l'app/i.test(m)) throw new Error("Aggiorna l'app per continuare a sincronizzare: questa versione è troppo vecchia. Le modifiche restano su questo telefono.")
  throw new Error(m)
}

/** Cosa manca dopo email e password. */
export type AuthStep = 'confirm-email' | 'enroll' | 'challenge' | 'ok'

export interface CloudSession {
  userId: string
  email?: string
}

async function nextStep(sb: SupabaseClient): Promise<AuthStep> {
  const { data, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel()
  fail(error)
  if (data?.currentLevel === 'aal2') return 'ok'
  return data?.nextLevel === 'aal2' ? 'challenge' : 'enroll'
}

export async function signUp(email: string, password: string): Promise<AuthStep> {
  if (password.length < 12) throw new Error('La password del cloud deve avere almeno 12 caratteri.')
  const sb = await client()
  const { data, error } = await sb.auth.signUp({ email, password })
  fail(error)
  return data.session ? nextStep(sb) : 'confirm-email'
}

export async function signIn(email: string, password: string): Promise<AuthStep> {
  const sb = await client()
  const { error } = await sb.auth.signInWithPassword({ email, password })
  fail(error)
  return nextStep(sb)
}

/** Attiva l'app di autenticazione (Google Authenticator, Authy, Password di iPhone…). */
export async function enrollTotp(): Promise<{ factorId: string; qr: string; secret: string }> {
  const sb = await client()
  // Tentativi lasciati a metà: si tolgono, altrimenti il nome è già usato.
  const { data: list } = await sb.auth.mfa.listFactors()
  for (const f of list?.all ?? []) {
    if (f.factor_type === 'totp' && f.status === 'unverified') await sb.auth.mfa.unenroll({ factorId: f.id })
  }
  const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Agenda Igienista', issuer: 'Agenda Igienista' })
  fail(error)
  return { factorId: data!.id, qr: data!.totp.qr_code, secret: data!.totp.secret }
}

/** Verifica il codice a 6 cifre (dopo l'attivazione o a ogni accesso). */
export async function verifyTotp(code: string, factorId?: string): Promise<void> {
  const sb = await client()
  let id = factorId
  if (!id) {
    const { data, error } = await sb.auth.mfa.listFactors()
    fail(error)
    id = data?.totp.find((f) => f.status === 'verified')?.id
    if (!id) throw new Error('Nessuna app di autenticazione attiva su questo account.')
  }
  const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: id, code: code.replace(/\s/g, '') })
  fail(error)
}

/** Sessione valida col secondo fattore, o null. */
export async function currentSession(): Promise<CloudSession | null> {
  if (!cloudConfigured()) return null
  const sb = await client()
  const { data, error } = await sb.auth.getSession()
  // Accesso scaduto e rinnovo non riuscito per la rete: non è "accedi di nuovo", si riprova.
  if (error && (error.name === 'AuthRetryableFetchError' || isNetworkMessage(error.message))) throw new Error('Nessuna connessione con il cloud.')
  const s = data.session
  if (!s) return null
  if ((await nextStep(sb)) !== 'ok') return null
  return { userId: s.user.id, email: s.user.email }
}

/** Id dell'account presente su questo dispositivo, anche se manca ancora il secondo fattore. */
export async function signedInUser(): Promise<string | undefined> {
  if (!cloudConfigured()) return undefined
  const { data } = await (await client()).auth.getSession()
  return data.session?.user.id
}

/**
 * Toglie la sessione da questo dispositivo. Con la rete ferma non si resta ad aspettare la
 * risposta del server: dopo 3 secondi la sessione si toglie a mano.
 */
export async function signOut(): Promise<void> {
  if (!cloudConfigured()) return
  const out = client().then((sb) => sb.auth.signOut({ scope: 'local' }))
  const done = await within(3000, out.then(() => true, () => false))
  if (!done) (globalThis as { localStorage?: { removeItem(k: string): void } }).localStorage?.removeItem(SESSION_KEY)
}

/** Adattatore verso le tabelle `vaults`, `records` e il bucket `photos`. */
export async function supabaseRemote(): Promise<SyncRemote> {
  const sb = await client()
  const session = await currentSession()
  if (!session) throw new Error('Accedi di nuovo al cloud per sincronizzare.')
  const uid = session.userId
  const photos = () => sb.storage.from('photos')
  // Il server impone il protocollo (migrazione 0014)? Finché la migrazione non è stata
  // eseguita la colonna `proto` non esiste: inviarla romperebbe la sincronizzazione.
  let protoSupported = false
  const proto = () => (protoSupported ? { proto: SYNC_PROTOCOL } : {})
  return {
    async minProtocol() {
      const { data, error } = await sb.from('sync_config').select('min_protocol').maybeSingle()
      if (error) {
        // Solo "tabella inesistente" (migrazione 0014 non ancora eseguita); qualsiasi altro
        // errore (rete, permessi) ferma la sincronizzazione invece di spegnere la protezione.
        const code = (error as { code?: string }).code ?? ''
        if (code === 'PGRST205' || code === '42P01' || /schema cache|does not exist/i.test(error.message)) {
          protoSupported = false
          return 1
        }
        fail(error)
      }
      protoSupported = !!data
      return data ? Number(data.min_protocol) : 1
    },
    userId: () => uid,
    async getVault() {
      const { data, error } = await sb.from('vaults').select('record, dek_check, updated_at').maybeSingle()
      fail(error)
      return data ? { record: data.record, dekCheck: data.dek_check, updatedAt: data.updated_at } : null
    },
    async putVault(v) {
      const { error } = await sb
        .from('vaults')
        .upsert({ owner_id: uid, record: v.record, dek_check: v.dekCheck, updated_at: v.updatedAt, ...proto() })
      fail(error)
    },
    async push(records) {
      if (!records.length) return
      const { error } = await sb.from('records').upsert(
        records.map((r) => ({
          owner_id: uid,
          tbl: r.tbl,
          id: r.id,
          updated_at: r.updatedAt,
          deleted: r.deleted,
          payload: r.payload,
          ...proto(),
        })),
        { onConflict: 'owner_id,tbl,id' },
      )
      fail(error)
    },
    async getRecord(tbl, id) {
      const { data, error } = await sb.from('records').select('tbl, id, updated_at, deleted, payload, rev').eq('tbl', tbl).eq('id', id).maybeSingle()
      fail(error)
      return data ? { tbl: data.tbl, id: data.id, updatedAt: data.updated_at, deleted: data.deleted, payload: data.payload, rev: Number(data.rev) } : undefined
    },
    async pull(after, limit) {
      const { data, error } = await sb
        .from('records')
        .select('tbl, id, updated_at, deleted, payload, rev')
        .gt('rev', after)
        .order('rev')
        .limit(limit)
      fail(error)
      return (data ?? []).map(
        (r): RemoteRecord => ({ tbl: r.tbl, id: r.id, updatedAt: r.updated_at, deleted: r.deleted, payload: r.payload, rev: Number(r.rev) }),
      )
    },
    async putBlob(path, bytes) {
      const { error } = await photos().upload(path, new Blob([bytes], { type: 'application/octet-stream' }), {
        upsert: true,
        contentType: 'application/octet-stream',
      })
      fail(error)
    },
    async getBlob(path) {
      const { data, error } = await photos().download(path)
      if (error) {
        if (/not.?found|404|400/i.test(error.message + ((error as { status?: number }).status ?? ''))) return undefined
        fail(error)
      }
      return data ? new Uint8Array(await data.arrayBuffer()) : undefined
    },
    async removeBlobs(paths) {
      const { error } = await photos().remove(paths)
      fail(error)
    },
    async listBlobs(prefix) {
      const { data, error } = await photos().list(prefix, { limit: 1000 })
      fail(error)
      // Le cartelle tornano con id null; i file con updated_at.
      return (Array.isArray(data) ? data : []).map((e) => ({ name: e.name, folder: e.id === null, updatedAt: e.updated_at ?? undefined }))
    },
  }
}
