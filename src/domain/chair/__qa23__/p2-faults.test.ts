// @vitest-environment node
/**
 * QA Fase 2 — condizioni di errore: spazio insufficiente durante l'autosalvataggio, transazione interrotta,
 * cassaforte bloccata, riga danneggiata, due schede sulla stessa seduta.
 * Contratto: FASI2-3-CONTRATTO.md, Fase 2 punti 3, 4, 7; "QA (agente 3)".
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Qa, abortError, codeOf, live, openEnv, quotaError, settle } from './adapter'
import { failWrites, seedRef } from './fixtures'

const qa = new Qa(import.meta.glob(['../*.ts', '../organize/**/*.ts', '../../../data/**/*.ts', '!../**/*.test.ts', '!../../../data/**/*.test.ts', '!../../../data/index.ts']))

afterEach(() => vi.restoreAllMocks())

const texts = async (env: Awaited<ReturnType<typeof openEnv>>, visitId: string) => live(await env.m.get(visitId)).map((s) => s.text)

describe('Fase 2 · spazio insufficiente', () => {
  it('QuotaExceededError durante l\'autosalvataggio → spazio-insufficiente; in memoria lo stato nuovo; salvataggio in sospeso; retryPending salva', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Salvato prima' })
    const fault = failWrites(env.store, ['chairSessions'], quotaError)
    expect(await codeOf(() => env.m.add(ref, { id: 'q1', text: 'Dettato a quota piena' }))).toBe('spazio-insufficiente')
    expect(fault.hits).toBeGreaterThan(0)
    expect(await texts(env, ref.visitId)).toEqual(['Salvato prima', 'Dettato a quota piena']) // nessun testo perso
    expect(await env.m.pending(ref.visitId)).toBe(true)
    // Sul disco c'è ancora lo stato precedente (lettura da una seconda istanza).
    const other = await env.reload()
    expect(await texts(other, ref.visitId)).toEqual(['Salvato prima'])
    fault.heal()
    await env.m.retryPending()
    expect(await env.m.pending(ref.visitId)).toBe(false)
    expect(await texts(await env.reload(), ref.visitId)).toEqual(['Salvato prima', 'Dettato a quota piena'])
  })

  it('cinque comandi di fila a quota piena: tutti in memoria e nell\'ordine giusto; il comando successivo (spazio tornato) salva tutto', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    const fault = failWrites(env.store, ['chairSessions'], quotaError)
    for (let i = 1; i <= 5; i++) expect(await codeOf(() => env.m.add(ref, { id: `q${i}`, text: `Appunto ${i}` }))).toBe('spazio-insufficiente')
    expect(await texts(env, ref.visitId)).toEqual(['Appunto 1', 'Appunto 2', 'Appunto 3', 'Appunto 4', 'Appunto 5'])
    fault.heal()
    await env.m.add(ref, { id: 'q6', text: 'Appunto 6' })
    expect(await env.m.pending(ref.visitId)).toBe(false)
    const env2 = await env.reload()
    expect(await texts(env2, ref.visitId)).toEqual(['Appunto 1', 'Appunto 2', 'Appunto 3', 'Appunto 4', 'Appunto 5', 'Appunto 6'])
    // anche la pila di annullamento è completa
    expect((await env2.m.get(ref.visitId))!.undo.length).toBe(6)
  })

  it('quota avvolta in un errore di transazione Dexie (AbortError con inner QuotaExceededError) → spazio-insufficiente', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    const wrapped = () => Object.assign(new Error('Transaction aborted'), { name: 'AbortError', inner: quotaError() })
    const fault = failWrites(env.store, ['chairSessions'], wrapped)
    expect(await codeOf(() => env.m.add(ref, { text: 'Testo' }))).toBe('spazio-insufficiente')
    fault.heal()
  })

  it('a quota piena anche la modifica, il riclassifica e l\'annulla restano in memoria e vengono salvati dopo', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    const a = await env.m.add(ref, { text: 'Placca abbondante' })
    await env.m.add(ref, { text: 'Seconda' })
    const fault = failWrites(env.store, ['chairSessions'], quotaError)
    await settle(() => env.m.update(ref, a.id, 'Placca moderata'))
    await settle(() => env.m.setVisibility(ref, a.id, 'personale'))
    await settle(() => env.m.undo(ref))
    const mem = await env.m.get(ref.visitId)
    fault.heal()
    await env.m.retryPending()
    const disk = await (await env.reload()).m.get(ref.visitId)
    expect(JSON.parse(JSON.stringify(disk!.raw.segments))).toEqual(JSON.parse(JSON.stringify(mem!.raw.segments)))
    expect(live(disk).find((s) => s.id === a.id)?.text).toBe('Placca moderata')
    expect(live(disk).find((s) => s.id === a.id)?.visibility).toBe('clinico')
  })

  it('quota piena su una seduta non blocca le altre sedute', async () => {
    const env = await openEnv(qa)
    const a = await seedRef(env.store, 0)
    const b = await seedRef(env.store, 2)
    await env.m.start(a.ref)
    await env.m.start(b.ref)
    const fault = failWrites(env.store, ['chairSessions'], quotaError, { times: 1 })
    expect(await codeOf(() => env.m.add(a.ref, { text: 'A a quota piena' }))).toBe('spazio-insufficiente')
    await env.m.add(b.ref, { text: 'B salvato' })
    expect(await texts(await env.reload(), b.ref.visitId)).toEqual(['B salvato'])
    fault.heal()
  })
})

