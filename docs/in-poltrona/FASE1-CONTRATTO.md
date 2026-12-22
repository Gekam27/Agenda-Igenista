# In poltrona v2 — Fase 1: contratto tecnico

Stato: approvata da Mario il 22/12/2026. Riferimento: [IN-POLTRONA-ARCHITETTURA.md](../IN-POLTRONA-ARCHITETTURA.md) §5.3, §5.5, §8 (fase 1), §9.
Fase 1 = **motore degli appunti** + **motore di dettatura** + correzione C9/C10, con test approfonditi. Solo logica: l'interfaccia è di Codex.

## Fuori dalla Fase 1 (non anticipare)
- Persistenza in Dexie, nuova versione v8, recupero dopo chiusura, esclusione dal backup: **Fase 2**. In Fase 1 lo stato vive in memoria dietro l'interfaccia `ChairRepository`, con un'implementazione in memoria; la Fase 2 aggiungerà quella Dexie senza cambiare le API.
- Bozza, riordino L1 v2, approvazione, `ApprovedNote`: Fase 3. In Fase 1 esiste solo `joinedText(session)` (testo degli appunti attivi **clinici** in ordine, per l'attuale `Visit.notes` e "Sistema le note"; vedi "Visibilità").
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
  versions: { text: string; source: SegmentSource; engine?: EngineId; processing: Processing; at: number; reason: 'creato' | 'modificato' | 'ridettato' | 'annullato' | 'ripristinato' }[]  // cronologia, la prima = creazione; non si accorcia mai
  createdAt: number; updatedAt: number
  deleted: boolean            // cestino fino alla chiusura della seduta
  visibility: 'clinico' | 'personale'   // vedi "Visibilità"; ogni versione porta anche la sua `visibility`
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

## Visibilità degli appunti ("Clinico" / "Solo personale")

Decisione di Mario (22/12/2026): **gli appunti classificati "Solo personale" sono SEMPRE esclusi dalla
documentazione destinata allo studio e al paziente.** La regola vive nel dominio (`src/domain/chair/session.ts`),
non nell'interfaccia.

- `type Visibility = 'clinico' | 'personale'` (`types.ts`). `ChairSegment.visibility`, predefinito `'clinico'`;
  `NewSegmentInput.visibility?`. Ogni `SegmentVersion` porta la `visibility` valida da quella versione in poi.
- **Riclassificazione:** `setSegmentVisibility(session, ref, id, visibility, now)` / `manager.segments.setVisibility(ref, id, visibility)`.
  Annullabile (operazione `riclassificazione`), stessa visibilità = nessun effetto (`next === prev`), versione
  `reason: 'riclassificato'` in `versions` (testo invariato). Ammessa in pausa e sugli appunti nel cestino; in seduta
  chiusa → `seduta-chiusa`.
- **Correzioni:** `editSegment`/`redictateSegment` conservano la visibilità dell'appunto. **Annulla/ripristina:**
  annullare una modifica/ridettatura riporta il testo e NON tocca la visibilità; annullare una riclassificazione
  riporta esattamente la visibilità precedente (versione `annullato`/`ripristinato` con la visibilità risultante).
- **Doppia pressione:** `addSegment` con stesso id e contenuto ma visibilità diversa → `id-duplicato` (mai perdere
  in silenzio l'intenzione "personale").
- **Valori sconosciuti:** rifiutati in ingresso (`Error`, errore di programmazione); in uscita tutto ciò che non è
  esattamente `'clinico'` (anche un campo mancante) è trattato come personale: si sbaglia dalla parte della riservatezza.
- **Dettatura:** `beginDictation(visitId, patientId, { visibility? })` e `beginDictationSync(…, { visibility? })`:
  la corsa porta la visibilità (predefinito `'clinico'`) e ogni risultato consegnato, anche in ritardo, la eredita.
  `DictationRun.visibility` la espone.
- **Rifiuti della dettatura:** ogni esito `ok: false` di `deliverDictation` porta `visibility` (quella della corsa;
  corsa sconosciuta → `'personale'`, perché non si può sapere: si sbaglia dalla parte della riservatezza). **Se la UI
  ripropone il testo rifiutato, DEVE ripassarla:** `segments.add(ref, { text: o.text, source: 'tastiera', visibility: o.visibility })`.
  Senza, il testo diventerebbe clinico per difetto.
- **Formato e caricamento (per la Fase 2):** `createSession` imposta `schema: 2` (`SESSION_SCHEMA`). Chi carica una
  seduta da un archivio passa da `normalizeSession(raw)`: `schema: 2` → invariata (un appunto senza `visibility`
  resta trattato come personale, mai "riparato" in clinico); `schema` assente → seduta della Fase 1 (in memoria,
  prima della visibilità, tutto clinico): appunti, versioni e pile ricevono `'clinico'`; schema sconosciuto o
  seduta malformata → `Error`.

**Composizione (⚠️ cambia il significato di `joinedText`):**

| Funzione | Contenuto | Uso |
|---|---|---|
| `joinedText(session)` / `manager.joinedText(visitId)` | **solo clinici** attivi, uno per riga | come prima, ora senza personali |
| `notesForVisit(session)` / `manager.notesForVisit(visitId)` | = `forThirdParties(session).text` | **l'unico** modo di comporre `Visit.notes` dalla seduta |
| `forThirdParties(session)` / `manager.forThirdParties(visitId)` | `{ visitId, patientId, segments: {id, seq, text}[], text }`, congelato, solo clinici attivi, **senza** `versions`/`rawText`/provenienza; `seq` **rinumerato 0..n-1** tra i clinici (le posizioni originali rivelerebbero i personali) | **guardia unica** verso terzi |
| `clinicalSegments(session)` / `personalSegments(session)` | appunti attivi per visibilità | UI locale |
| `personalText(session)` / `manager.personalText(visitId)` | solo personali | **solo** per mostrarli separati nella seduta |

**Regola per ogni uscita futura:** `Visit.notes`, riepilogo paziente, PDF e stampa per terzi, esportazioni AI, MCP,
trasferimento telefono-PC (Fase 4), link condivisi devono essere alimentati **soltanto** da `forThirdParties` /
`notesForVisit`. `forThirdParties` non porta la cronologia perché le versioni di un appunto possono contenere testo
scritto quando era personale. Gli appunti personali restano nella seduta locale e, in Fase 3, in "Promemoria
personali", che non viene mai esportato.

Prove (`src/domain/chair/visibility.test.ts`): composizione, riclassificazione, correzioni, cronologia,
annulla/ripristina, dettatura personale, proprietà con 6 semi × 400 passi casuali (aggiunte, modifiche,
ridettature, riclassificazioni, annulla, ripristina, cestino, riordino, pausa) in cui un marcatore presente solo
negli appunti personali non compare mai in `joinedText`/`notesForVisit`/`forThirdParties` a nessun passo; export AI
alimentato da `notesForVisit`; rifiuti della dettatura con visibilità; `normalizeSession`.
**Guardia sugli import** (`src/domain/chair/testing/importGuard.ts`, funzione pura `checkChairIsolation(sources, { allowed })`
applicata a tutte le sorgenti di `src/` e `mcp/src`): risolve ogni import statico, `import()`, riesportazione,
`require`, `import.meta.glob` (relativo, `@/`, `/src/`, `src/`; estensioni .ts/.tsx/.js/.jsx/.mjs/.cjs/.mts; `index`)
e vieta ogni bersaglio in `src/domain/chair` diverso da `types`, `dictation`, `testing/fakeRecognizer`; vieta anche
`import()` non letterale, stringhe che nominano `domain/chair/...` non pubblico, gli identificatori `activeSegments`,
`clinicalSegments`, `personalSegments`, `personalText`, `rawText`, `ChairSegment`, `ChairSession`, `ChairSessionManager`
e l'accesso `.versions` (commenti esclusi). Esenti: i file interni elencati in `KNOWN_CHAIR_FILES`, i test (`*.test.*`,
fuori dal build) e l'elenco `allowed` (oggi vuoto). Un **nuovo** file dentro `src/domain/chair` non censito è
controllato. 24 sonde sintetiche in memoria provano ogni scorciatoia. Oggi nessun file dell'app scrive gli appunti della
seduta in `Visit.notes` o in un'esportazione: la guardia impedisce che succeda senza passare dal dominio.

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

### Agente 1 — motore degli appunti (`session.ts`, `manager.ts`)

Differenze rispetto al §9.1 del documento di architettura e alle note di questo contratto:

1. **Ogni comando riceve `{ visitId, patientId }` (`SessionRef`).** Il §9.1 indicava `segments.update(id, text)`, `remove(id)`, `pause(visitId)`… Ora: `segments.add(ref, input)`, `segments.update(ref, id, text | { text, source? })`, `segments.redictate(ref, id, { text, source, engine?, processing?, incomplete? })`, `segments.remove(ref, id)`, `segments.restore(ref, id)`, `segments.reorder(ref, ids)`, `pause(ref)`, `resume(ref)`, `close(ref)`, `undo(ref)`, `redo(ref)`. `start(visitId, patientId)` (il §9.1 aveva solo `visitId`). Motivo: regola 1 (isolamento) e pazienti omonimi.
2. **`previous?: string` sostituito da `versions[]`** (già previsto da questo contratto): cronologia completa con `source`, `engine`, `processing`, `at`, `reason` per ogni versione; `rawText` non cambia mai.
3. **`source`/`engine`/`processing` dell'appunto = provenienza del testo corrente** (l'ultima versione). Per l'invariante UI 8 ("sorgente online indicata") usare `segmentUsedServer(segment)`, che guarda anche le versioni precedenti.
4. **Nuovo codice di errore `id-duplicato`** in `types.ts` (unica modifica a quel file): `addSegment` con un id già usato da un appunto con contenuto diverso. Senza, la scelta era tra sovrascrivere un appunto o ignorare silenziosamente un testo: entrambe perdite di dati.
5. **`segments.remove/restore` restituiscono l'appunto, `segments.reorder` e i comandi di seduta la seduta.** I comandi puri restituiscono sempre la seduta; se non c'è effetto restituiscono lo stesso oggetto (`next === prev`).
6. **`deliverDictation(result)` non lancia mai per i casi previsti**: restituisce `DeliveryOutcome` (`{ ok: true, segment, duplicate }` oppure `{ ok: false, code, message, text, result, visitId?, patientId? }`). Sorgente: `'voce-locale'` solo con `processing: 'dichiarato-dal-browser'`, altrimenti `'voce-online'` (anche con `'sconosciuto'`: non si dichiara locale ciò che non si sa); `processing` resta registrato tale e quale. Lo stesso risultato consegnato due volte (stessi `runId`, `at`, `text`, `incomplete`) crea un solo appunto. I risultati dopo `endDictation` sono accettati (servono a C9). Le corse ricordate sono al massimo `maxRuns` (100); oltre → `corsa-sconosciuta` con il testo.
7. **Altre API aggiunte**: `list()`, `activeRun()`, `getRun(runId)`, `endDictation(runId)`; funzioni pure `findSegment`, `canUndo`, `canRedo`, `isVoiceSource`, `defaultProcessing`, `sourceForDictation`; costante `UNDO_LIMIT = 200`.
8. **Regole di dettaglio scelte** (non specificate prima):
   - `joinedText` unisce gli appunti attivi con `\n` (uno per riga).
   - La modifica a mano spegne `incomplete`; la modifica con testo identico su un appunto `incomplete` vale come conferma (annullabile, nessuna nuova versione). Sono modificabili anche gli appunti nel cestino.
   - `redictateSegment` è dettatura: rifiutata in pausa (`seduta-in-pausa`), come `addSegment` con sorgente vocale.
   - `restoreSegment` rimette l'appunto nella posizione che aveva (o in fondo se ora gli attivi sono meno).
   - ~~Annullare un'aggiunta toglie l'appunto dalla seduta~~ — **sostituito dalla revisione finale (punto 4)**: annullare un'aggiunta sposta l'appunto nel cestino; l'annullamento totale riporta allo stato ATTIVO iniziale.
   - Pausa/ripresa non sono annullabili; `closeSession` svuota le pile e **conserva** gli appunti nel cestino (`deleted: true`, non più ripristinabili). La loro eliminazione definitiva è da decidere in Fase 2/3.
   - `start` su una seduta chiusa la restituisce chiusa (nessuna riapertura in Fase 1).
   - I tempi della seduta non scendono mai, anche se l'orologio del telefono torna indietro.
   - `InMemoryChairRepository` congela in profondità le sedute salvate: una mutazione accidentale dalla UI lancia un errore.

