import { describe, expect, it } from 'vitest'
import { aad, decodeRecoveryKey, decryptJson, encryptJson, generateKey, newRecoveryKey } from './crypto'

describe('crypto', () => {
  it('cifra e decifra un oggetto JSON', async () => {
    const key = await generateKey()
    const payload = await encryptJson(key, { nome: 'Marco', note: 'tasche 5 mm' }, aad('patients', 'abc'))
    expect(payload.startsWith('v1.')).toBe(true)
    expect(payload).not.toContain('Marco')
    expect(await decryptJson(key, payload, aad('patients', 'abc'))).toEqual({ nome: 'Marco', note: 'tasche 5 mm' })
  })

  it('rifiuta un payload spostato su un altro record (AAD diversa)', async () => {
    const key = await generateKey()
    const payload = await encryptJson(key, { a: 1 }, aad('patients', 'abc'))
    await expect(decryptJson(key, payload, aad('patients', 'xyz'))).rejects.toThrow()
    await expect(decryptJson(key, payload, aad('visits', 'abc'))).rejects.toThrow()
  })

  it('genera chiavi di recupero leggibili e le decodifica, tollerando errori di battitura comuni', () => {
    const k = newRecoveryKey()
    expect(k).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/)
    expect(k).not.toMatch(/[ILOU]/)
    const bytes = decodeRecoveryKey(k)
    expect(bytes).toHaveLength(20)
    expect(decodeRecoveryKey(k.toLowerCase().replace(/-/g, ' '))).toEqual(bytes)
    expect(() => decodeRecoveryKey('1234')).toThrow()
  })
})
