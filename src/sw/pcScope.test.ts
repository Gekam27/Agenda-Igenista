import { describe, expect, it } from 'vitest'
import { isPcRequest } from './pcScope'

describe('service worker: la pagina PC resta fuori', () => {
  const scope = 'https://gekam27.github.io/Agenda-Igenista/'
  it.each([
    ['https://gekam27.github.io/Agenda-Igenista/pc.html', true],
    ['https://gekam27.github.io/Agenda-Igenista/pc.html?x=1#y', true],
    ['https://gekam27.github.io/Agenda-Igenista/pc', true],
    ['https://gekam27.github.io/Agenda-Igenista/assets/pc-BtFG85Ea.js', true],
    ['https://gekam27.github.io/Agenda-Igenista/', false],
    ['https://gekam27.github.io/Agenda-Igenista/index.html', false],
    ['https://gekam27.github.io/Agenda-Igenista/assets/main-D2ix5fLJ.js', false],
    ['https://gekam27.github.io/Agenda-Igenista/assets/jsx-runtime-x.js', false],
    ['https://gekam27.github.io/altro/pc.html', false],
    ['https://esempio.supabase.co/rest/v1/rpc/poltrona_pc_poll', false],
    ['non un indirizzo', false],
  ])('%s → %s', (url, expected) => expect(isPcRequest(url as string, scope)).toBe(expected))
  it('alla radice di un dominio dedicato', () => {
    expect(isPcRequest('https://agenda.example/pc', 'https://agenda.example/')).toBe(true)
    expect(isPcRequest('https://agenda.example/pcx', 'https://agenda.example/')).toBe(false)
  })
})