## Agente 2

### API (per Codex e per l'Agente 1)
- `src/domain/chair/dictation.ts` (puro): `detectCapabilities(env)`, `processingOf`, `processingLabel`, `dictationError`/`errorMessage`, `KEYBOARD_HINT`, `DictationController` (`start({ runId, engine })`, `pause()`, `resume()`, `stop(): Promise<void>`, `cancel()` (QA giro 2), `stopNow()` (revisione finale), `handleHidden()`, `clearError()`, `setResultHandler()`, `subscribe`/`getSnapshot` adatti a `useSyncExternalStore`). Riconoscitore, preparazione, timer e visibilità sono iniettati.
- `src/ui/dictation/webSpeech.ts`: `readDictationEnv`/`syncDictationEnv`, `platformOf`, `isStandalone`, `ensureLocalRecognition`, `probeAvailability`, `createWebSpeechRecognizer`, `watchPageVisibility`, `pageVisible`, consenso Safari (`ONLINE_KEY`, `onlineDictationAllowed`, `setOnlineDictation`).
- `src/ui/useDictation.ts`: stessa forma di prima (`listening, interim, error, preparing, start, stop, supported, onlinePossible`) più `state, pause, resume, cancel, flushNow, capabilities, processing`; `browserController(onResult)` per legare la dettatura a `ChairSessionManager` (`runId` = `beginDictationSync(...)` nel tocco, `onResult` → `deliverDictation`; vedi "Revisione finale").
- Finti per test e QA: `src/domain/chair/testing/fakeRecognizer.ts` (`FakeRecognizer`, `FakeClock`), `src/ui/dictation/testing/fakeWebSpeech.ts` (`fakeCtor`, `UA`).

