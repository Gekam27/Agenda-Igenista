// Logica pura degli abbonamenti, condivisa dalle funzioni Stripe (Deno) e
// provata con vitest. Niente API di Deno o del browser qui dentro.

export type Plan = 'prova' | 'base' | 'completo' | 'fondatrici' | 'omaggio'
export type PaidPlan = 'base' | 'completo' | 'fondatrici'
export type Interval = 'mese' | 'anno'
export type Status = 'trialing' | 'active' | 'past_due' | 'sola_lettura' | 'canceled'

/** Prezzi Stripe configurati come segreti della funzione (STRIPE_PRICE_*). */
export interface PriceTable {
  base_mese?: string
  base_anno?: string
  completo_mese?: string
  completo_anno?: string
  fondatrici_anno?: string
}

export function priceTableFromEnv(get: (name: string) => string | undefined): PriceTable {
  return {
    base_mese: get('STRIPE_PRICE_BASE_MESE'),
    base_anno: get('STRIPE_PRICE_BASE_ANNO'),
    completo_mese: get('STRIPE_PRICE_COMPLETO_MESE'),
    completo_anno: get('STRIPE_PRICE_COMPLETO_ANNO'),
    fondatrici_anno: get('STRIPE_PRICE_FONDATRICI_ANNO'),
  }
}

export function priceFor(prices: PriceTable, plan: PaidPlan, interval: Interval): string | undefined {
  return prices[`${plan}_${interval}` as keyof PriceTable]
}

export function planFromPrice(prices: PriceTable, priceId: string | undefined): { plan: PaidPlan; interval: Interval } | null {
  if (!priceId) return null
  for (const [key, id] of Object.entries(prices)) {
    if (id && id === priceId) {
      const [plan, interval] = key.split('_') as [PaidPlan, Interval]
      return { plan, interval }
    }
  }
  return null
}

/** Stati di Stripe → stati dell'app. */
export function statusFromStripe(status: string): Status {
  switch (status) {
    case 'trialing':
      return 'trialing'
    case 'active':
      return 'active'
    // Stripe sta ancora riprovando l'addebito: si lavora normalmente.
    case 'past_due':
      return 'past_due'
    case 'canceled':
    case 'incomplete_expired':
      return 'canceled'
    // unpaid = tentativi finiti; incomplete = primo pagamento non riuscito; paused.
    default:
      return 'sola_lettura'
  }
}

/** La parte di un abbonamento Stripe che serve qui (campi delle API 2024-2026). */
export interface StripeSubscriptionLike {
  id: string
  customer: string | { id: string }
  status: string
  cancel_at_period_end: boolean
  trial_end: number | null
  /** Vecchie versioni delle API; dalle 2025-03-31 sta sulle voci. */
  current_period_end?: number
  ended_at?: number | null
  metadata?: Record<string, string>
  items: { data: Array<{ price: { id: string }; current_period_end?: number }> }
}

export interface SubscriptionRow {
  org_id: string
  plan: Plan
  status: Status
  billing_interval: Interval | null
  trial_ends_at: string | null
  current_period_end: string | null
  cancel_at_period_end: boolean
  stripe_customer_id: string
  stripe_subscription_id: string
  stripe_price_id: string | null
}

const iso = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000).toISOString() : null)

/**
 * Riga di public.subscriptions da un abbonamento Stripe. L'organizzazione arriva
 * dai metadati messi al checkout (metadata.org_id). Prezzo sconosciuto = errore:
 * meglio fermarsi che dare il piano sbagliato.
 */
export function subscriptionRowFromStripe(sub: StripeSubscriptionLike, prices: PriceTable): SubscriptionRow {
  const orgId = sub.metadata?.org_id
  if (!orgId || !/^[0-9a-f-]{36}$/i.test(orgId)) throw new Error(`abbonamento ${sub.id} senza org_id nei metadati`)
  const item = sub.items.data[0]
  const priceId = item?.price.id ?? null
  const plan = planFromPrice(prices, priceId ?? undefined)
  if (!plan) throw new Error(`prezzo sconosciuto ${priceId} nell'abbonamento ${sub.id}`)
  return {
    org_id: orgId,
    plan: plan.plan,
    status: statusFromStripe(sub.status),
    billing_interval: plan.interval,
    trial_ends_at: iso(sub.trial_end),
    current_period_end: iso(item?.current_period_end ?? sub.current_period_end),
    cancel_at_period_end: sub.cancel_at_period_end,
    stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
    stripe_subscription_id: sub.id,
    stripe_price_id: priceId,
  }
}

/**
 * Giorni di prova rimasti da portare nell'abbonamento: chi si abbona al giorno 10
 * della prova non perde i 20 giorni restanti (il primo addebito arriva a fine prova).
 * Stripe accetta trial_end almeno 48 ore nel futuro.
 */
export function trialEndForCheckout(trialEndsAt: string | null, now: Date): number | undefined {
  if (!trialEndsAt) return undefined
  const end = Date.parse(trialEndsAt)
  if (Number.isNaN(end) || end - now.getTime() < 48 * 3600 * 1000) return undefined
  return Math.floor(end / 1000)
}

/** IVA ordinaria 22%: i prezzi sono IVA inclusa (le clienti forfettarie non la scaricano). */
export const IVA = 0.22

export function splitVat(totalCents: number): { imponibile: number; iva: number } {
  const imponibile = Math.round(totalCents / (1 + IVA))
  return { imponibile, iva: totalCents - imponibile }
}

/** Ritorno dal checkout solo verso l'app stessa (niente reindirizzamenti altrove). */
export function safeReturnUrl(candidate: string | undefined, allowedOrigins: string[], fallback: string): string {
  if (!candidate) return fallback
  try {
    const u = new URL(candidate)
    return allowedOrigins.includes(u.origin) ? u.toString() : fallback
  } catch {
    return fallback
  }
}
