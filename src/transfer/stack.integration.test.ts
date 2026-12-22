// @vitest-environment node
/**
 * Integrazione sullo stack LOCALE (Postgres + migrazione 0015 + PostgREST vero, e2e/poltrona-stack/): i remoti veri
 * (telefono con supabase-js aal2, PC con solo fetch anonimo) e la logica vera di telefono e PC, con la nota approvata
 * costruita da payload.ts. Dati sintetici. Si esegue solo con POLTRONA_STACK=1 (serve PostgreSQL e PostgREST):
 *   POLTRONA_STACK=1 npx vitest run src/transfer/stack.integration.test.ts
 */
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ApprovedNote, Patient, Visit } from '../data/types'
import { approvedNoteHash, notesMarkdown } from '../domain/chair/organize/approve'
import { buildTransferPayload } from './payload'
import { PcReceiver } from './pc'
import { pcTransferRemote } from './pcRemote'
import { PhoneTransfer } from './phone'
import { phoneRemoteFrom, type PhoneSupabase } from './supabaseRemote'
import { TransferError } from './types'

interface Stack {
  url: string
  anonKey: string
  users: { id: string; email: string }[]
  jwtFor(u: { id: string; email: string }, aal?: string): string
  sql(q: string): string
  requests: { method: string; path: string }[]
  stop(): Promise<void>
}

const nodeEnv = (globalThis as unknown as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}
const enabled = nodeEnv.POLTRONA_STACK === '1'
const PERSONAL = 'MARCATORE-PERSONALE-STACK'
let stack: Stack

const patient = { id: 'p-stack', firstName: 'Lia', lastName: 'Prova', birthDate: '1990-05-04', studioIds: [] } as unknown as Patient
function approvedVisit(): Visit {
  const sections = [
    { section: 'prestazioni' as const, lines: ['Ablazione del tartaro (sintetico)'] },
    { section: 'domiciliari' as const, lines: ['Filo interdentale la sera (sintetico)'] },
  ]
  const note: ApprovedNote = {
    version: 1, text: notesMarkdown(sections), sections, approvedAt: '2026-12-22T09:00:00Z', fromDraftId: 'd', fromDraftVersion: 1,
    sourceFingerprint: 'f', sources: [], segmentOrder: [], appliedFields: [], engine: { level: 'L1', name: 'nordic-l1', version: '2.0.0' }, hash: '',
  }
  note.hash = approvedNoteHash(note)
  return { id: 'v-stack', patientId: 'p-stack', date: '2026-12-22', notes: note.text, approvedNote: note,
    notesHistory: [{ text: PERSONAL, at: '2026-12-21T00:00:00Z', reason: 'prima-dell-approvazione' }] } as unknown as Visit
}

