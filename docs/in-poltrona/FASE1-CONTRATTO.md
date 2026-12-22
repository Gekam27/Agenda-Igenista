# In poltrona v2 — Fase 1: contratto tecnico

Stato: approvata da Mario il 22/12/2026. Riferimento: [IN-POLTRONA-ARCHITETTURA.md](../IN-POLTRONA-ARCHITETTURA.md) §5.3, §5.5, §8 (fase 1), §9.
Fase 1 = **motore degli appunti** + **motore di dettatura** + correzione C9/C10, con test approfonditi. Solo logica: l'interfaccia è di Codex.

## Fuori dalla Fase 1 (non anticipare)
- Persistenza in Dexie, nuova versione v8, recupero dopo chiusura, esclusione dal backup: **Fase 2**. In Fase 1 lo stato vive in memoria dietro l'interfaccia `ChairRepository`, con un'implementazione in memoria; la Fase 2 aggiungerà quella Dexie senza cambiare le API.
- Bozza, riordino L1 v2, approvazione, `ApprovedNote`: Fase 3. In Fase 1 esiste solo `joinedText(session)` (testo degli appunti attivi in ordine, per l'attuale `Visit.notes` e "Sistema le note").
- Trasferimento al PC: Fase 4.
- Nessun servizio a pagamento, nessuna API AI, nessuna modifica a Supabase, `min_protocol`, `LEGACY_BLOB_WRITE`.

## File e proprietà
| File | Chi | Contenuto |
|---|---|---|
| `src/domain/chair/types.ts` | thread principale | tipi condivisi (già scritto, modificabile solo con motivo) |
| `src/domain/chair/session.ts` (+ test) | Agente 1 | modello e comandi puri della seduta |
| `src/domain/chair/manager.ts` (+ test) | Agente 1 | `ChairSessionManager`, `ChairRepository`, repo in memoria, instradamento dei risultati di dettatura |
| `src/domain/chair/dictation.ts` (+ test) | Agente 2 | tipi dei motori, rilevamento capacità (puro, ambiente iniettato), macchina a stati del controller con riconoscitore iniettato |
| `src/ui/dictation/webSpeech.ts` (+ test) | Agente 2 | adattatori reali su `window` (Web Speech), visibilità, consenso Safari |
| `src/ui/useDictation.ts` | Agente 2 | stessa API pubblica di oggi (Chair.tsx non cambia), implementata sul nuovo controller; C9 e C10 corretti |
| `src/domain/chair/__qa__/`, `src/ui/dictation/__qa__/` | Agente 3 | scenari QA con dati sintetici e finti riconoscitori |

`src/domain` non ha DOM (tsconfig.sw): niente `window`, `document`, `localStorage` lì.

## Motore degli appunti (Agente 1)

```ts
interface ChairSegment {
  id: string; visitId: string; patientId: string
  seq: number                 // posizione (0..n-1 tra gli attivi dopo ogni riordino)
  source: SegmentSource; engine?: EngineId; processing: Processing
  rawText: string             // come arrivato, mai modificato
  text: string                // testo corrente
  incomplete: boolean         // risultato provvisorio salvato all'uscita: da controllare
  versions: { text: string; source: SegmentSource; engine?: EngineId; processing: Processing; at: number; reason: 'creato' | 'modificato' | 'ridettato' }[]  // cronologia, la prima = creazione
  createdAt: number; updatedAt: number
  deleted: boolean            // cestino fino alla chiusura della seduta
}
interface ChairSession {
  visitId: string; patientId: string
  status: 'attiva' | 'in-pausa' | 'chiusa'
  segments: ChairSegment[]    // anche i cancellati (deleted=true)
  undo: ChairOp[]; redo: ChairOp[]   // al massimo 200 ciascuno
  createdAt: number; updatedAt: number
}
```
Comandi puri (stato → nuovo stato, mai mutazioni; errori come `ChairError`): `createSession`, `addSegment`, `editSegment`, `redictateSegment` (conserva la versione precedente), `removeSegment`, `restoreSegment`, `reorderSegments` (permutazione completa degli id attivi, altrimenti `ordine-non-valido`), `pauseSession`, `resumeSession`, `closeSession`, `undo`, `redo`, `joinedText`, `activeSegments`.

Regole:
1. **Isolamento.** Ogni comando sugli appunti riceve `{ visitId, patientId }` e li confronta con la seduta: se il paziente non coincide → `paziente-diverso`. Un appunto non cambia mai seduta né paziente. Pazienti omonimi sono distinti solo dagli id.
2. **Idempotenza contro la doppia pressione.** `addSegment` accetta un `id` scelto dal chiamante: se esiste già con lo stesso contenuto, nessun effetto; `removeSegment` di un appunto già cancellato e `restoreSegment` di uno attivo non fanno niente; pausa su seduta in pausa e ripresa su seduta attiva non fanno niente. Nessuna operazione nulla entra nella pila di annullamento.
3. **Testo vuoto** (dopo trim) → `testo-vuoto`; mai un appunto vuoto.
4. **Pausa.** In pausa non si accettano risultati di dettatura (`seduta-in-pausa`), ma si possono scrivere, modificare, cancellare e riordinare appunti a mano. Seduta chiusa: solo lettura (`seduta-chiusa`).
5. **Annulla/ripristina** coprono aggiunta, modifica, ridettatura, cancellazione, ripristino, riordino. Un nuovo comando svuota `redo`.
6. **Provenienza.** `source`, `engine`, `processing` di ogni versione restano registrati; `joinedText` non li mostra.

`ChairSessionManager` (API in §9.1 del documento di architettura, nome `store.chair.*` in futuro):
`start(visitId, patientId)` (crea o riprende), `get(visitId)`, `segments.add/update/redictate/remove/restore/reorder`, `pause/resume/close`, `undo/redo`, `joinedText`, `subscribe(visitId, listener)`.
**Instradamento dettatura:** `beginDictation(visitId, patientId) → runId` lega la corsa alla seduta; `deliverDictation(result)` mette il risultato nella seduta del suo `runId`, **mai** in quella aperta al momento; `runId` sconosciuto → `corsa-sconosciuta`; seduta in pausa o chiusa → il risultato non va perso: torna come rifiuto con il testo, da proporre alla UI. Una sola corsa attiva per volta: `beginDictation` su un'altra seduta chiude la corsa precedente (i risultati in ritardo della vecchia corsa vanno comunque alla vecchia seduta).

## Motore di dettatura (Agente 2)

- **Capacità** (`detectCapabilities(env)` puro): per ogni motore `{ id, available, processing, needsConsent, reason }`.
  - `webspeech-local`: solo se `SpeechRecognition.available({ langs:['it-IT'], processLocally:true })` risponde `'available'` (o dopo `install`). `processing: 'dichiarato-dal-browser'`.
  - `safari-online`: solo Safari/WebKit con riconoscimento ma senza API locale, solo con consenso salvato sul dispositivo; `processing: 'server'`. Mai scelto in automatico.
  - Chrome Android e ogni browser con riconoscimento solo online: **non disponibile** (si usa la tastiera).
  - Ripiego manuale sempre disponibile: `processing: 'sconosciuto'`.
- **Controller** (riconoscitore iniettato, testabile senza browser): stati `inattivo → preparazione → ascolto ⇄ in-pausa → arresto → inattivo`, più `errore`. `start(runId)`, `pause()`, `resume()`, `stop(): Promise<void>`. Risultati intermedi solo per la UI; i definitivi come `DictationResult`.
- **C9:** `stop()` si risolve solo dopo `onend` (o dopo un tempo massimo, ~1,5 s); i risultati definitivi arrivati nel frattempo vengono consegnati; un intermedio rimasto senza definitivo viene consegnato con `incomplete: true`. Lo stesso quando si esce dalla schermata, l'app va in background o il microfono si perde.
- **C10:** togliere il controllo finto `r.processLocally !== true`; la garanzia è solo la risposta di `available()`, e la si chiama per quello che è: una dichiarazione del browser.
- **Interruzioni:** `audio-capture`, `not-allowed`, `service-not-allowed`, `network`, `language-not-supported` → stato `errore` con codice e messaggio italiano, ultimi frammenti salvati come sopra. Riavvio automatico dopo un `onend` dovuto al silenzio solo finché l'utente vuole ascoltare e la pagina è visibile, al massimo 5 volte in 10 s.
- **Niente audio**: nessun `getUserMedia`, `MediaRecorder`, `AudioContext` nel codice di dettatura (test che lo verifica).
- `useDictation` mantiene la stessa API pubblica usata da `src/pages/Chair.tsx`.

## Interfacce per Codex
Ogni file esporta tipi documentati con JSDoc. La UI chiama solo `ChairSessionManager`, `useDictation` (o un futuro hook che li unisce) e legge `ChairSession`. Modifiche al contratto §9 del documento di architettura vanno elencate in fondo a questo file.

## Modifiche al contratto §9
(da compilare dagli agenti)
