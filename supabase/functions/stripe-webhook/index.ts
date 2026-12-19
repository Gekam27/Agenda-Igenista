// Supabase Edge Function: riceve gli eventi di Stripe e aggiorna abbonamenti e
// fatture da emettere. "Verify JWT" va SPENTO: l'autenticità la garantisce la
// firma di Stripe (STRIPE_WEBHOOK_SECRET), controllata su ogni chiamata.
//
// Eventi da attivare nel webhook Stripe:
//   checkout.session.completed, customer.subscription.created,
//   customer.subscription.updated, customer.subscription.deleted, invoice.paid
//
// Ogni evento si elabora una volta sola (tabella stripe_events). Se qualcosa
// fallisce si risponde 500 e Stripe riprova da solo per giorni.
import Stripe from 'npm:stripe@18'
import { priceTableFromEnv, splitVat, subscriptionRowFromStripe, type StripeSubscriptionLike } from '../_shared/abbonamenti.ts'
import { adminClient, stripeClient } from '../_shared/server.ts'

const cryptoProvider = Stripe.createSubtleCryptoProvider()

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('no', { status: 405 })
  const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET')
  const signature = req.headers.get('stripe-signature')
  if (!secret || !signature) return new Response('firma mancante', { status: 400 })
  const stripe = stripeClient()
  const raw = await req.text()
  let event: Stripe.Event
  try {
    event = await stripe.webhooks.constructEventAsync(raw, signature, secret, undefined, cryptoProvider)
  } catch {
    return new Response('firma non valida', { status: 400 })
  }

  const sb = adminClient()
  // Si "prenota" l'evento prima di elaborarlo: con due consegne simultanee solo una
  // riesce a inserire la riga e procede (l'altra risponde "già elaborato").
  // Una prenotazione mai completata da più di 10 minuti (funzione morta) si riprende.
  const { data: claimed, error: claimError } = await sb
    .from('stripe_events')
    .upsert({ id: event.id, type: event.type }, { onConflict: 'id', ignoreDuplicates: true })
    .select('id')
  if (claimError) return new Response('errore, riprova', { status: 500 })
  if (!claimed?.length) {
    const { data: retaken, error: retakeError } = await sb
      .from('stripe_events')
      .update({ received_at: new Date().toISOString() })
      .eq('id', event.id)
      .is('processed_at', null)
      .lt('received_at', new Date(Date.now() - 10 * 60 * 1000).toISOString())
      .select('id')
    if (retakeError) return new Response('errore, riprova', { status: 500 })
    if (!retaken?.length) return new Response('già elaborato', { status: 200 })
  }

  const prices = priceTableFromEnv((n) => Deno.env.get(n))
  try {
    switch (event.type) {
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        // Si rilegge l'abbonamento da Stripe: gli eventi possono arrivare in disordine.
        const fresh = await stripe.subscriptions.retrieve((event.data.object as Stripe.Subscription).id)
        const row = subscriptionRowFromStripe(fresh as unknown as StripeSubscriptionLike, prices)
        const { data: before } = await sb.from('subscriptions').select('status, read_only_since').eq('org_id', row.org_id).maybeSingle()
        const read_only_since = row.status === 'sola_lettura'
          ? (before?.status === 'sola_lettura' ? before.read_only_since : new Date().toISOString())
          : null
        const { error } = await sb.from('subscriptions').upsert({ ...row, read_only_since }, { onConflict: 'org_id' })
        if (error) throw error
        break
      }
      case 'checkout.session.completed': {
        const s = event.data.object as Stripe.Checkout.Session
        const orgId = s.metadata?.org_id ?? s.client_reference_id
        const customer = typeof s.customer === 'string' ? s.customer : s.customer?.id
        if (orgId && customer) {
          const { error } = await sb.from('subscriptions').update({ stripe_customer_id: customer }).eq('org_id', orgId)
          if (error) throw error
        }
        break
      }
      case 'invoice.paid': {
        const inv = event.data.object as Stripe.Invoice
        if (!inv.amount_paid) break // fattura a zero (es. inizio con prova): niente da emettere
        const customer = typeof inv.customer === 'string' ? inv.customer : inv.customer?.id
        const { data: subRow } = await sb.from('subscriptions').select('org_id, plan, billing_interval').eq('stripe_customer_id', customer).maybeSingle()
        if (!subRow) throw new Error(`cliente ${customer} senza organizzazione`)
        const { data: billing } = await sb.from('billing_profiles').select('*').eq('org_id', subRow.org_id).maybeSingle()
        const { imponibile, iva } = splitVat(inv.amount_paid)
        const nomePiano = { base: 'Base', completo: 'Completo', fondatrici: 'Fondatrici' }[subRow.plan as string] ?? subRow.plan
        const { error } = await sb.from('customer_invoices').upsert({
          org_id: subRow.org_id,
          stripe_invoice_id: inv.id,
          totale_cents: inv.amount_paid,
          imponibile_cents: imponibile,
          iva_cents: iva,
          descrizione: `Abbonamento ${nomePiano} (${subRow.billing_interval === 'anno' ? 'annuale' : 'mensile'})`,
          pagata_il: new Date((inv.status_transitions?.paid_at ?? event.created) * 1000).toISOString(),
          dati_cliente: billing ?? null,
          stato: billing ? 'da_emettere' : 'mancano_dati',
        }, { onConflict: 'stripe_invoice_id', ignoreDuplicates: true })
        if (error) throw error
        break
      }
      default:
        break
    }
  } catch (e) {
    console.error('stripe-webhook', event.type, event.id, e instanceof Error ? e.message : e)
    // Si libera la prenotazione: Stripe riproverà e l'evento sarà rielaborato.
    await sb.from('stripe_events').delete().eq('id', event.id)
    return new Response('errore, riprova', { status: 500 })
  }
  await sb.from('stripe_events').update({ processed_at: new Date().toISOString() }).eq('id', event.id)
  return new Response('ok', { status: 200 })
})
