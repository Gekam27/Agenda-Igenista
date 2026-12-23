/** "Trasferisci al PC" nei Documenti della nota approvata: solo in modalità di test (decisione di Mario, 2026-12-23). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChairComposer } from '../../domain/chair/organize/composer'
import type { NordicOutputs } from '../../domain/chair/organize/types'
import { syntheticApprovedVisit } from '../../transfer/synthetic'
import { TEST_MODE_KEY } from '../../ui/testMode'

vi.mock('../../data', () => ({
  store: {
    subscribe: () => () => {},
    visits: { get: async () => undefined },
    patients: { get: async () => undefined },
  },
}))
vi.mock('../../transfer/supabaseRemote', () => ({ phoneTransferRemote: () => new Promise(() => {}) }))

import { Documents } from './Documents'

const { visit } = syntheticApprovedVisit(new Date('2026-12-23T09:00:00Z'))
const empty = { sections: [], text: '' }
const outputs: NordicOutputs = {
  notaStudio: { sections: [{ section: 'indici', title: 'Indici e misurazioni', lines: ['Indice di placca 18%'] }], text: 'Indici e misurazioni\n- Indice di placca 18%' },
  riepilogoPaziente: empty,
  promemoriaPersonali: empty,
  campiStrutturati: [],
  daMonitorare: empty,
  fromApprovedVersion: 1,
} as unknown as NordicOutputs
const composer = { outputs: async () => outputs, approvalStatus: async () => ({ state: 'approvata' }) } as unknown as ChairComposer

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('Documenti: Trasferisci al PC', () => {
  it('modalità di test spenta: il pulsante non c’è', async () => {
    render(<Documents composer={composer} visit={visit} back={() => {}} finish={() => {}} />)
    await screen.findByRole('button', { name: 'Copia la nota' })
    expect(screen.queryByRole('button', { name: 'Trasferisci al PC' })).toBeNull()
  })

  it('modalità di test accesa: il pulsante apre il trasferimento e "Torna alla nota" riporta ai documenti', async () => {
    localStorage.setItem(TEST_MODE_KEY, '1')
    render(<Documents composer={composer} visit={visit} back={() => {}} finish={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Trasferisci al PC' }))
    expect(await screen.findByRole('heading', { name: 'Associa il computer' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Torna alla nota/ }))
    expect(await screen.findByRole('button', { name: 'Copia la nota' })).toBeInTheDocument()
  })
})
