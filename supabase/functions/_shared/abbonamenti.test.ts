import { describe, expect, it } from 'vitest'
import {
  planFromPrice, priceFor, safeReturnUrl, splitVat, statusFromStripe,
  subscriptionRowFromStripe, trialEndForCheckout, type PriceTable, type StripeSubscriptionLike,
} from './abbonamenti.ts'

const prices: PriceTable = {
  base_mese: 'price_bm', base_anno: 'price_ba', completo_mese: 'price_cm', completo_anno: 'price_ca', fondatrici_anno: 'price_fa',
}
const org = '3f1d7a0e-1111-4222-8333-444455556666'
const sub = (over: Partial<StripeSubscriptionLike> = {}): StripeSubscriptionLike => ({
  id: 'sub_1', customer: 'cus_1', status: 'active', cancel_at_period_end: false, trial_end: null,
  metadata: { org_id: org }, items: { data: [{ price: { id: 'price_ca' }, current_period_end: 1_800_000_000 }] }, ...over,
})

describe('abbonamenti', () => {
  it('trova piano e periodo dal prezzo, e viceversa', () => {
    expect(planFromPrice(prices, 'price_cm')).toEqual({ plan: 'completo', interval: 'mese' })
    expect(planFromPrice(prices, 'price_fa')).toEqual({ plan: 'fondatrici', interval: 'anno' })
    expect(planFromPrice(prices, 'price_altro')).toBeNull()
    expect(planFromPrice({}, undefined)).toBeNull()
    expect(priceFor(prices, 'base', 'anno')).toBe('price_ba')
  })

  it('converte gli stati di Stripe', () => {
    expect(statusFromStripe('active')).toBe('active')
    expect(statusFromStripe('past_due')).toBe('past_due')
    expect(statusFromStripe('unpaid')).toBe('sola_lettura')
    expect(statusFromStripe('incomplete')).toBe('sola_lettura')
    expect(statusFromStripe('incomplete_expired')).toBe('canceled')
    expect(statusFromStripe('canceled')).toBe('canceled')
  })

  it('costruisce la riga dell abbonamento (fine periodo sulle voci, API recenti)', () => {
    const row = subscriptionRowFromStripe(sub(), prices)
    expect(row).toMatchObject({
      org_id: org, plan: 'completo', status: 'active', billing_interval: 'anno',
      stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1', stripe_price_id: 'price_ca',
      current_period_end: new Date(1_800_000_000 * 1000).toISOString(),
    })
  })

  it('legge anche la fine periodo delle API vecchie e il cliente espanso', () => {
    const row = subscriptionRowFromStripe(
      sub({ customer: { id: 'cus_2' }, current_period_end: 1_700_000_000, items: { data: [{ price: { id: 'price_bm' } }] } }),
      prices,
    )
    expect(row.stripe_customer_id).toBe('cus_2')
    expect(row.plan).toBe('base')
    expect(row.current_period_end).toBe(new Date(1_700_000_000 * 1000).toISOString())
  })

  it('si ferma se mancano organizzazione o prezzo noto', () => {
    expect(() => subscriptionRowFromStripe(sub({ metadata: {} }), prices)).toThrow(/org_id/)
    expect(() => subscriptionRowFromStripe(sub({ metadata: { org_id: 'x' } }), prices)).toThrow(/org_id/)
    expect(() => subscriptionRowFromStripe(sub({ items: { data: [{ price: { id: 'price_x' } }] } }), prices)).toThrow(/prezzo/)
  })

  it('porta nel checkout i giorni di prova rimasti, se sono almeno 48 ore', () => {
    const now = new Date('2027-01-10T10:00:00Z')
    expect(trialEndForCheckout('2027-01-30T10:00:00Z', now)).toBe(Date.parse('2027-01-30T10:00:00Z') / 1000)
    expect(trialEndForCheckout('2027-01-11T10:00:00Z', now)).toBeUndefined()
    expect(trialEndForCheckout(null, now)).toBeUndefined()
  })

  it('scorpora l IVA dal prezzo IVA inclusa', () => {
    expect(splitVat(2490)).toEqual({ imponibile: 2041, iva: 449 })
    expect(splitVat(24900)).toEqual({ imponibile: 20410, iva: 4490 })
  })

  it('torna solo verso l app', () => {
    const ok = ['https://app.example.it']
    expect(safeReturnUrl('https://app.example.it/#/abbonamento', ok, 'https://app.example.it/')).toBe('https://app.example.it/#/abbonamento')
    expect(safeReturnUrl('https://cattivo.example/', ok, 'https://app.example.it/')).toBe('https://app.example.it/')
    expect(safeReturnUrl('non-un-url', ok, 'https://app.example.it/')).toBe('https://app.example.it/')
  })
})
