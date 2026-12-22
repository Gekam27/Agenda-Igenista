/**
 * Prove comuni a ogni implementazione di ChairDraftRepository (in memoria e Dexie). Solo per i test.
 */
import { expect, it } from 'vitest'
import type { ChairDraftRepository } from '../drafts'
import { ChairError } from '../types'

const A = { visitId: 'v1', patientId: 'p1' }
const B = { visitId: 'v2', patientId: 'p2' }

/** Comportamento comune a ogni implementazione di ChairDraftRepository (riusato dai test Dexie). */
export function draftRepositoryContract(make: () => Promise<ChairDraftRepository<{ text: string }>>) {
  it('versioni crescenti, testa, precedente/successiva, ramo dopo annulla', async () => {
    const r = await make()
    expect(await r.latest(A)).toBeUndefined()
    expect(await r.head(A)).toBeUndefined()
    const v1 = await r.save(A, { status: 'bozza', payload: { text: 'uno' } })
    const v2 = await r.save(A, { status: 'bozza', payload: { text: 'due' } })
    expect([v1.version, v2.version]).toEqual([1, 2])
    expect(v2.parentId).toBe(v1.id)
    expect((await r.head(A))!.id).toBe(v2.id)
    // Annulla = testa sulla precedente.
    const prev = await r.previous(A, v2.id)
    expect(prev!.id).toBe(v1.id)
    await r.setHead(A, prev!.id)
    expect((await r.head(A))!.payload.text).toBe('uno')
    expect((await r.next(A, v1.id))!.id).toBe(v2.id)
    expect(await r.next(A, v2.id)).toBeUndefined()
    expect(await r.previous(A, v1.id)).toBeUndefined()
    // Nuova modifica dopo l'annullamento: ramo da v1, numero 3 (mai riusato).
    const v3 = await r.save(A, { status: 'bozza', payload: { text: 'tre' } })
    expect(v3.version).toBe(3)
    expect(v3.parentId).toBe(v1.id)
    expect((await r.list(A)).map((d) => d.payload.text)).toEqual(['uno', 'due', 'tre'])
    expect((await r.latest(A))!.id).toBe(v3.id)
  })

  it('isolamento tra visite e pazienti; copie; stato; cancellazione', async () => {
    const r = await make()
    const a = await r.save(A, { status: 'bozza', payload: { text: 'A' } })
    await r.save(B, { status: 'bozza', payload: { text: 'B' } })
    expect((await r.list(A)).map((d) => d.payload.text)).toEqual(['A'])
    expect(await r.get(B, a.id)).toBeUndefined()
    await expect(r.list({ visitId: 'v1', patientId: 'omonimo' })).rejects.toMatchObject({ code: 'paziente-diverso' })
    await expect(r.save({ visitId: 'v1', patientId: 'omonimo' }, { status: 'x', payload: { text: 'x' } })).rejects.toBeInstanceOf(ChairError)
    // Copie: modificare il risultato non cambia l'archivio.
    const got = (await r.get(A, a.id))!
    got.payload.text = 'manomesso'
    expect((await r.get(A, a.id))!.payload.text).toBe('A')
    expect((await r.setStatus(A, a.id, 'approvata')).status).toBe('approvata')
    expect((await r.get(A, a.id))!).toMatchObject({ status: 'approvata', payload: { text: 'A' } })
    await expect(r.setHead(A, 'nessuna')).rejects.toMatchObject({ code: 'appunto-inesistente' })
    await expect(r.previous(A, 'nessuna')).rejects.toMatchObject({ code: 'appunto-inesistente' })
    await expect(r.save(A, { status: 'x', parentId: 'nessuna', payload: { text: 'x' } })).rejects.toMatchObject({ code: 'appunto-inesistente' })
    // Doppia pressione con lo stesso id.
    const d1 = await r.save(A, { id: 'fisso', status: 'bozza', payload: { text: 'una volta' } })
    const d2 = await r.save(A, { id: 'fisso', status: 'bozza', payload: { text: 'una volta' } })
    expect(d2).toEqual(d1)
    await expect(r.save(B, { id: 'fisso', status: 'bozza', payload: { text: 'altra' } })).rejects.toMatchObject({ code: 'id-duplicato' })
    expect(await r.deleteAll(A)).toBe(2)
    expect(await r.list(A)).toEqual([])
    expect(await r.head(A)).toBeUndefined()
    expect((await r.list(B)).length).toBe(1)
  })
}
