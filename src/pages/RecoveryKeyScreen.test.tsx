import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { reloadWhenIdle } from '../platform/appUpdate'
import { RecoveryKeyScreen } from './Lock'

it('un aggiornamento non ricarica la pagina finché la chiave di recupero è a schermo', () => {
  render(<RecoveryKeyScreen recoveryKey="ABCD-EFGH" onDone={() => {}} />)
  expect(screen.getByText('ABCD-EFGH')).toBeTruthy()
  const reload = vi.fn()
  reloadWhenIdle(reload)()
  expect(reload).not.toHaveBeenCalled()
})