describe('Fase 2 · transazione interrotta (chiusura a metà salvataggio)', () => {
  it('AbortError durante il salvataggio: sul disco resta l\'ultimo stato completo, leggibile; nessuna riga a metà', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Completo 1' })
    await env.m.add(ref, { text: 'Completo 2' })
    const good = (await env.rows('chairSessions'))[0]
    const fault = failWrites(env.store, ['chairSessions', 'chairDrafts'], abortError)
    const r = await settle(() => env.m.add(ref, { text: 'Interrotto' }))
    fault.heal()
    expect(r.ok, 'il comando deve segnalare il salvataggio non riuscito').toBe(false)
    const rows = await env.rows('chairSessions')
    expect(rows).toHaveLength(1)
    expect(rows[0].payload).toBe(good.payload)
    await expect(env.decrypt('chairSessions', rows[0])).resolves.toBeTruthy()
    // "Chiusura" dell'app: il nuovo avvio vede l'ultimo stato completo.
    expect(await texts(await env.reload(), ref.visitId)).toEqual(['Completo 1', 'Completo 2'])
  })

  it('database chiuso di colpo durante un comando (app uccisa): alla riapertura stato prima o dopo, decifrabile', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Prima' })
    const p = settle(() => env.m.add(ref, { text: 'Durante' }))
    env.store.db.close()
    await p
    const env2 = await env.reload()
    const seen = await texts(env2, ref.visitId)
    expect([['Prima'], ['Prima', 'Durante']]).toContainEqual(seen)
    await expect(env2.decrypt('chairSessions', (await env2.rows('chairSessions'))[0])).resolves.toBeTruthy()
  })

  it('riga danneggiata sul disco: le altre sedute si recuperano; quella danneggiata non restituisce mai testo inventato', async () => {
    const env = await openEnv(qa)
    const a = await seedRef(env.store, 0)
    const b = await seedRef(env.store, 2)
    await env.m.start(a.ref)
    await env.m.start(b.ref)
    await env.m.add(a.ref, { text: 'Sana' })
    await env.m.add(b.ref, { text: 'Da rovinare' })
    await env.store.db.table('chairSessions').update(b.ref.visitId, { payload: 'v1.AAAAdanneggiato' })
    const env2 = await env.reload()
    const u = await env2.m.unfinished()
    expect(u.map((x) => x.visitId)).toContain(a.ref.visitId)
    const r = await settle(() => env2.m.get(b.ref.visitId))
    if (r.ok) expect(r.value === undefined || live(r.value).length === 0).toBe(true)
    expect(await texts(env2, a.ref.visitId)).toEqual(['Sana'])
  })
})