function phoneSb(user: { id: string; email: string }, aal = 'aal2'): PhoneSupabase {
  return createClient(stack.url, stack.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${stack.jwtFor(user, aal)}` } },
  }) as unknown as PhoneSupabase
}

function makePhone(user = stack.users[0], aal = 'aal2') {
  return new PhoneTransfer({
    remote: phoneRemoteFrom(phoneSb(user, aal)),
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    loadVisit: async () => ({ visit: approvedVisit(), patient }),
    buildPayload: buildTransferPayload,
  })
}
const makePc = () =>
  new PcReceiver({ remote: pcTransferRemote(stack.url, stack.anonKey), now: () => Date.now(), setTimer: () => 0, clearTimer: () => {} })

async function code(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof p === 'function' ? p() : p)
    return ''
  } catch (e) {
    return e instanceof TransferError ? e.code : `altro: ${String(e)}`
  }
}

describe.skipIf(!enabled)('stack locale: telefono e PC veri su PostgREST + 0015', () => {
  beforeAll(async () => {
    const path = '../../e2e/poltrona-stack/stack.mjs'
    const mod = (await import(/* @vite-ignore */ path)) as { startStack(o: object): Promise<Stack> }
    nodeEnv.POLTRONA_STACK_QUIET = '1'
    stack = await mod.startStack({ port: 54341, pgrstPort: 54342, pgPort: 54343 })
  }, 120_000)
  afterAll(async () => stack?.stop())

  it('flusso completo: abbinamento, stesso codice, invio, ritiro unico, nota solo approvata', async () => {
    const pc = makePc()
    const { inviteText } = await pc.start('Poltrona prova')
    const phone = makePhone()
    const info = await phone.pair(phone.parseQr(inviteText))
    await pc.tick()
    expect(pc.state).toBe('abbinato')
    expect(pc.code).toBe(info.code)
    phone.confirmStation(info.code)
    await phone.send('v-stack')
    const rows = stack.sql(`select ciphertext from public.poltrona_transfers`)
    expect(rows.length).toBeGreaterThan(100)
    expect(rows).not.toMatch(/sintetico|Filo|Ablazione|Lia|Poltrona prova/)
    await pc.tick()
    expect(pc.state).toBe('nota-pronta')
    expect(stack.sql('select count(*) from public.poltrona_transfers').trim()).toBe('0')
    const note = pc.reveal()
    expect(note.sections.map((s) => s.lines[0])).toEqual(['Ablazione del tartaro (sintetico)', 'Filo interdentale la sera (sintetico)'])
    expect(JSON.stringify(note)).not.toContain(PERSONAL)
    expect(await phone.refresh()).toBe('ritirata')
    // id e segreti mai negli indirizzi (come nei log di Supabase)
    const paths = stack.requests.map((r) => r.path).join('\n')
    expect(paths).not.toContain(phone.sessionId!)
    expect(paths).not.toMatch(/p_secret|secret=/)
    await pc.close()
  }, 30_000)

  it('revoca dal telefono prima del ritiro: nota cancellata, il PC cancella tutto', async () => {
    const pc = makePc()
    const { inviteText } = await pc.start('Poltrona 2')
    const phone = makePhone()
    const info = await phone.pair(phone.parseQr(inviteText))
    await pc.tick()
    expect(pc.state).toBe('abbinato')
    phone.confirmStation(info.code)
    await phone.send('v-stack')
    await phone.revoke()
    expect(stack.sql(`select count(*) from public.poltrona_transfers`).trim()).toBe('0')
    await pc.tick()
    expect(['revocata', 'scaduta', 'chiusa']).toContain(pc.state)
    expect(() => pc.reveal()).toThrow()
  }, 30_000)

  it('aal1: il telefono non crea la sessione; un altro utente non vede la sessione', async () => {
    const pc = makePc()
    const { inviteText } = await pc.start('Poltrona 3')
    const weak = makePhone(stack.users[0], 'aal1')
    expect(await code(weak.pair(weak.parseQr(inviteText)))).toBe('non-autenticato')
    const phone = makePhone()
    const info = await phone.pair(phone.parseQr(inviteText))
    const other = phoneRemoteFrom(phoneSb(stack.users[1]))
    expect(await other.phoneStatus(phone.sessionId!)).toBeNull()
    await other.revoke(phone.sessionId!)
    expect(stack.sql(`select revoked from public.poltrona_sessions where id = '${phone.sessionId}'`).trim()).toBe('f')
    expect(info.code).toMatch(/^\d{6}$/)
    await phone.revoke()
  }, 30_000)

  it('anonimo via HTTP: niente tabelle, segreto sbagliato → gone, 5 errori → revoca', async () => {
    const r = await fetch(`${stack.url}/rest/v1/poltrona_sessions?select=*`, { headers: { apikey: stack.anonKey } })
    expect(r.status).toBe(401)
    const pc = makePc()
    const { inviteText } = await pc.start('Poltrona 4')
    const phone = makePhone()
    await phone.pair(phone.parseQr(inviteText))
    const anon = pcTransferRemote(stack.url, stack.anonKey)
    for (let i = 0; i < 5; i++) expect((await anon.pcPoll(phone.sessionId!, `segreto-sbagliato-${i}-xxxxxx`)).status).toBe('gone')
    expect(stack.sql(`select revoked, pc_failures from public.poltrona_sessions where id = '${phone.sessionId}'`).trim()).toBe('t|5')
    await pc.tick()
    expect(pc.state).not.toBe('abbinato')
  }, 30_000)
})