### Compatibilità dispositivi
| Piattaforma | Motore dell'app | Verificato dai test (finti riconoscitori, jsdom) | Da provare su dispositivo fisico |
|---|---|---|---|
| iPhone/iPad Safari, scheda | nessuno senza consenso → tastiera; `safari-online` (`server`) solo col consenso | rilevamento (anche iPadOS che si presenta come Mac, Chrome/Firefox per iOS = WebKit), avvio sincrono dentro il tocco, consenso mai acceso da solo, messaggio "senza internet" | che `start()` parta davvero dal tocco; comportamento di `continuous`, risultati definitivi che Safari a volte non manda (coperti dall'intermedio salvato come incompleto); `onend` all'uscita in background; permesso microfono ripetuto |
| iPhone/iPad web app sulla Home | come la scheda | `standalone` riconosciuto, stesse regole | permesso microfono a ogni avvio (bug WebKit 215884/327237); sospensione in background; Wake Lock |
| Android Chrome (e Samsung, Firefox Android) | nessuno → tastiera | riconoscimento solo online = non disponibile, mai il foglio "Safari/Apple" (prima compariva), `supported` falso dopo la sonda di `available()` → Chair apre la tastiera | che Chrome Android esponga o no `available()` e cosa risponda; apertura della tastiera e microfono di Gboard |
| Chrome/Edge desktop 139+ | `webspeech-local` (`dichiarato-dal-browser`) | `available()`/`install()` con `processLocally: true`, scaricamento (`preparing`), italiano non disponibile → tastiera | che `it-IT` sia davvero scaricabile; tempi di `onend` dopo `stop()`; riavvii dopo il silenzio |
| Firefox desktop | 161+: locale come Chrome; prima: nessuno | rilevamento dei due casi | comportamento reale della 161 |
| Browser senza Web Speech | nessuno → tastiera | sì | — |

Verificato dai test (tutti con dati sintetici): ogni transizione di stato; C9 (definitivo dopo `stop()`, intermedio salvato come `incomplete: true`, tempo massimo 1,5 s, smontaggio, `pagehide`/pagina nascosta, pagina tipo Chair che salva dopo `await stop()`); C10 (nessun controllo finto, trattamento sempre `dichiarato-dal-browser`/`server`, nessun testo che affermi "sul telefono"); tutti i codici d'errore; microfono perso a metà frase; doppie pressioni; risultati in ritardo; limite di 5 riavvii in 10 s; nessun `getUserMedia`/`MediaRecorder`/`AudioContext`/`fetch(` nel codice di dettatura.
Non verificabile senza dispositivi: dove avviene davvero il riconoscimento (l'app non può saperlo), i tempi e l'ordine reali degli eventi dei browser, il rumore dello studio.

### Modifiche al contratto (Agente 2)
1. `tidyDictation` spostato in `src/domain/tidyDictation.ts` (puro, serve al controller); `src/ui/useDictation.ts` lo riesporta.
2. `src/domain/chair/types.ts` non è cambiato.
3. Codici d'errore: oltre a quelli del contratto, `bad-grammar`, `phrases-not-supported` (del browser) e dell'app `locale-non-disponibile`, `avvio-fallito`, `troppi-riavvii`, `sconosciuto` (con il codice originale in `raw`). `no-speech` e `aborted` non sono errori: segue `onend` e il riavvio.
4. Eventi arrivati **dopo** il tempo massimo di `stop()` vengono ignorati (contati in `ignoredLate`): l'intermedio è già stato consegnato come incompleto e un definitivo tardivo creerebbe un doppione.
5. `useDictation`: `stop()` ora restituisce `Promise<void>`, `start()` `Promise<boolean>`; `onText(text, result)` riceve anche il `DictationResult` (Chair usa solo il testo). `onlineDictationPossible()`/`onlinePossible` valgono solo su WebKit e mai su Android; `supported` dopo la sonda di `available()` diventa falso se l'italiano locale non è disponibile né scaricabile.
6. `src/pages/Chair.tsx`, solo per C9 e senza cambi visivi: "Fine" ed "Esci" fanno `await dict.stop()` e salvano lo stato più recente (`latest.current`) invece di quello catturato prima dello stop.
7. Safari online è `preferred` solo se il consenso è già stato dato (scelta esplicita dell'utente); senza consenso non si usa mai.
8. Limite noto: se la pagina viene chiusa dal sistema mentre l'ultima frase è ancora in corso, quella frase si perde finché la Fase 2 non salva i risultati su disco; i definitivi già arrivati sono nelle note e Chair li salva quando la pagina va in background. *Ridotto dalla revisione finale (punto 3): su pagehide/background anche l'intermedio viene consegnato (incompleto) e salvato subito; resta il caso in cui il sistema chiude la pagina senza alcun evento.*

### QA giro 2 — modifiche al contratto
1. **`DictationController.cancel(): void`** (nuovo, richiesto dal design): scarta la frase in corso. Ferma il
   riconoscimento (`abort`) **senza** consegnare l'intermedio rimasto; i risultati già consegnati (definitivi, e
   intermedi già salvati come incompleti da una pausa) restano; gli eventi successivi del riconoscitore sono ignorati
   (`ignoredLate`). Sincrono: stato `inattivo` subito; una `stop()`/`pause()` in attesa si risolve; da `inattivo` o
   `errore` non fa niente. Esposto anche come `useDictation().cancel()`.
2. **`start({ runId })` con un `runId` diverso da quello in corso** (preparazione, ascolto, pausa) — *aggiornato dalla
   revisione finale (punto 1): la nuova corsa non aspetta più la chiusura della vecchia* — chiude prima la
   corsa in corso come `stop()` (C9, col vecchio `runId`), poi parte la nuova; risolve come la nuova `start`. Con lo
   **stesso** `runId` resta una doppia pressione senza effetto. La UI che lega la dettatura a `ChairSessionManager`
   chiama `beginDictation` sulla seduta nuova e poi `start` con quel `runId`; per il doppio tocco su "Detta" deve
   riusare la corsa attiva (come fa `useDictation`), altrimenti l'ascolto viene chiuso e riaperto (innocuo per i
   dati, ma su Safari l'avvio dopo `onend` è fuori dal tocco: da verificare sul dispositivo).
3. **`DictationResult.at` strettamente crescente** per controller (al più +1 ms rispetto all'orologio), così la
   chiave anti-doppione di `deliverDictation` non confonde due frasi identiche ravvicinate.
4. **`useDictation` non chiama `available()` all'apertura**: solo dopo il tocco su "Detta" (prima della risposta,
   API locale presente = si prova, come prima della Fase 1). Il punto 5 della sezione Agente 2 ("`supported` diventa
   falso dopo la sonda") resta vero, ma la sonda avviene al primo tocco: su un telefono senza italiano locale il
   primo tocco mostra il rimando alla tastiera, i successivi aprono la tastiera.

## Revisione finale — modifiche al contratto e decisioni aperte

### Correzioni (con test)
1. **Nuovo tocco su "Detta" durante l'arresto (gesto di Safari).** `DictationController.start()` non aspetta più
   `onend` né il tempo massimo: la vecchia corsa passa a un *riconoscitore in chiusura* che continua a consegnare i
   suoi definitivi col **vecchio** `runId` (l'intermedio rimasto diventa incompleto a `onend`, a un errore o dopo
   ~1,5 s), e il nuovo riconoscitore viene creato e avviato **nella stessa chiamata**, dentro il tocco. Se il nuovo
   `start()` lancia perché il vecchio tiene ancora il microfono, il vecchio viene chiuso subito (intermedio salvato
   come incompleto) e si riprova una volta. Vale anche per il cambio di corsa mentre si ascolta (cambio paziente) e
   durante la preparazione. Le promesse di `stop()`/`pause()` della vecchia corsa si risolvono quando ha consegnato
   tutto. Da verificare su iPhone: che Safari accetti un secondo riconoscitore mentre il primo sta chiudendo (se no
   scatta il ripiego descritto).
2. **`deliverDictation` non rifiuta mai.** Un errore del repository che non è un `ChairError` (quota, IndexedDB
   chiuso, bug) diventa `{ ok: false, code: 'errore-salvataggio', text, result, error }` (nuovo codice in
   `ChairErrorCode`). La coda della seduta non si blocca. `onResult` del controller (e `onText` di `useDictation`)
   può restituire una promessa: un rifiuto va a `onDeliveryError` (in `useDictation`: `console.error`) e non diventa
   mai un rifiuto non gestito. **La UI deve mostrare ogni esito `ok: false`** (il testo è in `text`): un esito
   scartato in silenzio è testo perso.
3. **C9 in Chair su pagehide/background.** `DictationController.stopNow()` (nuovo, sincrono) consegna subito
   l'intermedio rimasto come `incomplete: true` (anche delle corse in chiusura), interrompe il riconoscitore e
   risolve le attese; `handleHidden()` ora lo usa. `useDictation().flushNow()` (nuovo, stabile) lo espone; Chair lo
   chiama all'inizio del suo salvataggio di pagehide/visibilitychange, e il risultato della dettatura aggiorna subito
   anche `latest` (i salvataggi che non aspettano il disegno vedono le ultime parole). Solo logica, nessun cambio
   visivo.
4. **Annulla non distrugge testo.** Annullare un'aggiunta sposta l'appunto nel cestino (`deleted: true`,
   ripristinabile con `restoreSegment`; redo lo rimette nella sua posizione). Undo/redo di modifica e ridettatura
   riportano testo e provenienza aggiungendo una versione `'annullato'`/`'ripristinato'`: `versions` non si accorcia
   mai, e `segmentUsedServer` continua a vedere un passaggio dai server anche dopo l'annullamento. Undo/redo
   ripristinano esattamente lo **stato visibile** (appunti attivi, ordine, testo e provenienza correnti); il cestino
   e la cronologia possono crescere. Undo totale = nessun appunto attivo in più rispetto all'inizio.
5. **`beginDictationSync(visitId, patientId): string`** (nuovo): `runId` sincrono, così `controller.start` si
   chiama nel tocco senza `await`. Non controlla la seduta: pausa, chiusura, paziente ed esistenza sono verificati a
   ogni consegna, e `deliverDictation` restituisce il rifiuto **con il testo**. `beginDictation` (asincrona, con
   controllo) resta. Sequenza consigliata nel tocco su "Detta":
   ```ts
   const cur = controller.getSnapshot()
   const busy = cur.state === 'preparazione' || cur.state === 'ascolto' || cur.state === 'in-pausa'
   const runId = busy && cur.runId ? cur.runId : manager.beginDictationSync(visitId, patientId) // doppio tocco = stessa corsa
   void controller.start({ runId, engine })          // nessun await prima: Safari vuole start() dentro il tocco
   // controller.setResultHandler((r) => manager.deliverDictation(r).then(showIfRejected))
   ```
6. **Doppio tocco durante l'arresto**: con la sequenza sopra (o `useDictation.start`) parte una sola corsa; un
   secondo `start` con lo stesso `runId` non fa niente.
7. **Smontaggio / gesto indietro mentre si detta**: la pulizia di `useDictation` chiama `stopNow()`, quindi
   l'ultimo `onText` riceve l'intermedio **prima** che la pagina sparisca; gli eventi tardivi del riconoscitore
   interrotto sono ignorati (niente doppioni). Chair, allo smontaggio, salva ciò che non era ancora in fila per il
   salvataggio (senza toccare l'indirizzo della pagina successiva).
8. **Testi**: `audio-capture` torna a "Nessun microfono trovato." (testo di prima della Fase 1).

Test: `session.test.ts` ("revisione finale #4 …"), `manager.test.ts` ("revisione finale #2", "#5"),
`dictation.test.ts` ("revisione finale #1/#6", "#2", "#3/#7", "#8"), `useDictation.test.tsx` ("revisione finale …"),
`src/pages/Chair.test.tsx` (Salva ed esci, Esci, pagehide, visibilitychange, smontaggio).

### Testi per Codex
Ogni testo visibile all'utente **aggiunto o cambiato** in Fase 1 (Codex può riscriverli; i codici restano):

| Dove | Chiave | Testo attuale | Stato |
|---|---|---|---|
| `dictation.ts` `errorMessage` | `troppi-riavvii` | La dettatura si è fermata più volte di seguito: tocca di nuovo per riprendere. | nuovo (prima non esisteva il caso) |
| `dictation.ts` `processingLabel` | `dichiarato-dal-browser` | Sul dispositivo secondo il browser (l’app non può verificarlo) | nuovo, non ancora mostrato da Chair |
| `dictation.ts` `processingLabel` | `server` | Passa da server esterni | nuovo, non ancora mostrato da Chair |
| `dictation.ts` `processingLabel` | `sconosciuto` | Non verificabile dall’app | nuovo, non ancora mostrato da Chair |
| `dictation.ts` `errorMessage` | `bad-grammar`, `phrases-not-supported` | La dettatura si è interrotta. | stesso testo di ripiego di prima |
| `dictation.ts` `errorMessage` | `locale-non-disponibile` | `KEYBOARD_HINT` | stesso testo di prima |

Invariati rispetto a prima: `not-allowed`, `service-not-allowed`, `audio-capture`, `network` (e la variante Safari),
`language-not-supported`, `avvio-fallito`, `sconosciuto`, `KEYBOARD_HINT`, tutti i testi di `Chair.tsx`.
I `message` di `ChairError` e di `DeliveryOutcome` (es. "La seduta è in pausa.", "Il risultato non è stato salvato:
il testo va riproposto.") sono **tecnici**, non pensati per l'utente: la UI scelga il testo dal `code`.

### Decisioni aperte (NON implementate) e note per l'integrazione
- **(a) Visibilità degli appunti — DECISA e implementata** (vedi "Visibilità degli appunti"). La categoria
  clinica (prestazioni, osservazioni…) resta della Fase 3.
- **(c) Pausa e frasi successive.** `pause()` consegna l'intermedio (incompleto); un risultato arrivato dopo la
  ripresa apre un **nuovo** appunto. Unire i frammenti di una stessa frase è una scelta di UI o della Fase 2/3.
- **(d) "Annulla ultimo" (ultimo appunto dettato) usa `segments.remove(ref, lastId)`, non `undo()`:** `undo`
  annulla l'ultima *operazione* della seduta, che può essere una modifica a mano o un riordino.
- **(e) Tieni premuto per dettare:** l'avvio deve avvenire su `touchstart`/`pointerdown` (dentro il gesto), non dopo
  un timer di pressione prolungata: Safari online rifiuta `start()` fuori dal gesto.
- **(f) Misura / Sondaggio / Conferma / Simulazione** sono dati strutturati di fasi successive, **non** valori di
  `SegmentSource` (che resta `voce-locale | voce-online | tastiera | frase-rapida`).
- **(g) Telefono senza consenso alla dettatura online:** flusso tastiera (microfono della tastiera), per scelta.
- **Da verificare su iPhone reale:** il limite di 5 riavvii automatici in 10 s (Safari chiude l'ascolto dopo il
  silenzio con tempi propri: il limite potrebbe scattare durante pause normali di lavoro), e il punto 1 sopra.

### Visibilità — modifiche al contratto §9 e istruzioni per Codex
1. **Nuovi campi:** `ChairSegment.visibility`, `SegmentVersion.visibility`, `VersionReason` + `'riclassificato'`,
   `ChairOp` + `{ kind: 'riclassificazione', before, after }`, `DictationRun.visibility`, tipo `DictationRunOptions`.
2. **Nuove API:** `manager.segments.setVisibility(ref, id, 'clinico' | 'personale')`, `manager.notesForVisit(visitId)`,
   `manager.forThirdParties(visitId)`, `manager.personalText(visitId)`; pure `setSegmentVisibility`, `isClinical`,
   `clinicalSegments`, `personalSegments`, `personalText`, `forThirdParties`, `notesForVisit`; tipi
   `ThirdPartyView`, `ThirdPartySegment`.
3. **Cambiato:** `joinedText` ora esclude i personali.
4. **Come collegare la UI:**
   - Scrivere un promemoria personale: `segments.add(ref, { text, source: 'tastiera', visibility: 'personale' })`.
   - Pulsante "Detta promemoria personale": `const runId = m.beginDictationSync(visitId, patientId, { visibility: 'personale' })`
     nel tocco, poi `controller.start({ runId, engine })` come per la dettatura normale.
   - Segnare/riportare un appunto: `segments.setVisibility(ref, id, 'personale' | 'clinico')` (annullabile con `undo(ref)`).
   - Mostrare i personali **separati** dagli appunti clinici (`personalSegments(session)` / `clinicalSegments(session)`),
     con un'indicazione chiara "Solo personale"; mai mescolati nell'anteprima della nota per lo studio.
   - Per salvare in `Visit.notes` usare **solo** `notesForVisit` (o `forThirdParties(...).text`), mai `activeSegments`
     né `personalText`. La schermata "In poltrona" che importa `session`/`manager` va passata in `allowed` alla
     chiamata di `checkChairIsolation` in `src/domain/chair/visibility.test.ts`; un modulo di esportazione non va mai
     aggiunto lì.
   - Testo rifiutato da `deliverDictation` (`ok: false`): riproporlo con `visibility: o.visibility`.
   - Fase 2: ogni seduta letta dall'archivio passa da `normalizeSession`.
