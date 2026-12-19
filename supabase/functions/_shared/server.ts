// Aiuti comuni alle funzioni server (Deno) della piattaforma.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import Stripe from 'npm:stripe@18'

export function adminClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

export function stripeClient(): Stripe {
  const key = Deno.env.get('STRIPE_SECRET_KEY')
  if (!key) throw new Error('manca STRIPE_SECRET_KEY')
  return new Stripe(key, { httpClient: Stripe.createFetchHttpClient() })
}

/** Indirizzi da cui l'app chiama (APP_ORIGINS="https://app.it,https://prova.app.it"). */
export function appOrigins(): string[] {
  return (Deno.env.get('APP_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
}

export function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? ''
  const allowed = appOrigins()
  return {
    'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0] ?? 'null',
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } })
}

/**
 * Utente che chiama, verificato da Supabase, con il secondo fattore (aal2) e titolare
 * della sua organizzazione personale. Abbonamenti e pagamenti li gestisce solo lei.
 */
export async function callerOwner(req: Request, sb: SupabaseClient): Promise<
  { userId: string; email: string; orgId: string } | { error: string; status: number }
> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) return { error: 'accesso richiesto', status: 401 }
  const { data, error } = await sb.auth.getUser(token)
  if (error || !data.user) return { error: 'accesso richiesto', status: 401 }
  let aal = ''
  try {
    aal = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).aal ?? ''
  } catch { /* token già verificato sopra: qui solo il livello */ }
  if (aal !== 'aal2') return { error: 'serve il codice di verifica (secondo fattore)', status: 403 }
  const { data: orgId } = await sb.rpc('personal_org', { uid: data.user.id })
  if (!orgId) return { error: 'organizzazione non trovata', status: 404 }
  return { userId: data.user.id, email: data.user.email ?? '', orgId: orgId as string }
}
