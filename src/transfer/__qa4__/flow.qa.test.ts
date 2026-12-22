// @vitest-environment node
/**
 * QA Fase 4 — flusso telefono ↔ PC sul fake remoto con la semantica della SQL (contratto FASE4 §Flusso, §Interfacce
 * phone.ts / pc.ts). Orologio e timer finti: le scadenze si provano senza attese reali.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { approvedNoteHash } from '../../domain/chair/organize/approve'
import { loadQa, type QaApi } from './adapter'
import {
  CLINICAL,
  PERSONAL,
  World,
  b64uDecode,
  b64uEncode,
  errCode,
  last,
  pairUp,
  sendAndReceive,
  serverSaw,
  syntheticVisit,
  type Hasher,
} from './harness'

let api: QaApi
const hash = approvedNoteHash as unknown as Hasher
const PHONE_STATES = ['pronto', 'abbinamento', 'abbinato', 'confermato', 'invio', 'inviata', 'ritirata', 'scaduta', 'revocata', 'errore']
const PC_STATES = ['invito', 'abbinato', 'nota-pronta', 'nota-mostrata', 'chiusa', 'scaduta', 'revocata', 'errore']

beforeAll(async () => {
  api = await loadQa()
})

const world = () => new World(api, hash)

describe('QA4-F flusso', () => {
  it('F0 PhoneTransfer costruito con le sole deps del contratto (senza buildPayload) invia la nota di payload.ts', async () => {
    const w = world()
    const P = w.pc()
    const phone = new api.PhoneTransfer({
      remote: w.server.phone(),
      now: () => w.clock.now(),
      newId: w.newId,
      loadVisit: async (id: string) => structuredClone(w.visits.get(id)!),
    })
    const { inviteText } = await P.pc.start('Poltrona QA')
    const paired = await phone.pair(phone.parseQr(inviteText))
    phone.confirmStation(paired.code)
    expect(await errCode(phone.send('vis-qa-1'))).toBeUndefined()
  })

  it('F1 andata e ritorno valida: stesso codice, conferma, invio, ritiro, Mostra = sezioni approvate', async () => {
    const w = world()
    const r = await sendAndReceive(w)
    expect(r.ok).toBe(true)
    expect(r.paired.code).toMatch(/^\d{6}$/)
    expect(r.P.pc.code).toBe(r.paired.code)
    expect(r.paired.label).toBe('Poltrona QA')
    expect(r.paired.expiresAt).toBeGreaterThan(w.clock.now())
    expect(r.paired.expiresAt).toBeLessThanOrEqual(w.clock.now() + api.T.SESSION_TTL_MS)
    expect(r.got).toBe(true)
    const p = r.P.pc.reveal()
    expect(p.sections.map((s: { section: string; lines: string[] }) => [s.section, s.lines])).toEqual(CLINICAL.map((s) => [s.section, s.lines]))
    expect(last(r.P.states)).toBe('nota-mostrata')
    // il PC chiude la sessione dopo il ritiro (pcEnd)
    expect(r.P.ctl.log.some((e) => e.method === 'pcEnd')).toBe(true)
    // il telefono vede "ritirata"
    expect(await r.F.phone.refresh()).toBe('ritirata')
    // stati solo dal vocabolario del contratto (mai "letta"/"aperta")
    for (const s of r.F.states) expect(PHONE_STATES).toContain(s)
    for (const s of r.P.states) expect(PC_STATES).toContain(s)
    expect(r.F.states).toContain('inviata')
  })

  it('F2 il server vede solo testo cifrato: né il testo della nota, né il marcatore personale, né pcPub/etichetta', async () => {
    const w = world()
    const r = await sendAndReceive(w)
    const saw = serverSaw(r.F.ctl, r.P.ctl)
    for (const l of CLINICAL.flatMap((s) => s.lines)) expect(saw).not.toContain(l)
    expect(saw).not.toContain(PERSONAL)
    expect(saw).not.toContain('Poltrona QA')
    expect(saw).not.toContain('Zelinda')
    const pcPubHex = [...r.invite.pcPub].map((x: number) => x.toString(16).padStart(2, '0')).join('')
    expect(saw).not.toContain(pcPubHex)
    // createSession: solo id, hash del segreto, chiave del telefono, scadenza
    const cs = r.F.ctl.log.find((e) => e.method === 'createSession')!
    expect(Object.keys(cs.args[0] as object).sort()).toEqual(['expiresAt', 'id', 'pcSecretHash', 'phonePub'])
  })

  it('F3 senza conferma della postazione non si invia (codice-non-confermato), nulla caricato', async () => {
    const w = world()
    const r = await pairUp(w)
    expect(await errCode(r.F.phone.send('vis-qa-1'))).toBe('codice-non-confermato')
    expect(r.F.ctl.log.some((e) => e.method === 'putTransfer')).toBe(false)
  })

  it('F4 codice diverso da quello calcolato → codice-non-confermato, invio rifiutato', async () => {
    const w = world()
    const r = await pairUp(w)
    const wrong = String((Number(r.paired.code) + 1) % 1_000_000).padStart(6, '0')
    expect(await errCode(() => r.F.phone.confirmStation(wrong))).toBe('codice-non-confermato')
    expect(await errCode(r.F.phone.send('vis-qa-1'))).toBe('codice-non-confermato')
    expect(r.F.ctl.log.some((e) => e.method === 'putTransfer')).toBe(false)
  })

  it('F5 secondo invio nella stessa sessione → gia-inviata, una sola riga sul server', async () => {
    const w = world()
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    await r.F.phone.send('vis-qa-1')
    expect(await errCode(r.F.phone.send('vis-qa-1'))).toBe('gia-inviata')
    expect(r.F.ctl.log.filter((e) => e.method === 'putTransfer' && !e.error).length).toBe(1)
  })

  it('F6 anteprima = payload inviato; nessun caricamento durante l\'anteprima', async () => {
    const w = world()
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    const prev = await r.F.phone.preview('vis-qa-1', ['osservazioni'])
    expect(prev.sections.map((s: { section: string }) => s.section)).toEqual(['osservazioni'])
    expect(r.F.ctl.log.some((e) => e.method === 'putTransfer')).toBe(false)
    await r.F.phone.send('vis-qa-1', ['osservazioni'])
    await w.until(() => last(r.P.states) === 'nota-pronta')
    const got = r.P.pc.reveal()
    expect(got.sections).toEqual(prev.sections)
  })

  it('F7 nota cambiata dopo l\'approvazione → nota-cambiata, nulla caricato', async () => {
    const w = world()
    w.addVisit(syntheticVisit(hash, { id: 'vis-cambiata', editedAfter: true }))
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    expect(await errCode(r.F.phone.send('vis-cambiata'))).toBe('nota-cambiata')
    expect(r.F.ctl.log.some((e) => e.method === 'putTransfer')).toBe(false)
  })

  it('F7b appunti cambiati dopo l\'approvazione (stato da-riapprovare dato da loadVisit) → nota-cambiata', async () => {
    const w = world()
    const P = w.pc()
    const phone = new api.PhoneTransfer({
      remote: w.server.phone(),
      now: () => w.clock.now(),
      newId: w.newId,
      loadVisit: async (id: string) => ({ ...structuredClone(w.visits.get(id)!), status: { state: 'da-riapprovare' } }),
    })
    const { inviteText } = await P.pc.start('Poltrona QA')
    const paired = await phone.pair(phone.parseQr(inviteText))
    phone.confirmStation(paired.code)
    expect(await errCode(phone.send('vis-qa-1'))).toBe('nota-cambiata')
  })

  it('F8 nota approvata corrotta con "personali": il marcatore non arriva al PC né al server', async () => {
    const w = world()
    w.addVisit(syntheticVisit(hash, { id: 'vis-corrotta', corruptPersonal: true }))
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    const code = await errCode(r.F.phone.send('vis-corrotta'))
    if (code === undefined) {
      await w.until(() => last(r.P.states) === 'nota-pronta')
      expect(JSON.stringify(r.P.pc.reveal())).not.toContain(PERSONAL)
    }
    expect(serverSaw(r.F.ctl, r.P.ctl)).not.toContain(PERSONAL)
  })

  it('F9 Mostra solo in nota-pronta; prima lancia', async () => {
    const w = world()
    const r = await pairUp(w)
    expect(await errCode(() => r.P.pc.reveal())).toBeDefined()
  })

  it('F10 nota sul PC cancellata automaticamente 5 minuti dopo l\'arrivo', async () => {
    const w = world()
    const r = await sendAndReceive(w)
    expect(api.T.PC_NOTE_TTL_MS).toBe(300_000)
    await w.timers.tick(api.T.PC_NOTE_TTL_MS - 5_000)
    expect(['nota-pronta', 'nota-mostrata']).toContain(last(r.P.states))
    await w.timers.tick(10_000)
    expect(['chiusa', 'scaduta']).toContain(last(r.P.states))
    expect(await errCode(() => r.P.pc.reveal())).toBeDefined()
  })

  it('F11 anche dopo Mostra la nota sparisce allo scadere dei 5 minuti dall\'arrivo', async () => {
    const w = world()
    const r = await sendAndReceive(w)
    await w.timers.tick(60_000)
    r.P.pc.reveal()
    await w.timers.tick(api.T.PC_NOTE_TTL_MS - 60_000 + 5_000)
    expect(['chiusa', 'scaduta']).toContain(last(r.P.states))
  })

  it('F12 nota troppo grande → troppo-grande, nulla caricato', async () => {
    const w = world()
    const lines = Array.from({ length: 400 }, (_, i) => `Riga sintetica ${i} ` + 'x'.repeat(200))
    w.addVisit(syntheticVisit(hash, { id: 'vis-grande', sections: [{ section: 'osservazioni', lines }] }))
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    expect(await errCode(r.F.phone.send('vis-grande'))).toBe('troppo-grande')
    expect(r.F.ctl.log.some((e) => e.method === 'putTransfer' && !e.error)).toBe(false)
  })

  it('F13 "Ho finito" (close): pcEnd, stato chiusa, niente più polling', async () => {
    const w = world()
    const r = await sendAndReceive(w)
    await r.P.pc.close()
    expect(last(r.P.states)).toBe('chiusa')
    expect(await errCode(() => r.P.pc.reveal())).toBeDefined()
    const n = r.P.ctl.log.length
    await w.timers.tick(30_000)
    expect(r.P.ctl.log.length).toBe(n)
  })

  it('F14 l\'invito si rigenera ogni 2 minuti con sessione e chiavi nuove finché non abbinato', async () => {
    const w = world()
    const P = w.pc()
    const { inviteText } = await P.pc.start('Poltrona QA')
    await w.timers.tick(api.T.INVITE_TTL_MS + 3_000)
    const now = api.currentInvite(P.pc)
    expect(now).toBeDefined()
    expect(now).not.toBe(inviteText)
    const sessions = new Set(P.ctl.log.filter((e) => e.method === 'pcPoll').map((e) => e.args[0]))
    expect(sessions.size).toBe(2)
    // Il PC interroga ancora il vecchio invito per un breve periodo di grazia (scelta dell'Agente 1,
    // INVITE_GRACE_MS = 30 s, annotata in FASE4-QA.md). Passata la grazia il vecchio invito non porta a un abbinamento.
    await w.timers.tick(35_000)
    const F = w.phone()
    const code = await errCode(async () => {
      const inv = F.phone.parseQr(inviteText)
      await F.phone.pair(inv)
    })
    if (code === undefined) {
      await w.timers.tick(10_000)
      expect(P.pc.code).toBeUndefined()
    } else expect(code).toBe('qr-scaduto')
  })

  it('F16 invito con punto fuori dalla curva P-256: l\'abbinamento lo rifiuta (qr-non-valido), nessuna sessione', async () => {
    const w = world()
    const P = w.pc()
    const { inviteText } = await P.pc.start('Poltrona QA')
    const b = b64uDecode(inviteText.slice(5))
    for (let i = 17; i < 81; i++) b[i] = 0x11
    const F = w.phone()
    const code = await errCode(async () => F.phone.pair(F.phone.parseQr('AIP1.' + b64uEncode(b))))
    expect(code).toBe('qr-non-valido')
    expect(F.ctl.log.some((e) => e.method === 'createSession')).toBe(false)
  })

  it('F15 il PC fa polling ogni ~2 s (non più spesso)', async () => {
    const w = world()
    const P = w.pc()
    await P.pc.start('Poltrona QA')
    await w.timers.tick(20_000)
    const n = P.ctl.log.filter((e) => e.method === 'pcPoll').length
    expect(n).toBeGreaterThanOrEqual(8)
    expect(n).toBeLessThanOrEqual(11)
  })
})

describe('QA4-R revoca e scadenze', () => {
  it('R1 revoca prima del ritiro: riga cancellata, il PC riceve gone e cancella tutto', async () => {
    const w = world()
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    // il PC smette di vedere la rete per un attimo: la nota resta in attesa
    r.P.ctl.down.add('*')
    await r.F.phone.send('vis-qa-1')
    await r.F.phone.revoke()
    r.P.ctl.down.clear()
    await w.until(() => last(r.P.states) === 'revocata', 10_000)
    expect(last(r.P.states)).toBe('revocata')
    expect(r.P.ctl.log.some((e) => e.method === 'pcTake' && !e.error)).toBe(false)
    expect(await errCode(() => r.P.pc.reveal())).toBeDefined()
    expect(r.P.pc.code).toBeUndefined()
    const st = await w.server.phone().phoneStatus(r.invite.sessionId)
    expect(st === null || (st.revoked && st.pending === 0)).toBe(true)
    expect(await r.F.phone.refresh()).toBe('revocata')
  })

  it('R2 revoca prima dell\'invio: invio rifiutato (sessione-revocata)', async () => {
    const w = world()
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    await r.F.phone.revoke()
    expect(['sessione-revocata', 'codice-non-confermato']).toContain(await errCode(r.F.phone.send('vis-qa-1')))
    await w.until(() => last(r.P.states) === 'revocata', 10_000)
    expect(last(r.P.states)).toBe('revocata')
  })

  it('R3 revoca dopo il ritiro: nessun errore, il telefono non dice mai "letta"', async () => {
    const w = world()
    const r = await sendAndReceive(w)
    expect(await errCode(r.F.phone.revoke())).toBeUndefined()
    expect(['revocata', 'ritirata']).toContain(await r.F.phone.refresh())
    // Comportamento del PC dopo una revoca successiva al ritiro: la sessione è già chiusa (pcEnd); la nota resta fino
    // ai 5 minuti / "Ho finito". Si registra lo stato, non lo si impone (vedi FASE4-QA.md R3).
    await w.timers.tick(6_000)
    expect(PC_STATES).toContain(last(r.P.states))
  })

  it('R4 scadenza della sessione: PC gone → scaduta e cancella; telefono scaduta; invio rifiutato', async () => {
    const w = world()
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    await w.timers.tick(api.T.SESSION_TTL_MS + 5_000)
    expect(['scaduta', 'revocata']).toContain(last(r.P.states))
    expect(r.P.pc.code).toBeUndefined()
    expect(await r.F.phone.refresh()).toBe('scaduta')
    expect(await errCode(r.F.phone.send('vis-qa-1'))).toBe('sessione-scaduta')
  })

  it('R5 nota inviata ma mai ritirata: alla scadenza il telefono vede scaduta (non ritirata)', async () => {
    const w = world()
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    r.P.ctl.down.add('*')
    await r.F.phone.send('vis-qa-1')
    expect(await r.F.phone.refresh()).toBe('inviata')
    await w.timers.tick(api.T.SESSION_TTL_MS + 5_000)
    expect(await r.F.phone.refresh()).toBe('scaduta')
  })

  it('R6 5 segreti sbagliati → sessione revocata; poi anche il segreto giusto riceve gone', async () => {
    const w = world()
    const r = await pairUp(w)
    const pcRemote = w.server.pc()
    const sid = r.invite.sessionId
    for (let i = 0; i < 5; i++) {
      const res = await pcRemote.pcPoll(sid, 'segreto-sbagliato-di-22c' + i)
      expect(res.status).not.toBe('paired')
    }
    const st = await w.server.phone().phoneStatus(sid)
    expect(st === null || st.revoked).toBe(true)
    await w.until(() => last(r.P.states) === 'revocata', 6_000)
    expect(last(r.P.states)).toBe('revocata')
  })

  it('R7 id di sessione inesistente → waiting, senza rivelare nulla', async () => {
    const w = world()
    const res = await w.server.pc().pcPoll('0a0a0a0a-0000-4000-8000-0000deadbeef', 'x'.repeat(22))
    expect(res).toEqual({ status: 'waiting' })
  })

  it('R8 doppio ritiro dello stesso trasferimento → used (il secondo non riceve il testo cifrato)', async () => {
    const w = world()
    const r = await sendAndReceive(w)
    const take = r.P.ctl.log.find((e) => e.method === 'pcTake' && !e.error)!
    const again = await w.server.pc().pcTake(...(take.args as [string, string, string]))
    expect(['used', 'gone']).toContain(again.status)
    expect(again).not.toHaveProperty('ciphertext')
  })

  it('R9 il telefono non può creare più di 3 postazioni attive → troppe-postazioni', async () => {
    const w = world()
    for (let i = 0; i < 3; i++) await pairUp(w)
    const P = w.pc()
    const F = w.phone()
    const { inviteText } = await P.pc.start('Quarta')
    expect(await errCode(F.phone.pair(F.phone.parseQr(inviteText)))).toBe('troppe-postazioni')
  })

  it('R10 dispose del telefono: chiavi azzerate, nessun invio possibile', async () => {
    const w = world()
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    r.F.phone.dispose()
    expect(await errCode(r.F.phone.send('vis-qa-1'))).toBeDefined()
    expect(r.F.ctl.log.some((e) => e.method === 'putTransfer' && !e.error)).toBe(false)
  })
})
