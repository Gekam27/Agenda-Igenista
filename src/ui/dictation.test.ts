import { describe, expect, it } from 'vitest'
import { tidyDictation, ensureLocalRecognition } from './useDictation'

describe('dettatura', () => {
  it('trasforma la punteggiatura detta a voce', () => {
    expect(tidyDictation('placca abbondante virgola sanguinamento punto consigliato scovolino')).toBe('Placca abbondante, sanguinamento. Consigliato scovolino')
    expect(tidyDictation('prima riga a capo seconda riga')).toBe('Prima riga\nSeconda riga')
  })
})

describe('dettatura solo sul telefono', () => {
  const fake = (states: string[], installed = true) => {
    const C = function () {} as unknown as Parameters<typeof ensureLocalRecognition>[0] & { calls: string[] }
    const calls: string[] = []
    Object.assign(C, {
      calls,
      available: async (o: { processLocally: boolean }) => {
        calls.push(`available:${o.processLocally}`)
        return states.shift() ?? 'unavailable'
      },
      install: async () => {
        calls.push('install')
        return installed
      },
    })
    return C
  }

  it('senza API locale o con italiano non disponibile: niente dettatura nell’app', async () => {
    expect(await ensureLocalRecognition(undefined)).toBe(false)
    expect(await ensureLocalRecognition(function () {} as never)).toBe(false)
    expect(await ensureLocalRecognition(fake(['unavailable']))).toBe(false)
  })

  it('italiano già sul telefono: si detta, chiedendo sempre processLocally', async () => {
    const C = fake(['available'])
    expect(await ensureLocalRecognition(C)).toBe(true)
    expect(C.calls).toEqual(['available:true'])
  })

  it('italiano da scaricare: lo scarica, poi si detta; se lo scaricamento fallisce no', async () => {
    let downloading = false
    expect(await ensureLocalRecognition(fake(['downloadable', 'available']), () => (downloading = true))).toBe(true)
    expect(downloading).toBe(true)
    expect(await ensureLocalRecognition(fake(['downloadable'], false))).toBe(false)
  })
})
