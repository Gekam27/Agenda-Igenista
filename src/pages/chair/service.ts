import { store } from '../../data'
import { openChairComposer, type ChairComposer } from '../../domain/chair/organize/composer'
import { openChairPersistence, type ChairPersistence } from '../../domain/chair/persistence'
import type { ChairErrorCode, DictationResult, Visibility } from '../../domain/chair/types'

/** Motori delle Fasi 2 e 3 legati alla cassaforte attuale. */
export interface ChairTools {
  cp: ChairPersistence
  composer: ChairComposer
}

let current: ChairTools | undefined
let opening: Promise<ChairTools> = Promise.resolve() as unknown as Promise<ChairTools>

/**
 * Una sola istanza per cassaforte, conservata anche a schermata chiusa: gli appunti non ancora scritti su disco
 * (memoria piena, app bloccata) e i risultati di dettatura in ritardo vivono qui, non nella pagina.
 */
export function openChair(): Promise<ChairTools> {
  const run = async () => {
    if (current && (await current.cp.isCurrent())) {
      if (current.cp.manager.pendingSaves().length) await current.cp.manager.retryPending()
      return current
    }
    current?.cp.dispose()
    current = undefined
    unsaved = []
    const cp = await openChairPersistence(store)
    current = { cp, composer: openChairComposer(cp, store) }
    return current
  }
  opening = opening.then(run, run)
  return opening
}

/** Testo dettato che la seduta non ha accettato: resta qui finché non viene salvato o scartato a mano. */
export interface UnsavedText {
  id: string
  visitId?: string
  patientId?: string
  text: string
  visibility: Visibility
  code: ChairErrorCode
}

let unsaved: readonly UnsavedText[] = []
const listeners = new Set<() => void>()

export const unsavedTexts = {
  get: () => unsaved,
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  },
  add(t: UnsavedText) {
    unsaved = [...unsaved, t]
    listeners.forEach((l) => l())
  },
  remove(id: string) {
    unsaved = unsaved.filter((t) => t.id !== id)
    listeners.forEach((l) => l())
  },
}

/**
 * Consegna un risultato di dettatura alla seduta della sua corsa. `ready` crea visita e seduta al primo appunto.
 * Funziona anche dopo la chiusura della schermata; un rifiuto finisce sempre in `unsavedTexts`, col testo.
 */
export async function deliver(tools: ChairTools, ready: () => Promise<unknown>, result: DictationResult): Promise<void> {
  await ready().catch(() => undefined) // se non riesce, la consegna qui sotto viene rifiutata col testo
  const out = await tools.cp.manager.deliverDictation(result)
  if (out.ok || out.code === 'testo-vuoto') return
  unsavedTexts.add({
    id: `${result.runId}|${result.at}`,
    visitId: out.visitId,
    patientId: out.patientId,
    text: out.text,
    visibility: out.visibility,
    code: out.code,
  })
}
