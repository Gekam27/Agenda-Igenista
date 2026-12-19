// Supabase Edge Function: apre il pagamento Stripe (Checkout) per abbonarsi.
// Chiamata dall'app con l'utente collegato (Verify JWT acceso).
// Corpo: { piano: 'base'|'completo'|'fondatrici', periodo: 'mese'|'anno', ritorno?: url }
// Risposta: { url } della pagina di pagamento Stripe.
//
// I giorni di prova rimasti non si perdono: il primo addebito arriva a fine prova.
// Segreti: STRIPE_SECRET_KEY, STRIPE_PRICE_*, APP_ORIGINS, FONDATRICI_APERTE (1 = sì).
import { priceFor, priceTableFromEnv, safeReturnUrl, trialEndForCheckout, type Interval, type PaidPlan } from '../_shared/abbonamenti.ts'
import { adminClient, appOrigins, callerOwner, cors, json, stripeClient } from '../_shared/server.ts'

const PLANS: PaidPlan[] = ['base', 'completo', 'fondatrici']
const INTERVALS: Interval[] = ['mese', 'anno']

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) })
  if (req.method !== 'POST') return json(req, { error: 'metodo non ammesso' }, 405)
  const sb = adminClient()
  const caller = await callerOwner(req, sb)
  if ('error' in caller) return json(req, { error: caller.error }, caller.status)

  const body = await req.json().catch(() => ({}))
  const plan = body.piano as PaidPlan
  const interval = body.periodo as Interval
  if (!PLANS.includes(plan) || !INTERVALS.includes(interval)) return json(req, { error: 'piano non valido' }, 400)
  if (plan === 'fondatrici' && Deno.env.get('FONDATRICI_APERTE') !== '1') return json(req, { error: 'offerta fondatrici chiusa' }, 400)
  const price = priceFor(priceTableFromEnv((n) => Deno.env.get(n)), plan, interval)
  if (!price) return json(req, { error: 'prezzo non configurato' }, 500)

  const { data: current } = await sb.from('subscriptions').select('*').eq('org_id', caller.orgId).maybeSingle()
  if (current?.stripe_subscription_id && ['active', 'past_due', 'trialing'].includes(current.status) && current.plan !== 'prova') {
    return json(req, { error: 'abbonamento già attivo: usa "Gestisci abbonamento"' }, 409)
  }

  const stripe = stripeClient()
  let customer = current?.stripe_customer_id as string | undefined
  if (!customer) {
    const c = await stripe.customers.create(
      { email: caller.email, metadata: { org_id: caller.orgId, user_id: caller.userId }, preferred_locales: ['it'] },
      { idempotencyKey: `cliente-${caller.orgId}` },
    )
    customer = c.id
    await sb.from('subscriptions').update({ stripe_customer_id: customer }).eq('org_id', caller.orgId)
  }

  const origins = appOrigins()
  const home = (origins[0] ?? 'https://example.invalid') + '/'
  const back = safeReturnUrl(body.ritorno, origins, home + '#/abbonamento')
  const trialEnd = current?.plan === 'prova' ? trialEndForCheckout(current.trial_ends_at, new Date()) : undefined

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer,
    line_items: [{ price, quantity: 1 }],
    locale: 'it',
    client_reference_id: caller.orgId,
    // Dati per la fattura elettronica: li chiede l'app (billing_profiles), non Stripe.
    billing_address_collection: 'auto',
    allow_promotion_codes: true,
    subscription_data: { metadata: { org_id: caller.orgId }, ...(trialEnd ? { trial_end: trialEnd } : {}) },
    metadata: { org_id: caller.orgId },
    success_url: back + (back.includes('?') ? '&' : '?') + 'esito=ok',
    cancel_url: back,
  })
  return json(req, { url: session.url })
})
