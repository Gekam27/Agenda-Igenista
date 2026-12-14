import { describe, expect, it } from 'vitest'
import { newPin, openCard, pinProof, sealCard, shareUrl, type SharedCard } from './link'

const card: SharedCard = { v: 1, title: 'Scheda di Giulia Bianchi', fileName: 'scheda.pdf', createdAt: '2026-12-14T10:00:00Z', expiresAt: '2026-12-21T10:00:00Z', pdf: 'JVBERi0' }

describe('link cifrato della scheda', () => {
  it('il server riceve solo testo cifrato; la chiave sta solo nel #', async () => {
    const id = crypto.randomUUID()
    const { ciphertext, key } = await sealCard(id, card)
    expect(ciphertext).not.toMatch(/Giulia|Bianchi|scheda/)
    const url = shareUrl(id, key, 'https://agenda.example/')
    expect(url.split('#')[0]).not.toContain(key)
    expect(await openCard(id, key, ciphertext)).toEqual(card)
  })

  it('chiave sbagliata o link spostato su un altro id: non si apre', async () => {
    const id = crypto.randomUUID()
    const { ciphertext, key } = await sealCard(id, card)
    const other = await sealCard(id, card)
    await expect(openCard(id, other.key, ciphertext)).rejects.toThrow(/link/)
    await expect(openCard(crypto.randomUUID(), key, ciphertext)).rejects.toThrow(/link/)
    await expect(openCard(id, 'corta', ciphertext)).rejects.toThrow(/link/)
  })

  it('con il PIN: senza PIN o con PIN sbagliato non si apre, la prova non rivela il PIN', async () => {
    const id = crypto.randomUUID()
    const pin = newPin()
    expect(pin).toMatch(/^\d{6}$/)
    const { ciphertext, key, pinCheck } = await sealCard(id, card, pin)
    expect(await openCard(id, key, ciphertext, pin)).toEqual(card)
    expect(await openCard(id, key, ciphertext, `${pin.slice(0, 3)} ${pin.slice(3)}`)).toEqual(card)
    await expect(openCard(id, key, ciphertext)).rejects.toThrow(/link/)
    const wrong = pin === '000000' ? '000001' : '000000'
    await expect(openCard(id, key, ciphertext, wrong)).rejects.toThrow(/link/)
    expect(pinCheck).toBe(await pinProof(id, key, pin))
    expect(pinCheck).not.toBe(await pinProof(id, key, wrong))
    // Senza la chiave del "#" la prova è diversa: il server non può indovinare il PIN.
    const other = await sealCard(id, card, pin)
    expect(other.pinCheck).not.toBe(pinCheck)
    expect(pinCheck!.length).toBeGreaterThanOrEqual(40)
  })
})
