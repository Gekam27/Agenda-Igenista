import { chairPath } from '../../ui/chairPath'

/** Messaggi per l'igienista, scelti dal codice stabile dei motori (i `message` dei motori sono tecnici). */
const BY_CODE: Record<string, string> = {
  'spazio-insufficiente': 'Memoria del dispositivo piena. L’ultima modifica è ancora qui ma non è salvata: libera spazio e tocca Riprova.',
  'errore-salvataggio': 'L’ultima modifica non è ancora salvata. Tocca Riprova prima di uscire.',
  'seduta-inesistente': 'Questa seduta non è più disponibile su questo dispositivo.',
  'seduta-chiusa': 'La seduta è chiusa: gli appunti non si possono più cambiare.',
  'seduta-in-pausa': 'La seduta è in pausa. Riprendila per dettare.',
  'paziente-diverso': 'Questa seduta appartiene a un’altra persona. Esci e riaprila dall’appuntamento.',
  'conflitto-scheda': 'La seduta è cambiata in un’altra finestra. Controlla e ripeti l’operazione.',
  'bozza-non-corrente': 'La bozza è cambiata in un’altra finestra. Ecco la versione aggiornata.',
  'bozza-obsoleta': 'Gli appunti sono cambiati. La bozza è stata aggiornata: ricontrollala.',
  'validazione-bozza-fallita': 'La bozza non ha superato i controlli automatici e non è stata salvata. Gli appunti sono intatti.',
  'revisione-incompleta': 'Ci sono ancora voci da verificare.',
  'niente-da-approvare': 'Non c’è nessuna voce clinica da approvare.',
  'campo-non-proposto': 'Un dato confermato non corrisponde più alla bozza. Ricontrollalo.',
  'visita-inesistente': 'La visita non è più in cartella.',
}

export function errorText(e: unknown): string {
  const code = (e as { code?: unknown } | undefined)?.code
  if (typeof code === 'string') return BY_CODE[code] ?? 'Operazione non riuscita. Riprova.'
  // Gli errori dell'archivio senza codice sono già frasi per chi usa l'app (es. paziente cancellato altrove).
  return e instanceof Error && e.name === 'Error' && e.message ? e.message : 'Operazione non riuscita. Riprova.'
}

/** true se il comando è riuscito in memoria e manca solo la scrittura su disco (il motore la ritenta). */
export function keptInMemory(e: unknown): boolean {
  const code = (e as { code?: unknown } | undefined)?.code
  return code === 'spazio-insufficiente' || code === 'errore-salvataggio'
}

/** Indirizzo di una seduta già iniziata. Dalla visita: l'appuntamento può essere stato spostato o cancellato. */
export function seatPath(patientId: string, visitId: string): string {
  return `${chairPath(patientId)}?visita=${encodeURIComponent(visitId)}`
}

/**
 * Esegue tutti i comandi anche se uno resta solo in memoria (il motore lo ritenta): fermarsi al primo perderebbe i
 * successivi senza dirlo. Alla fine rilancia quell'errore; ogni altro errore interrompe subito.
 */
export async function runAll(steps: (() => Promise<unknown>)[]): Promise<void> {
  let kept: unknown
  for (const step of steps) {
    try {
      await step()
    } catch (e) {
      if (!keptInMemory(e)) throw e
      kept = e
    }
  }
  if (kept) throw kept
}

export function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })
}