describe('Fase 2 · cassaforte bloccata', () => {
  it('con la cassaforte bloccata nessuna lettura né scrittura; dopo lo sblocco tutto com\'era', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Prima del blocco' })
    env.store.vault.lock()
    expect((await settle(() => env.m.add(ref, { text: 'Durante il blocco' }))).ok).toBe(false)
    const u = await settle(() => env.m.unfinished())
    if (u.ok) expect(u.value).toEqual([])
    const g = await settle(() => env.m.get(ref.visitId))
    if (g.ok) expect(JSON.stringify(g.value ?? '')).not.toContain('Prima del blocco')
    // Sul disco nulla in chiaro.
    expect(JSON.stringify(await env.rows('chairSessions'))).not.toContain('Prima del blocco')
    const env2 = await env.reload()
    expect(await texts(env2, ref.visitId)).toEqual(['Prima del blocco'])
  })

  it('blocco mentre un salvataggio è in sospeso (quota): il testo non viene scritto in chiaro da nessuna parte', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    const fault = failWrites(env.store, ['chairSessions'], quotaError)
    await settle(() => env.m.add(ref, { text: 'kvinsospeso testo' }))
    env.store.vault.lock()
    fault.heal()
    await settle(() => env.m.retryPending())
    for (const t of env.store.db.tables) expect(JSON.stringify(await t.toArray()), t.name).not.toContain('kvinsospeso')
  })
})

describe('Fase 2 · due schede sulla stessa seduta', () => {
  it('scritture alternate da due schede: nessuna perdita silenziosa (o entrambe salvate, o il conflitto è segnalato)', async () => {
    const tabA = await openEnv(qa)
    const { ref } = await seedRef(tabA.store)
    await tabA.m.start(ref)
    const tabB = await tabA.reload() // stessa app aperta in un'altra scheda
    const outcomes: boolean[] = []
    outcomes.push((await settle(() => tabA.m.add(ref, { id: 'a1', text: 'Dalla scheda A uno' }))).ok)
    outcomes.push((await settle(() => tabB.m.add(ref, { id: 'b1', text: 'Dalla scheda B uno' }))).ok)
    outcomes.push((await settle(() => tabA.m.add(ref, { id: 'a2', text: 'Dalla scheda A due' }))).ok)
    const accepted = ['Dalla scheda A uno', 'Dalla scheda B uno', 'Dalla scheda A due'].filter((_, i) => outcomes[i])
    const disk = await texts(await tabA.reload(), ref.visitId)
    expect([...disk].sort()).toEqual([...accepted].sort())
  })

  it('scritture contemporanee da due schede (10 + 10): ogni appunto accettato è sul disco', async () => {
    const tabA = await openEnv(qa)
    const { ref } = await seedRef(tabA.store)
    await tabA.m.start(ref)
    const tabB = await tabA.reload()
    const jobs = []
    for (let i = 0; i < 10; i++) {
      jobs.push(settle(() => tabA.m.add(ref, { id: `A${i}`, text: `A ${i}` })).then((r) => (r.ok ? `A ${i}` : undefined)))
      jobs.push(settle(() => tabB.m.add(ref, { id: `B${i}`, text: `B ${i}` })).then((r) => (r.ok ? `B ${i}` : undefined)))
    }
    const accepted = (await Promise.all(jobs)).filter((x): x is string => !!x)
    const disk = await texts(await tabA.reload(), ref.visitId)
    expect([...disk].sort()).toEqual([...accepted].sort())
    expect(accepted.length, 'almeno le scritture di una scheda devono riuscire').toBeGreaterThanOrEqual(10)
  })

  it('una scheda con la seduta già chiusa dall\'altra non la riapre né la sovrascrive', async () => {
    const tabA = await openEnv(qa)
    const { ref } = await seedRef(tabA.store)
    await tabA.m.start(ref)
    await tabA.m.add(ref, { text: 'Uno' })
    const tabB = await tabA.reload()
    await tabB.m.get(ref.visitId)
    await tabA.m.close(ref)
    await settle(() => tabB.m.add(ref, { text: 'Scritto dopo la chiusura' }))
    const s = await (await tabA.reload()).m.get(ref.visitId)
    expect(s?.status).toBe('chiusa')
    expect(live(s).map((x) => x.text)).toEqual(['Uno'])
  })
})
