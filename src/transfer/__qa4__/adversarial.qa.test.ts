// @vitest-environment node
/**
 * QA Fase 4 — avversari (annesso agente3 §6: 2 chiave sostituita, 3 QR di un altro PC, 6 abuso RPC, 8 replay,
 * 9 spostamento tra sessioni), rete assente a ogni passo, chiusure a metà, isolamento tra postazioni e telefoni.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { approvedNoteHash } from '../../domain/chair/organize/approve'
import { loadQa, type Obj, type QaApi } from './adapter'
import { CLINICAL, World, errCode, last, newCtl, pairUp, sendAndReceive, settle, syntheticVisit, wrapRemote, type Hasher } from './harness'

let api: QaApi
const hash = approvedNoteHash as unknown as Hasher

beforeAll(async () => {
  api = await loadQa()
})
const world = () => new World(api, hash)

async function rawPub(k: CryptoKeyPair): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey))
}

describe('QA4-A server malevolo', () => {
  it('A1 phone_pub sostituita verso il PC: codici diversi, la conferma fallisce, nulla si invia', async () => {
    const w = world()
    const attacker = await rawPub(await api.crypto.generatePhoneKeys())
    const P = w.pc()
    P.ctl.after.pcPoll = (res) => ((res as Obj).status === 'paired' ? { ...(res as Obj), phonePub: attacker } : res)
    const F = w.phone()
    const { inviteText } = await P.pc.start('Poltrona QA')
    const paired = await F.phone.pair(F.phone.parseQr(inviteText))
    await w.until(() => P.pc.code !== undefined)
    expect(P.pc.code).toMatch(/^\d{6}$/)
    expect(P.pc.code).not.toBe(paired.code)
    // l'utente digita/conferma il codice che vede sul PC: rifiutato
    expect(await errCode(() => F.phone.confirmStation(P.pc.code))).toBe('codice-non-confermato')
    expect(await errCode(F.phone.send('vis-qa-1'))).toBe('codice-non-confermato')
  })

  it('A2 phone_pub sostituita e invio comunque avvenuto (utente distratto): il PC NON mostra la nota (decifratura-fallita)', async () => {
    const w = world()
    const attacker = await rawPub(await api.crypto.generatePhoneKeys())
    const P = w.pc()
    P.ctl.after.pcPoll = (res) => ((res as Obj).status === 'paired' ? { ...(res as Obj), phonePub: attacker } : res)
    const F = w.phone()
    const { inviteText } = await P.pc.start('Poltrona QA')
    const paired = await F.phone.pair(F.phone.parseQr(inviteText))
    F.phone.confirmStation(paired.code) // l'utente conferma il codice del telefono senza guardare il PC
    await F.phone.send('vis-qa-1')
    await w.until(() => ['errore', 'nota-pronta'].includes(last(P.states)!), 10_000)
    expect(last(P.states)).not.toBe('nota-pronta')
    expect(P.errors.map((e) => (e as Obj).code)).toContain('decifratura-fallita')
    expect(await errCode(() => P.pc.reveal())).toBeDefined()
  })

  it('A3 il server restituisce al PC il testo cifrato di un\'altra sessione → decifratura-fallita', async () => {
    const w = world()
    const one = await sendAndReceive(w)
    const stolen = one.P.ctl.log.find((e) => e.method === 'pcTake' && !e.error)!.result as Obj
    const two = await pairUp(w)
    two.P.ctl.after.pcTake = (res) => ((res as Obj).status === 'ok' ? { ...(res as Obj), ciphertext: stolen.ciphertext } : res)
    two.F.phone.confirmStation(two.paired.code)
    await two.F.phone.send('vis-qa-1')
    await w.until(() => ['errore', 'nota-pronta'].includes(last(two.P.states)!), 10_000)
    expect(last(two.P.states)).toBe('errore')
    expect(two.P.errors.map((e) => (e as Obj).code)).toContain('decifratura-fallita')
  })

  it('A4 seq cambiato dal server (replay/riordino) → decifratura-fallita', async () => {
    const w = world()
    const r = await pairUp(w)
    r.P.ctl.after.pcTake = (res) => ((res as Obj).status === 'ok' ? { ...(res as Obj), seq: 2 } : res)
    r.P.ctl.after.pcPoll = (res) =>
      (res as Obj).status === 'paired' ? { ...(res as Obj), pending: (res as Obj).pending.map((p: Obj) => ({ ...p, seq: 2 })) } : res
    r.F.phone.confirmStation(r.paired.code)
    await r.F.phone.send('vis-qa-1')
    await w.until(() => ['errore', 'nota-pronta'].includes(last(r.P.states)!), 10_000)
    expect(last(r.P.states)).toBe('errore')
  })

  it('A5 transferId cambiato dal server (stesso testo cifrato sotto un altro id) → decifratura-fallita', async () => {
    const w = world()
    const r = await pairUp(w)
    const other = '0a0a0a0a-0000-4000-8000-00000000f00d'
    let realId = ''
    r.P.ctl.after.pcPoll = (res) => {
      const x = res as Obj
      if (x.status !== 'paired' || !x.pending.length) return res
      realId = x.pending[0].id
      return { ...x, pending: [{ id: other, seq: x.pending[0].seq }] }
    }
    r.P.ctl.before.pcTake = (a) => [a[0], a[1], a[2] === other ? realId : a[2]]
    r.F.phone.confirmStation(r.paired.code)
    await r.F.phone.send('vis-qa-1')
    await w.until(() => ['errore', 'nota-pronta'].includes(last(r.P.states)!), 10_000)
    expect(last(r.P.states)).toBe('errore')
  })

  it('A6 il server inietta un secondo pending dopo il ritiro: il PC non sostituisce la nota (modalità A: una sola)', async () => {
    const w = world()
    const r = await sendAndReceive(w)
    const first = r.P.pc.reveal()
    expect(first.sections.length).toBe(CLINICAL.length)
    const takes = r.P.ctl.log.filter((e) => e.method === 'pcTake').length
    await w.timers.tick(10_000)
    expect(r.P.ctl.log.filter((e) => e.method === 'pcTake').length).toBe(takes)
  })

  it('A7 telefono che legge il QR di un altro PC (QRLjacking): etichetta di quel PC mostrata e codice diverso da quello del PC davanti', async () => {
    const w = world()
    const mine = w.pc()
    const theirs = w.pc()
    await mine.pc.start('Poltrona 1')
    const t = await theirs.pc.start('Altro PC')
    const F = w.phone()
    const paired = await F.phone.pair(F.phone.parseQr(t.inviteText))
    expect(paired.label).toBe('Altro PC')
    await w.until(() => theirs.pc.code !== undefined)
    expect(mine.pc.code).toBeUndefined() // il PC davanti non mostra alcun codice: niente da confermare
  })
})

describe('QA4-N rete assente e interruzioni', () => {
  it('N1 rete giù all\'abbinamento: rete-assente; al ritorno si abbina (stesso invito)', async () => {
    const w = world()
    const P = w.pc()
    const F = w.phone()
    const { inviteText } = await P.pc.start('Poltrona QA')
    const inv = F.phone.parseQr(inviteText)
    F.ctl.down.add('createSession')
    expect(await errCode(F.phone.pair(inv))).toBe('rete-assente')
    F.ctl.down.clear()
    const paired = await F.phone.pair(inv)
    await w.until(() => P.pc.code !== undefined)
    expect(P.pc.code).toBe(paired.code)
  })

  it('N2 risposta persa all\'abbinamento (sessione creata ma il telefono non lo sa): il riprovare non rompe l\'abbinamento', async () => {
    const w = world()
    const P = w.pc()
    const F = w.phone()
    const { inviteText } = await P.pc.start('Poltrona QA')
    const inv = F.phone.parseQr(inviteText)
    F.ctl.lost.add('createSession')
    expect(await errCode(F.phone.pair(inv))).toBe('rete-assente')
    F.ctl.lost.clear()
    const retry = await errCode(async () => {
      const p = await F.phone.pair(inv)
      await w.until(() => P.pc.code !== undefined)
      expect(P.pc.code).toBe(p.code)
    })
    // Dopo la correzione di D3 il nuovo tentativo riusa le chiavi e riesce con lo stesso codice del PC.
    expect(retry).toBeUndefined()
    // Accettabile: riuscito con lo stesso codice del PC, oppure un errore chiaro che chiede un QR nuovo.
    // Inaccettabile: telefono "abbinato" con chiavi diverse da quelle viste dal PC (codici diversi).
    if (retry !== undefined) {
      expect(['qr-scaduto', 'qr-non-valido', 'errore-server', 'sessione-revocata', 'gia-inviata']).toContain(retry)
      // Il PC non deve restare a lungo "abbinato" a una chiave che nessun telefono mostra.
      await w.timers.tick(4_000)
      console.info(`QA4 N2: riprova → ${retry}; stato PC: ${last(P.states)}; codice PC: ${P.pc.code ?? '-'}`)
    }
  })

  it('N3 rete giù all\'invio: rete-assente, nulla caricato; al ritorno un solo invio', async () => {
    const w = world()
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    r.F.ctl.down.add('putTransfer')
    expect(await errCode(r.F.phone.send('vis-qa-1'))).toBe('rete-assente')
    r.F.ctl.down.clear()
    await r.F.phone.send('vis-qa-1')
    await w.until(() => last(r.P.states) === 'nota-pronta')
    expect(r.P.ctl.log.filter((e) => e.method === 'pcTake' && (e.result as Obj)?.status === 'ok').length).toBe(1)
  })

  it('N4 risposta persa all\'invio: il riprovare non crea un secondo trasferimento', async () => {
    const w = world()
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    r.F.ctl.lost.add('putTransfer')
    r.P.ctl.down.add('*') // il PC non ritira ancora
    expect(await errCode(r.F.phone.send('vis-qa-1'))).toBe('rete-assente')
    r.F.ctl.lost.clear()
    const retry = await errCode(r.F.phone.send('vis-qa-1'))
    expect([undefined, 'gia-inviata']).toContain(retry)
    const st = await w.server.phone().phoneStatus(r.invite.sessionId)
    expect(st!.pending).toBe(1)
    r.P.ctl.down.clear()
    await w.until(() => last(r.P.states) === 'nota-pronta')
    expect(last(r.P.states)).toBe('nota-pronta')
  })

  it('N5 rete giù per il polling del PC: resta nello stato, riprende al ritorno', async () => {
    const w = world()
    const P = w.pc()
    const F = w.phone()
    const { inviteText } = await P.pc.start('Poltrona QA')
    P.ctl.down.add('pcPoll')
    const paired = await F.phone.pair(F.phone.parseQr(inviteText))
    await w.timers.tick(10_000)
    expect(P.pc.code).toBeUndefined()
    P.ctl.down.clear()
    await w.until(() => P.pc.code !== undefined)
    expect(P.pc.code).toBe(paired.code)
  })

  it('N6 rete giù al ritiro: la nota resta sul server e si ritira al ritorno (una volta)', async () => {
    const w = world()
    const r = await pairUp(w)
    r.P.ctl.down.add('pcTake')
    r.F.phone.confirmStation(r.paired.code)
    await r.F.phone.send('vis-qa-1')
    await w.timers.tick(8_000)
    expect(last(r.P.states)).not.toBe('nota-pronta')
    r.P.ctl.down.clear()
    await w.until(() => last(r.P.states) === 'nota-pronta')
    expect(last(r.P.states)).toBe('nota-pronta')
    expect(r.P.ctl.log.filter((e) => e.method === 'pcTake' && (e.result as Obj)?.status === 'ok').length).toBe(1)
  })

  it('N7 risposta persa al ritiro: nessun blocco, nessun secondo testo cifrato (used/gone), errore chiaro', async () => {
    const w = world()
    const r = await pairUp(w)
    r.P.ctl.lost.add('pcTake')
    r.F.phone.confirmStation(r.paired.code)
    await r.F.phone.send('vis-qa-1')
    await w.timers.tick(4_000)
    r.P.ctl.lost.clear()
    await w.timers.tick(10_000)
    expect(last(r.P.states)).not.toBe('nota-pronta')
    const oks = r.P.ctl.log.filter((e) => e.method === 'pcTake' && (e.result as Obj)?.status === 'ok' && !e.error)
    expect(oks.length).toBe(0)
  })

  it('N8 pagina PC chiusa a metà (dopo l\'abbinamento): wipe, niente più richieste; il telefono non resta appeso', async () => {
    const w = world()
    const r = await pairUp(w)
    r.P.pc.wipe('chiusa')
    expect(r.P.pc.code).toBeUndefined()
    await settle()
    const n = r.P.ctl.log.length
    await w.timers.tick(20_000)
    expect(r.P.ctl.log.length).toBe(n)
    r.F.phone.confirmStation(r.paired.code)
    // Se la chiusura ha raggiunto il server (pcEnd, best effort) l'invio è rifiutato; altrimenti la nota resta in
    // attesa e scade. In nessun caso il telefono dice "ritirata".
    const code = await errCode(r.F.phone.send('vis-qa-1'))
    if (code === undefined) {
      expect(await r.F.phone.refresh()).toBe('inviata')
      await w.timers.tick(api.T.SESSION_TTL_MS)
      expect(await r.F.phone.refresh()).toBe('scaduta')
    } else {
      expect(code).toBe('sessione-revocata')
      expect(await r.F.phone.refresh()).not.toBe('ritirata')
    }
  })

  it('N9 pagina PC chiusa con la nota pronta (pagehide): wipe, reveal impossibile', async () => {
    const w = world()
    const r = await sendAndReceive(w)
    r.P.pc.wipe('chiusa')
    expect(await errCode(() => r.P.pc.reveal())).toBeDefined()
    expect(w.timers.pending()).toBe(0)
  })

  it('N10 app del telefono chiusa dopo l\'abbinamento: il PC resta abbinato fino alla scadenza, poi cancella', async () => {
    const w = world()
    const r = await pairUp(w)
    r.F.phone.dispose()
    await w.timers.tick(60_000)
    expect(last(r.P.states)).toBe('abbinato')
    await w.timers.tick(api.T.SESSION_TTL_MS)
    expect(['scaduta', 'revocata']).toContain(last(r.P.states))
    expect(w.timers.pending()).toBe(0)
  })

  it('N11 errori di rete non bloccano la revoca: revoca con rete giù → rete-assente, riprovabile', async () => {
    const w = world()
    const r = await pairUp(w)
    r.F.ctl.down.add('revoke')
    expect(await errCode(r.F.phone.revoke())).toBe('rete-assente')
    r.F.ctl.down.clear()
    await r.F.phone.revoke()
    await w.until(() => last(r.P.states) === 'revocata', 10_000)
    expect(last(r.P.states)).toBe('revocata')
  })
})

describe('QA4-T doppio tocco e gare', () => {
  // DIFETTO QA4-D1 (basso): il secondo send() fallisce con gia-inviata e riporta lo stato a 'confermato' anche se il
  // primo è andato a buon fine (phone.ts, send: fail(err, before)). Si corregge da solo al refresh successivo.
  // it.fails finché non è corretto: quando passa, togliere .fails.
  it('T1 due send() contemporanei (doppio tocco su Invia): un solo trasferimento, stato finale inviata', async () => {
    const w = world()
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    r.P.ctl.down.add('*')
    const res = await Promise.allSettled([r.F.phone.send('vis-qa-1'), r.F.phone.send('vis-qa-1')])
    expect(res.filter((x) => x.status === 'fulfilled').length).toBe(1)
    const rejected = res.find((x) => x.status === 'rejected') as PromiseRejectedResult | undefined
    expect((rejected?.reason as Obj)?.code).toBe('gia-inviata')
    expect(r.F.ctl.log.filter((e) => e.method === 'putTransfer' && !e.error).length).toBe(1)
    expect(r.F.phone.state).toBe('inviata')
    r.P.ctl.down.clear()
    await w.until(() => last(r.P.states) === 'nota-pronta')
    expect(last(r.P.states)).toBe('nota-pronta')
  })

  it('T2 revoca mentre l\'invio è in corso: alla fine nessuna nota ritirabile e il PC non mostra nulla', async () => {
    const w = world()
    const r = await pairUp(w)
    r.F.phone.confirmStation(r.paired.code)
    r.P.ctl.down.add('*')
    await Promise.allSettled([r.F.phone.send('vis-qa-1'), r.F.phone.revoke()])
    const st = await w.server.phone().phoneStatus(r.invite.sessionId)
    expect(st === null || (st.revoked && st.pending === 0)).toBe(true)
    r.P.ctl.down.clear()
    await w.until(() => ['revocata', 'nota-pronta'].includes(last(r.P.states)!), 10_000)
    expect(last(r.P.states)).toBe('revocata')
  })
})

describe('QA4-K orologi non allineati', () => {
  // DIFETTO QA4-D2 (basso, robustezza): il PC confronta la scadenza del server (expires_at) con il PROPRIO orologio.
  // Un PC avanti di oltre 10 minuti passa subito a "scaduta" dopo l'abbinamento (pc.ts, pollInvites/tick).
  // Proposta: scadenza locale = ora locale + (expires_at − ora del server) o al più SESSION_TTL_MS dall'abbinamento.
  it('K1 PC con l\'orologio avanti di 11 minuti: resta abbinato', async () => {
    const w = world()
    const ctl = newCtl()
    const states: string[] = []
    const pc = new api.PcReceiver({
      remote: wrapRemote(api, w.server.pc(), ctl),
      now: () => w.clock.now() + 11 * 60_000,
      setTimer: w.timers.setTimer,
      clearTimer: w.timers.clearTimer,
    })
    pc.subscribe((s: string) => states.push(s))
    const { inviteText } = await pc.start('PC con orologio avanti')
    const F = w.phone()
    await F.phone.pair(F.phone.parseQr(inviteText))
    await w.until(() => last(states) === 'abbinato', 6_000)
    await w.timers.tick(4_000)
    expect(last(states)).toBe('abbinato')
  })

  it('K2 PC con l\'orologio indietro di 11 minuti: abbinato (la scadenza la decide comunque il server)', async () => {
    const w = world()
    const states: string[] = []
    const pc = new api.PcReceiver({
      remote: wrapRemote(api, w.server.pc(), newCtl()),
      now: () => w.clock.now() - 11 * 60_000,
      setTimer: w.timers.setTimer,
      clearTimer: w.timers.clearTimer,
    })
    pc.subscribe((s: string) => states.push(s))
    const { inviteText } = await pc.start('PC indietro')
    const F = w.phone()
    await F.phone.pair(F.phone.parseQr(inviteText))
    await w.until(() => last(states) === 'abbinato') // stessa finestra degli altri test: con 6 s finti il carico della suite completa la faceva scadere
    expect(last(states)).toBe('abbinato')
    await w.timers.tick(api.T.SESSION_TTL_MS + 5_000)
    expect(['scaduta', 'revocata']).toContain(last(states))
  })
})

describe('QA4-I isolamento', () => {
  it('I1 due PC e due telefoni: ognuno riceve solo la propria nota', async () => {
    const w = world()
    w.addVisit(syntheticVisit(hash, { id: 'vis-b', sections: [{ section: 'domiciliari', lines: ['Spazzolino morbido (sintetico B)'] }] }))
    const a = await pairUp(w, 'PC A')
    const b = await pairUp(w, 'PC B')
    expect(a.invite.sessionId).not.toBe(b.invite.sessionId)
    a.F.phone.confirmStation(a.paired.code)
    b.F.phone.confirmStation(b.paired.code)
    await b.F.phone.send('vis-b')
    await a.F.phone.send('vis-qa-1')
    await w.until(() => last(a.P.states) === 'nota-pronta' && last(b.P.states) === 'nota-pronta')
    expect(JSON.stringify(a.P.pc.reveal())).not.toContain('sintetico B')
    expect(JSON.stringify(b.P.pc.reveal())).toContain('sintetico B')
    expect(JSON.stringify(b.P.pc.reveal())).not.toContain('Lucidatura')
  })

  it('I2 il segreto di un PC non apre la sessione di un altro', async () => {
    const w = world()
    const a = await pairUp(w, 'PC A')
    const b = await pairUp(w, 'PC B')
    const secretB = b.P.ctl.log.find((e) => e.method === 'pcPoll')!.args[1] as string
    const res = await w.server.pc().pcPoll(a.invite.sessionId, secretB)
    expect(res.status).not.toBe('paired')
  })

  it('I3 un altro utente non vede né revoca la sessione (RLS owner)', async () => {
    const w = world()
    const a = await pairUp(w)
    const intruder = w.server.phone('utente-b')
    expect(await intruder.phoneStatus(a.invite.sessionId).catch(() => null)).toBeNull()
    await intruder.revoke(a.invite.sessionId).catch(() => undefined)
    await w.timers.tick(4_000)
    expect(last(a.P.states)).toBe('abbinato')
    const own = await w.server.phone('utente-a').phoneStatus(a.invite.sessionId)
    expect(own!.revoked).toBe(false)
  })

  it('I4 un altro utente non può caricare una nota nella sessione altrui', async () => {
    const w = world()
    const a = await pairUp(w)
    const intruder = w.server.phone('utente-b')
    const code = await errCode(
      intruder.putTransfer({ id: '0a0a0a0a-0000-4000-8000-00000000beef', sessionId: a.invite.sessionId, seq: 1, ciphertext: 'A'.repeat(100) }),
    )
    expect(code).toBeDefined()
    await w.timers.tick(4_000)
    expect(last(a.P.states)).toBe('abbinato')
  })

  it('I5 un telefono che rilegge lo stesso QR non crea una seconda sessione con lo stesso id', async () => {
    const w = world()
    const a = await pairUp(w)
    const other = w.phone('utente-a')
    const code = await errCode(other.phone.pair(other.phone.parseQr(a.inviteText)))
    expect(code).toBeDefined()
    await w.timers.tick(4_000)
    expect(a.P.pc.code).toBe(a.paired.code)
  })
})
