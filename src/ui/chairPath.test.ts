import { expect, it } from 'vitest'
import { chairPath } from './chairPath'

it('apre la seduta libera senza riutilizzare un appuntamento precedente', () => {
  expect(chairPath({ id: 'a1', patientId: 'p1' })).toBe('/pazienti/p1/poltrona?appt=a1')
  expect(chairPath('p2')).toBe('/pazienti/p2/poltrona')
})

it('trasporta solo gli identificativi della seduta selezionata', () => {
  const item = { id: 'a&test', patientId: 'p1', notes: 'testo riservato' }
  expect(chairPath(item)).toBe('/pazienti/p1/poltrona?appt=a%26test')
})
