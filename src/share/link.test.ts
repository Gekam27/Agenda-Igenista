import { describe, expect, it } from 'vitest'
import { openCard, sealCard, shareUrl, type SharedCard } from './link'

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
})
