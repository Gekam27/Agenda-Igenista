import { describe, expect, it } from 'vitest'
import { tidyDictation } from './useDictation'

describe('dettatura', () => {
  it('trasforma la punteggiatura detta a voce', () => {
    expect(tidyDictation('placca abbondante virgola sanguinamento punto consigliato scovolino')).toBe('Placca abbondante, sanguinamento. Consigliato scovolino')
    expect(tidyDictation('prima riga a capo seconda riga')).toBe('Prima riga\nSeconda riga')
  })
})
