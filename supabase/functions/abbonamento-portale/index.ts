// Supabase Edge Function: apre il portale clienti di Stripe (cambio carta, cambio
// piano, disdetta in un clic, ricevute). Verify JWT acceso.
// Corpo: { ritorno?: url }. Risposta: { url }.
import { safeReturnUrl } from '../_shared/abbonamenti.ts'
import { adminClient, appOrigins, callerOwner, cors, json, stripeClient } from '../_shared/server.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) })
  if (req.method !== 'POST') return json(req, { error: 'metodo non ammesso' }, 405)
  const sb = adminClient()
  const caller = await callerOwner(req, sb)
  if ('error' in caller) return json(req, { error: caller.error }, caller.status)
  const { data: current } = await sb.from('subscriptions').select('stripe_customer_id').eq('org_id', caller.orgId).maybeSingle()
  if (!current?.stripe_customer_id) return json(req, { error: 'nessun abbonamento da gestire' }, 404)
  const body = await req.json().catch(() => ({}))
  const origins = appOrigins()
  const back = safeReturnUrl(body.ritorno, origins, (origins[0] ?? 'https://example.invalid') + '/#/abbonamento')
  const session = await stripeClient().billingPortal.sessions.create({
    customer: current.stripe_customer_id,
    return_url: back,
    locale: 'it',
  })
  return json(req, { url: session.url })
})
