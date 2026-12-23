// @vitest-environment node
/**
 * QA Fasi 2 e 3, giro 2 — sonde della revisione avversaria sul codice unito (privacy delle voci manuali,
 * invalidazione, guasti durante composizione/approvazione, due schede sulla bozza, dettatura a quota piena).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Qa, approveAll, codeOf, live, openEnv, quotaError, settle } from './adapter'
import { EXAMPLES, failWrites, fold, seedRef } from './fixtures'

const qa = new Qa(import.meta.glob(['../*.ts', '../organize/**/*.ts', '../../../data/**/*.ts', '!../**/*.test.ts', '!../../../data/**/*.test.ts', '!../../../data/index.ts']))
afterEach(() => vi.restoreAllMocks())

async function session(texts: { text: string; visibility?: 'clinico' | 'personale' }[]) {
  const env = await openEnv(qa)
  const { ref } = await seedRef(env.store)
  await env.m.start(ref)
  const ids: string[] = []
  for (const s of texts) ids.push((await env.m.add(ref, s)).id)
  return { env, ref, ids, chair: await env.chair() }
}

describe('revisione · privacy delle voci manuali', () => {
  it('voce aggiunta a mano in personali: mai in Visit.notes, approvedNote o uscite per terzi', async () => {
    const { env, ref, chair } = await session(EXAMPLES[0].segments)
    let d = await chair.compose(ref)
    d = await chair.addItem(d, 'personali', 'Chiamare zqmanuale per la fattura')
    await approveAll(chair, d)
    const v = await env.store.visits.get(ref.visitId)
    expect(JSON.stringify(v)).not.toContain('zqmanuale')
    const out = await chair.outputs(ref)
    for (const k of ['notaStudio', 'riepilogoPaziente', 'campiStrutturati', 'daMonitorare'] as const) expect(out[k]).not.toContain('zqmanuale')
  })

  it('voce modificata a mano e poi il suo appunto diventa "Solo personale": la voce non esce più verso terzi', async () => {
    const { env, ref, ids, chair } = await session([{ text: 'Sanguinamento al sondaggio kvbase.' }, { text: 'Eseguita lucidatura.' }])
    let d = await chair.compose(ref)
    d = await chair.editItem(d, d.items.find((i) => i.text.includes('kvbase'))!.id, 'Sanguinamento al sondaggio kvbase, rivisto')
    await env.m.setVisibility(ref, ids[0], 'personale')
    const d2 = await chair.compose(ref)
    for (const i of d2.items.filter((x) => x.text.includes('kvbase'))) expect(i.section).toBe('personali')
    await approveAll(chair, d2)
    expect(JSON.stringify(await env.store.visits.get(ref.visitId))).not.toContain('kvbase')
  })

  it('appunto personale riclassificato clinico DOPO l\'approvazione → da-riapprovare', async () => {
    const { env, ref, ids, chair } = await session([{ text: 'Eseguita lucidatura.' }, { text: 'Tartaro sul 31.', visibility: 'personale' }])
    await approveAll(chair, await chair.compose(ref))
    await env.m.setVisibility(ref, ids[1], 'clinico')
    expect((await chair.approvalStatus(ref)).status).toBe('da-riapprovare')
  })
})

describe('revisione · guasti durante composizione e approvazione', () => {
  it('quota piena salvando la bozza: errore spazio-insufficiente, nessuna versione a metà; poi si compone', async () => {
    const { env, ref, chair } = await session(EXAMPLES[0].segments)
    const fault = failWrites(env.store, ['chairDrafts'], quotaError)
    expect(await codeOf(() => chair.compose(ref))).toBe('spazio-insufficiente')
    fault.heal()
    expect(await env.rows('chairDrafts')).toHaveLength(0)
    expect((await chair.compose(ref)).items.length).toBeGreaterThan(0)
  })

  it('quota piena salvando la VISITA all\'approvazione: Visit invariata, nessuna nota; riprovando si approva', async () => {
    const { env, ref, chair } = await session(EXAMPLES[0].segments)
    const d = await chair.compose(ref)
    const fault = failWrites(env.store, ['visits'], quotaError)
    expect((await settle(() => approveAll(chair, d))).ok).toBe(false)
    fault.heal()
    const v = await env.store.visits.get(ref.visitId)
    expect(v?.approvedNote).toBeUndefined()
    expect(v?.notes).toBe('')
    const cur = (await chair.current(ref))!
    const a = await approveAll(chair, cur)
    expect(a.version).toBe(1)
  })

  it('due schede sulla stessa bozza: un comando sulla versione superata è rifiutato (mai sovrascrittura silenziosa)', async () => {
    const tabA = await session(EXAMPLES[0].segments)
    const tabB = await tabA.env.reload()
    const chairB = await tabB.chair()
    const v1 = await tabA.chair.compose(tabA.ref)
    const item = v1.items[0]
    await chairB.editItem(v1, item.id, 'Modifica dalla scheda B')
    const r = await settle(() => tabA.chair.editItem(v1, item.id, 'Modifica dalla scheda A'))
    expect(r.ok, 'la scheda A lavora su una versione superata').toBe(false)
    const cur = (await tabA.chair.current(tabA.ref))!
    expect(cur.items.some((i) => i.text === 'Modifica dalla scheda B')).toBe(true)
  })
})

describe('revisione · dettatura a quota piena', () => {
  it('deliverDictation a quota piena: rifiuto con il testo e la visibilità, nessun appunto fantasma', async () => {
    const { env, ref } = await session([])
    const runId = (await env.m.raw.beginDictation(ref.visitId, ref.patientId, { visibility: 'personale' })) as string
    const fault = failWrites(env.store, ['chairSessions'], quotaError)
    const out = (await env.m.raw.deliverDictation({ text: 'Dettato a quota piena', engine: 'webspeech-local', processing: 'dichiarato-dal-browser', incomplete: false, runId, at: Date.now() })) as Record<string, unknown>
    fault.heal()
    expect(out.ok).toBe(false)
    expect(out.text).toBe('Dettato a quota piena')
    expect(out.visibility).toBe('personale')
    const s = await env.m.get(ref.visitId)
    expect(live(s).map((x) => fold(x.text))).not.toContain('dettato a quota piena')
  })
})
