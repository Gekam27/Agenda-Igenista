# In poltrona v2 — Fasi 2 e 3: contratto tecnico

Approvate da Mario il 22/12/2026 (missione "completamento del motore In poltrona"). Riferimenti: docs/IN-POLTRONA-ARCHITETTURA.md (§5, §6, §8, §9), docs/in-poltrona/FASE1-CONTRATTO.md (incl. "Visibilità"), docs/in-poltrona/FASE1-QA.md, docs/AFFIDABILITA-DATI.md, docs/CONSOLIDAMENTO-DATI.md, docs/CONFLITTI-CLINICI.md.

Vincoli: nessuna modifica diretta a Supabase, nessun servizio a pagamento, nessun modello generativo o API esterna, nessun dato sanitario reale, nessuna modifica a min_protocol, LEGACY_BLOB_WRITE attivo, niente trasferimento QR, nessuna modifica di design oltre allo stretto necessario (Codex sta implementando Nordic Clinical), nessun audio salvato. Logica dietro interfacce TypeScript documentate e stabili.

Decisione di Mario: gli appunti "Solo personale" sono SEMPRE esclusi da tutto ciò che va allo studio o al paziente (nota clinica, riepilogo paziente, PDF/stampa, esportazioni AI, MCP, trasferimento PC, link condivisi). Ogni percorso verso terzi passa da `forThirdParties` / `notesForVisit` (Fase 1) o dagli output clinici della Fase 3.

## Fase 2 — persistenza reale delle sedute (branch claude/in-poltrona-fase2)

> **Aggiornamento (Dexie v10).** Le due tabelle restano solo locali, ma di ogni seduta esiste ora una copia cifrata
> (`chairNotes`) nel backup, nelle istantanee e nella sincronizzazione. Dove qui sotto si legge che sedute e bozze non
> vengono inviate, ricevute, salvate nel backup o riportate da un annullamento, vale `BOZZE-PROTETTE.md`.

1. **Dexie v8** (dopo la v7 della PR 44), due tabelle SOLO LOCALI:
   - `chairSessions`: una riga per seduta (`id = visitId`), indici in chiaro minimi (`id, patientId, status, updatedAt, owner`), tutto il resto (la `ChairSession` intera con appunti, cronologia, pile di annullamento) nel `payload` cifrato con la stessa cifratura per riga delle altre tabelle (AES-256-GCM, AAD `tabella:id:v1`, DEK del vault).
   - `chairDrafts`: versioni delle bozze (una riga per versione: `id, visitId, patientId, version, status, owner`), payload cifrato opaco per la Fase 2 (la Fase 3 ne definisce il contenuto: `ChairDraft`). La Fase 2 fornisce salvataggio, elenco per seduta, ultima versione, versione precedente/successiva (annulla/ripristina tra versioni), cancellazione.
   - `owner` = identità del vault/account locale corrente (scegliere il dato esistente più adatto, es. id del vault o utente cloud collegato): righe di un altro owner non si leggono mai.
2. **Mai** nella outbox della sincronizzazione, **mai** nei backup `.agenda`, **mai** nelle istantanee di ripristino (PR 44: SNAPSHOT_EXCLUDED), mai nelle tabelle sincronizzate (SYNC_TABLES/ENCRYPTED_TABLES vanno verificati: aggiungere le nuove tabelle come cifrate ma escluse da sync/backup/snapshot con test espliciti). Il ripristino da backup deve rifiutare o ignorare `chairSessions`/`chairDrafts` se presenti nel file.
3. **DexieChairRepository** implementa `ChairRepository` della Fase 1; il `ChairSessionManager` salva a ogni comando (autosalvataggio), in fila per seduta, con lettura attraverso `normalizeSession`.
4. **Spazio insufficiente**: QuotaExceededError (e errori di transazione equivalenti) → il comando restituisce/solleva `ChairError('spazio-insufficiente')` (aggiungere il codice), lo stato in memoria resta quello nuovo e viene ritentato al comando successivo o con `manager.retryPending()`; nessun testo perso; stato `salvataggioInSospeso` leggibile dalla UI.
5. **Recupero**: `manager.unfinished()` elenca le sedute `attiva`/`in-pausa` dell'owner corrente con paziente, data, numero appunti, età; `resume(visitId)`; `discard(ref)` esplicito (sposta tutto nel cestino e chiude); mai cancellazione o approvazione automatica. Dopo chiusura accidentale (ricarica) lo stato torna identico (incluse pile annulla/ripristina e pausa). Promemoria età: 7 giorni (avviso), 30 giorni (proposta di eliminazione), solo come dati per la UI.
6. **Cancellazione coerente**: `patients.remove` (incluso il percorso della PR 42 con lapide) cancella sedute e bozze del paziente; cancellazione di una visita → cancella seduta e bozze di quella visita; "Cancella tutto"/wipe → cancellate; wipe automatico con istantanea (ripristino, scollega) → definire e testare (le bozze locali NON entrano nell'istantanea: documentare che un "annulla ripristino" non le riporta). Dopo un ripristino da backup: sedute orfane (paziente non più presente) eliminate.
7. **Cambi di account / logout / blocco**: con vault bloccato le tabelle non si leggono (cifrate); su scollegamento cloud o accesso con un altro account (verificare i flussi esistenti in src/sync e src/data) le sedute dell'owner precedente non sono visibili e vengono cancellate quando i dati locali vengono sostituiti; definire e testare ogni caso.
8. **Offline**: tutto locale, nessuna rete.
9. **Sincronizzazione**: nessuna; test che il motore di sync non tocca mai queste tabelle anche con conflitti, ripristini, risurrezioni (PR 41–44).
10. Nessun audio; nessun dato di sedute nei log/console.

## Fase 3 — motore di riorganizzazione L1 v2 (branch claude/in-poltrona-fase3, dipende da fase2)

Moduli puri in `src/domain/chair/organize/` (niente DOM), riusando le regole sicure della Fase 0 (`spokenPunctuation`, regole di negazione/numeri/denti di `tidyNotes.ts`, estraendole in helper condivisi senza cambiare il comportamento di `tidyNotes`: i 216 casi devono restare verdi).

1. **Sezioni** (`Section`): `prestazioni` (Prestazioni effettuate), `osservazioni` (Osservazioni cliniche), `riferito` (Informazioni riferite dal paziente), `indici` (Indici e misurazioni), `domiciliari` (Indicazioni domiciliari), `monitorare` (Elementi da monitorare), `richiamo` (Richiamo), `da_classificare` (Informazioni da classificare), `personali` (Promemoria personali — SOLO da appunti `personale`, e gli appunti `personale` vanno SOLO qui).
2. **Classifica, non riscrive** (architettura §5.4): voci = span originali degli appunti con `sources: {segmentId, segmentVersion, span}[]` obbligatorie; flag `negazione | incertezza | correzione | numero (original/normalized/unit/sospetto) | dente (FDI, proposto) | contraddizione | non_eseguito | ambiguo | non_classificato`; normalizzazioni sicure sempre con originale; correzioni mai applicate da sole; duplicati solo identici; contraddizioni segnalate su entrambe le voci; "da_classificare" quando incerto.
3. **Validatore obbligatorio** (`validateDraft`): copertura totale (ogni carattere significativo di ogni appunto attivo in almeno una voce), ogni numero/dente in uscita presente in ingresso con stesso valore e unità, negazioni/incertezze conservate nella voce che copre lo span, nessun termine diagnostico assente dall'ingresso, appunti personali solo in `personali` e mai altrove. Se fallisce: bozza rifiutata, errore chiaro (mai bozza parziale silenziosa).
4. **Campi strutturati proposti**: `plaqueIndex`, `bleedingIndex`, `nextRecall`, `nextTime` (e numerazione dentale/sondaggi solo come testo con flag, niente scrittura nella cartella parodontale); applicati solo con conferma esplicita per ciascuno.
5. **Bozza versionata** (`ChairDraft`, salvata via Fase 2): ogni composizione o modifica = nuova versione con `parentId`; annulla/ripristina = navigazione tra versioni. **Modifiche manuali preservate**: voci modificate/spostate/aggiunte dall'utente (`origin: 'utente'`) restano tali a una ricomposizione; la ricomposizione rigenera solo le voci che dipendono da appunti cambiati o nuovi, e se un appunto alla base di una voce manuale cambia, la voce resta ma prende il flag `fonte-cambiata`.
6. **Approvazione esplicita** → `ApprovedNote` (architettura §5.3) salvata nel payload cifrato della Visit (campo nuovo, sincronizzato come la visita; nessun SQL, nessuna nuova versione per questo): `version`, `sections` (solo cliniche), `approvedAt`, `fromDraftId/version`, `sourceFingerprint` (hash degli appunti/versioni usati), `appliedFields`, `amends`, `hash`. `Visit.notes` = testo approvato (formato markdown minimo compatibile con parseNotes/notesAsText/plainNotes, così PDF/giornale/AI/MCP funzionano senza modifiche) — SOLO sezioni cliniche, MAI `personali`. Le note già esistenti non vengono toccate retroattivamente; prima della sovrascrittura di `Visit.notes` il testo precedente entra in `notesHistory` (Fase 0).
7. **Invalidazione**: se dopo l'approvazione cambia un appunto/una visibilità/l'ordine da cui dipende la nota, l'approvazione diventa `da-riapprovare` (stato calcolato da `sourceFingerprint`, voce per voce dove possibile: le sezioni interessate sono indicate); `Visit.notes` resta l'ultima approvata finché non si riapprova (mai aggiornamento silenzioso). Rettifica dopo approvazione = nuova `ApprovedNote` con `amends`.
8. **Output separati per Nordic Clinical** da un'`ApprovedNote` (funzioni pure): `notaStudio` (testo clinico per la cartella dello studio, sezioni in ordine), `riepilogoPaziente` (solo `domiciliari` + `richiamo` + promemoria clinici utili al paziente, testo originale, nessuna parola inventata), `promemoriaPersonali` (solo personali, solo per l'igienista, mai esportati), `campiStrutturati` (proposte confermate), `daMonitorare` (per la prossima seduta). Tutti tranne `promemoriaPersonali` passano dal filtro clinico.
9. **API per Codex**: `store.chair.compose/draft.moveItem/editItem/addItem/removeItem/undo/redo/approve/amend/applyField/outputs/approvalStatus` (allineare a §9.1 dell'architettura e documentare le differenze).

## QA (agente 3)
Scenari reali complessi e condizioni di errore: chiusura a metà salvataggio, quota piena, vault bloccato, cambio account, ripristino backup durante seduta aperta, cancellazione paziente durante seduta, due schede aperte sulla stessa seduta (BroadcastChannel/conflitto di scrittura: definire), sincronizzazione attiva, omonimi, 50 appunti × 20 sedute persistite, invalidazione dopo modifica, personali mai in output a terzi (test randomizzati), nessun cambiamento ai 216 casi della Fase 0, regressioni PR 40–46.

## Fase 2 — come è stata implementata

Branch `claude/in-poltrona-fase2`. File: `src/data/chairLocal.ts` (archivio Dexie, contenuto opaco),
`src/data/dexieStore.ts` (v8, cascate, backup/ripristino/wipe), `src/domain/chair/drafts.ts` (interfaccia delle
bozze + versione in memoria), `src/domain/chair/persistence.ts` (repository persistenti e punto d'ingresso),
`src/domain/chair/manager.ts` (autosalvataggio, salvataggio in sospeso, recupero). Test:
`src/domain/chair/persistence.test.ts`, `src/domain/chair/drafts.test.ts` (+ `testing/draftContract.ts`, eseguito
anche sull'implementazione Dexie), `src/sync/chair-local.test.ts`, `src/data/migration.test.ts` (v7 → v8).

### Schema e cifratura
- **Dexie v8** (`CHAIR_STORES`): `chairSessions: 'id, patientId, status, updatedAt, owner'` (id = visitId) e
  `chairDrafts: 'id, visitId, patientId, [visitId+version], status, owner'` (+ colonna `head` 0/1, testa della visita).
  In chiaro solo queste colonne e le date (numeri); tutto il resto nel `payload` AES-256-GCM con AAD
  `chairSessions:<id>:v1` / `chairDrafts:<id>:v1` e la DEK della cassaforte. Il payload contiene anche l'`owner`:
  una riga copiata o con l'owner in chiaro falsificato è illeggibile (mai mostrata, mai cancellata da sola).
- **owner** = `vault:<createdAt del record della cassaforte>`: stesso valore per la stessa agenda (anche dopo
  il ripristino del suo backup o sull'altro telefono collegato), diverso per un'altra agenda. Il collegamento al
  cloud NON cambia l'owner (scollegare non nasconde le sedute).
- `LOCAL_ONLY_TABLES = ['chairSessions', 'chairDrafts']`: non sono in `ENCRYPTED_TABLES`/`SYNC_TABLES` (quindi né
  in coda, né in `enqueueAll`, né in `exportAll`) e sono in `SNAPSHOT_EXCLUDED`.

### Comportamento definito (e provato)
| Evento | Sedute e bozze |
|---|---|
| Ogni comando del manager | salvate subito (autosalvataggio, una coda per seduta); lettura sempre da `normalizeSession` |
| Spazio pieno (`QuotaExceededError`, anche dentro una transazione abortita) | il comando rifiuta con `ChairError('spazio-insufficiente')`; lo stato NUOVO resta in memoria (`hasPendingSave`, `pendingSaves`, `onSaveState`), gli ascoltatori lo ricevono, ritentato al comando successivo sulla seduta (anche senza effetto) o con `retryPending()`. Altri errori di scrittura (cassaforte bloccata, IndexedDB chiuso): stesso trattamento con `errore-salvataggio`. **Dettatura**: `deliverDictation` invece NON tiene il risultato in memoria e restituisce `ok:false` con `text` e `visibility` (riproporlo non crea doppioni) |
| Bozza con spazio pieno | `spazio-insufficiente`, niente scritto |
| Ricarica / chiusura accidentale | stato identico: appunti, cestino, cronologia, pile annulla/ripristina, pausa, visibilità |
| Cassaforte bloccata | nessuna lettura né scrittura (`LockedError`); `openChairPersistence` lancia `LockedError`. Uno stato già in sospeso resta solo in memoria finché non si sblocca e si chiama `retryPending()` |
| Paziente cancellato qui (`patients.remove`, anche col percorso PR 42 e le istantanee PR 44) | sedute e bozze del paziente cancellate nella stessa transazione; gli stati in sospeso scartati; una scrittura tardiva è rifiutata (`seduta-inesistente`) |
| Paziente cancellato su un altro telefono (lapide della sync) | la seduta diventa subito invisibile (paziente assente) e viene cancellata dalla pulizia (`purge`, all'apertura e a ogni elenco) grazie alla lapide locale (`graves`). Se il paziente risorge (P2) la seduta resta |
| Visita cancellata qui (`visits.remove`) | seduta e bozze della visita cancellate nella stessa transazione; ricrearla in questa scheda è rifiutato |
| Visita cancellata su un altro telefono (lapide della sync) | a fine giro di sincronizzazione (`purgeChairOfDeletedVisits`, unica scrittura della sync sulle tabelle locali: solo cancellazione) seduta e bozze di quella visita vengono cancellate se la visita non è tornata, TRANNE se la cancellazione del suo paziente è contestata (conflitto aperto sul paziente, risurrezione P2: la seduta è un dato nuovo che chi ha cancellato non conosceva; resta finché l'utente conferma con `conflicts.resolve(…, 'apply-lost')`, che la cancella col paziente). Uno stato tardivo non la ricrea |
| "Cancella tutto" (`wipe()`) | cancellate (con le istantanee) |
| Wipe automatico (`wipe({ snapshot: 'adopt', keepSnapshots })`: collegare un'altra agenda) | cancellate; NON entrano nell'istantanea: "annulla" non le riporta |
| Backup (`exportAll`) | mai incluse |
| Ripristino (`importAll`) | un file che contiene `chairSessions`/`chairDrafts` le ignora (niente scritto, nessun errore). Dopo il ripristino restano solo le sedute dell'owner della cassaforte ripristinata il cui paziente esiste; le altre (altra agenda, pazienti non presenti nel backup) cancellate |
| Annulla ripristino (`undoRestore`) | le sedute non sono nell'istantanea e restano come sono, tranne quelle di un altro owner o di pazienti che non esistono più (cancellate). Una seduta cancellata dal ripristino NON torna |
| Sync: `link`, `sync`, conflitti, `resolveRestore('backup'|'cloud')`, record `chairSessions` scritto nel cloud da altri | mai inviate, mai ricevute, mai toccate. Con "riscarica dal cloud" le sedute restano e tornano visibili quando i pazienti tornano |
| Scollega (`unlink`) / logout del cloud | nessun effetto (stessa cassaforte, dati locali invariati) |
| Accesso con un altro account → `adoptRemoteVault` | cancellate (dati locali sostituiti); `isCurrent()` diventa false |
| Offline | tutto locale: nessuna chiamata di rete (provato con `fetch` che fallisce) |
| Log | nessun testo delle sedute in console (provato anche con errori); nessun audio |

**Due schede sulla stessa seduta (correzione QA D1):** "accettato = salvato" vale anche con più schede.
- Ogni riga di `chairSessions` ha una revisione in chiaro `rev` (non indicizzata: nessuna nuova versione Dexie).
  `putSession(rec, owner, expectRev)` la controlla DENTRO la transazione: `null` = la riga non deve esistere,
  numero = revisione letta; riga cambiata → `ChairConflictError`, riga sparita → `ChairRecordGoneError`.
- `LocalChairRepository.put(session, base)` ricorda la revisione di ogni seduta letta (per oggetto) e la passa.
- Il manager, su `conflitto-scheda`, rilegge la seduta dal disco e **riapplica il comando** (rebase): aggiunte,
  modifiche, ridettature, cestino/ripristino, riclassificazioni, pausa/ripresa/chiusura, dettatura, creazione della
  seduta (due `start` contemporanei → una sola seduta). Se il comando non vale più sullo stato nuovo (es. seduta
  chiusa dall'altra scheda) rifiuta con il suo errore (`seduta-chiusa`…); annulla/ripristina, riordino e `discard`
  non si riapplicano da soli: rifiutano con il nuovo codice **`ChairError('conflitto-scheda')`**. In entrambi i casi
  gli ascoltatori ricevono prima lo stato del disco; niente di ciò che l'altra scheda ha salvato viene sovrascritto.
- Gli stati in sospeso (spazio pieno) conservano la base e i comandi: al nuovo tentativo vengono riapplicati sullo
  stato del disco; seduta cancellata altrove → scartati (`seduta-inesistente`).
- **BroadcastChannel** `<dbName>-chair` (dove esiste): dopo ogni scrittura o cancellazione si invia SOLO l'id della
  visita; `openChairPersistence` collega il messaggio a `manager.refresh(visitId)`, che rilegge e notifica.
- Prove: `persistence.test.ts` "due schede" (10 + 10 aggiunte contemporanee tutte sul disco — falliva prima della
  correzione —, dettatura + modifica, annulla in conflitto, chiusura dall'altra scheda, notifica, stato in sospeso
  con riapplicazione, seduta cancellata altrove); anche `__qa23__/p2-faults.test.ts` della QA passa (13/13).

### API (per Codex)
```ts
import { store } from '../data'                     // da src/pages/
import { openChairPersistence } from '../domain/chair/persistence'  // file autorizzato (vedi sotto)
import { ChairError } from '../domain/chair/types'

let cp = await openChairPersistence(store)        // app sbloccata; LockedError altrimenti
const m = cp.manager                              // ChairSessionManager della Fase 1, ora persistente
// Schermata di recupero (all'avvio di "In poltrona" o in Oggi):
const list = await m.unfinished()                 // UnfinishedSession[]: visitId, patientId, status, createdAt,
                                                  // updatedAt, segmentCount, clinicalCount, personalCount, ageDays,
                                                  // reminder 'nessuno'|'avviso'(7 g)|'proposta-eliminazione'(30 g), pendingSave
const s = await m.recover({ visitId, patientId }) // riapre com'era (pausa inclusa); se in pausa: m.resume(ref)
await m.discard(ref)                              // scarta: tutto nel cestino + chiusa (esplicito)
await m.deleteSession(ref)                        // definitiva, con le bozze (dopo conferma, es. proposta 30 g)
// Nuova seduta: invariato
await m.start(visitId, patientId)
// Salvataggio:
try { await m.segments.add(ref, input) } catch (e) {
  if (e instanceof ChairError && (e.code === 'spazio-insufficiente' || e.code === 'errore-salvataggio')) {
    // lo stato nuovo è già visibile (subscribe): mostrare "Non salvato: libera spazio" + pulsante Riprova
  }
}
m.onSaveState((visitId, pending) => …)            // indicatore "non salvato"
await m.retryPending()                            // pulsante Riprova / dopo lo sblocco → { saved, failed }
// Bozze (Fase 3 ne definisce il contenuto):
cp.drafts.save(ref, { status, payload }) / list / latest / head / setHead / previous / next / setStatus / deleteAll
// Cambio di cassaforte (Cancella tutto, ripristino di un'altra agenda, altro account):
if (!(await cp.isCurrent())) { cp.dispose(); /* chiudere la seduta aperta, poi */ cp = await openChairPersistence(store) }
```
- Aprire `openChairPersistence` una volta per sblocco (es. in un contesto React) e chiamare `cp.dispose()` al
  blocco. Dopo lo sblocco chiamare `m.retryPending()` se `m.pendingSaves().length`.
- La UI ascolta `store.subscribe` come oggi: dopo una cancellazione (paziente/visita) `m.get(visitId)` restituisce
  `undefined` → chiudere la schermata. `m.forget()` è chiamato da `openChairPersistence`, non dalla UI.
- `cp.unreadable()` > 0 → sedute danneggiate: mostrarlo, mai nasconderlo; `deleteSession` le può eliminare.
- La schermata che importa `persistence`/`manager`/`session` va aggiunta in `allowed` alla chiamata di
  `checkChairIsolation` in `src/domain/chair/visibility.test.ts` (regola della Fase 1 invariata).
- Nessuna modifica a componenti, CSS o testi visibili in questa fase; `src/pages/Chair.tsx` non è ancora collegato.

### Differenze rispetto al contratto
1. Il recupero si chiama `recover(ref)` e non `resume(visitId)`: `resume(ref)` esiste già (riprende una seduta in
   pausa, Fase 1). `recover` riceve anche il paziente (isolamento).
2. Aggiunti `refresh(visitId)`, il codice `conflitto-scheda`, `ChairRepository.put(session, base?)`, `deleteSession(ref)` (cancellazione definitiva, per la proposta dei 30 giorni), `hasPendingSave`,
   `pendingSaves`, `onSaveState`, `forget`, `ChairRepository.delete?`, costanti `UNFINISHED_WARN_DAYS = 7`,
   `UNFINISHED_DELETE_PROPOSAL_DAYS = 30`. `discard` su una seduta già chiusa non fa niente (doppia pressione).
3. `errore-salvataggio` ora vale anche per i comandi (non solo per la dettatura): scrittura fallita per un motivo
   diverso dallo spazio; lo stato resta in sospeso come per `spazio-insufficiente`.
4. L'archivio delle bozze ha una **testa** persistente (`head`/`setHead`) oltre a `previous`/`next`: annulla e
   ripristina tra versioni non creano versioni. `version` cresce sempre (un ramo dopo annulla prende il numero
   successivo, `parentId` = la testa).
5. La DataStore espone `store.chairLocal` (archivio a contenuto opaco, senza tipi della seduta): la UI usa
   `openChairPersistence(store)`.

### Limiti noti
- Lapidi di pazienti senza versione (app vecchie): la seduta diventa invisibile ma la riga resta finché non arriva
  un ripristino o la cancellazione del paziente su questo telefono.
- Con lo stato in sospeso la seduta è in memoria in chiaro anche mentre l'app è bloccata (scelta: nessun testo
  perso). Chiudere l'app in quel momento perde l'ultima modifica non salvata (la UI deve mostrarlo).
- Verificato in simulazione (fake-indexeddb, Node); quota e blocco simulati. Da provare su dispositivi fisici:
  quota reale di Safari/iOS, eviction dello storage, chiusura dell'app durante la scrittura.

## Fase 3 — come è stata implementata

Branch `claude/in-poltrona-fase3` (dipende da `claude/in-poltrona-fase2`, unito). Moduli puri in
`src/domain/chair/organize/` (niente DOM, compilano con tsconfig.sw), tutti censiti in `KNOWN_CHAIR_FILES`:

| File | Contenuto |
|---|---|
| `types.ts` | `Section` (8 cliniche + `personali`), `SECTION_ORDER`, `SECTION_TITLES`, `Flag`, `SourceRef`, `DraftItem`, `ChairDraft`, `ApprovalStatus`, `FieldProposal`, `NordicOutputs`, `DraftError` + `DraftErrorCode` |
| `text.ts` | lettura del testo ORIGINALE con posizioni: frasi forti, separatori detti, negazioni/incertezze/correzioni, numeri (unità, decimali detti, "e mezzo", sospetti), denti FDI, termini diagnostici |
| `classify.ts` | classificazione a punteggio (pari merito o punteggio basso → `da_classificare`) |
| `engine.ts` | motore L1 v2 (`organizeItems`, `markRelations`, `safeDisplay`, `ENGINE`) |
| `validate.ts` | `validateDraft` obbligatorio |
| `fields.ts` | proposte `plaqueIndex`/`bleedingIndex`/`nextRecall`/`nextTime`, `recallMonth`, `itemLine` |
| `draft.ts` | bozza versionata pura: `composeDraft` (ricomposizione con modifiche manuali preservate), comandi sulle voci, `undoDraft`/`redoDraft`, `pendingReview`, impronte |
| `approve.ts` | `ApprovedNote`, `Visit.notes` (markdown), `notesHistory`, `computeApprovalStatus` (invalidazione) |
| `outputs.ts` | output per Nordic Clinical |
| `composer.ts` | **`ChairComposer`** (facciata asincrona per la UI) e `openChairComposer` |
| `sha256.ts` | SHA-256 sincrono puro (impronte e hash) |

Helper condivisi con la Fase 0: `tidyNotes.ts` e `spokenPunctuation.ts` ora **esportano** (senza cambiarle)
`splitClause`, `startsWithCorrection`, `stripFillers`, `normalizeLine`, `NOT_DONE`, `FUTURE`, `ANSWER_START`,
`ANSWER_ONLY`, `GUARD`, `PUNTO_COMMAND`, `NEW_LINE`. I 216 casi della Fase 0 restano verdi (nessuna riga di logica
cambiata). `src/data/types.ts`: `Visit.approvedNote?: ApprovedNote` (payload cifrato, si sincronizza con la visita,
nessun SQL, nessuna versione Dexie), tipi `ApprovedNote`, `ClinicalSection`, `ProposableField`, `AppliedField`;
`NotesHistoryEntry.reason` accetta anche `'prima-dell-approvazione'`.

### Come funziona il motore (classificare, non riscrivere)
1. **Frasi**: si divide ogni appunto solo su a capo, `. `, `; `, `? `/`! ` (il segno resta) e sulla punteggiatura
   detta ("punto", "punto e virgola", "a capo": restano fuori dalle voci, il validatore lo sa). "4.5" non si divide.
2. **Unioni**: un numero d'elenco ("1.") va con la frase dopo; una frase che comincia con una correzione ("Anzi 4",
   "No aspetta, il 46") o che è solo una risposta ("No.", "Dolore? No") si unisce alla precedente con la STESSA
   visibilità, anche se è nell'appunto successivo (la voce ha allora due fonti, testo unito da uno spazio).
3. **Divisione morbida** con `splitClause` della Fase 0; i connettori ("e poi") restano all'inizio del pezzo dopo
   (copertura totale). Se una divisione separa una negazione/incertezza/correzione da ciò che segue (o una negazione
   postfissa come "assente" dalla parola prima) la frase resta intera.
4. **Voce** = span originali (`text`), `sources` per span con `segmentVersion`; `display` = forma sicura
   (punteggiatura detta, numeri in cifre, unità, riempitivi iniziali tolti, maiuscola) solo se i numeri coincidono e
   nessun numero è sospetto. Flag: `negazione`, `incertezza` (anche "?"), `correzione` (mai applicata), `numero`
   (`original`, `normalized`, `value`, `unit`, `sospetto`), `dente` (FDI, `proposto` se detto a parole o cifra per
   cifra, `valido` permanenti 11–48 / decidui 51–85, `dentizione`), `non_eseguito`, `ambiguo` (pari merito, dente
   proposto o non valido, numero sospetto, "36, 5 mm"), `non_classificato`, `duplicato` (solo identici),
   `contraddizione` (su entrambe: stesso termine con polarità opposta e denti compatibili, indici con valori
   diversi, richiami con durate diverse), `fonte-cambiata`.
5. **Sezioni** a punteggio; un trattamento negato/rimandato/rifiutato non è mai `prestazioni` (rimandato →
   `monitorare`, rifiutato dal paziente → `riferito`); titolo dettato ("Prestazioni: …") ha la precedenza. Gli
   appunti personali vanno SOLO in `personali` e mai insieme ai clinici.
6. Nessun modello generativo, nessuna rete, nessuna parola o diagnosi aggiunta.

### Validatore (`validateDraft(segments, items)`)
Fonti attive con la stessa versione e span nei limiti; voci del motore: testo = span uniti; copertura di ogni
lettera/cifra di ogni appunto attivo (anche dalle voci escluse a mano); ogni flag numero/dente = numero/dente
dell'ingresso con lo stesso valore e unità, nessun numero senza flag; `display` senza numeri persi o inventati;
negazioni/incertezze/correzioni segnalate e nella voce che copre la frase fino alla fine; nessun termine
diagnostico (`DIAGNOSIS_TERMS`) assente dalle fonti; appunti personali solo in `personali` (anche per le voci
manuali con fonte cambiata), appunti clinici mai nei personali per le voci del motore. Fallisce → `DraftError
('validazione-bozza-fallita', …, details = errori)`, niente salvato.

### Bozza, versioni, modifiche manuali
- Ogni composizione/comando = nuova versione nell'archivio della Fase 2 (`ChairDraftRepository`, payload
  `ChairDraft`, stato = `status`). Annulla/ripristina = **nuove versioni** che riportano il contenuto precedente/
  successivo (`parentId`/`redoId` nel contenuto): la cronologia non si accorcia mai e la testa della Fase 2 è
  sempre l'ultima versione (`setHead` non è usato dal composer).
- Voci `origin: 'utente'` (spostate, modificate, aggiunte, escluse) restano a ogni ricomposizione; il motore
  non rigenera voci sugli stessi span. Se l'appunto alla base cambia (testo, versione, visibilità, cestino) la voce
  resta con `fonte-cambiata` e va ricontrollata; se l'appunto diventa personale, la voce passa in `personali`.
  Le revisioni già fatte sulle voci del motore invariate restano.
- Una voce non passa mai tra `personali` e sezioni cliniche (`voce-personale`): si riclassifica l'appunto (Fase 1).
- Prima dell'approvazione vanno confermate/modificate/spostate le voci con contraddizione, correzione, dubbio,
  `da_classificare` o fonte cambiata (`revisione-incompleta`, `details` = id).

### Approvazione, invalidazione, rettifica
- `approve` scrive con `store.visits.save`: `approvedNote` (solo cliniche: `version`, `text`, `sections`,
  `approvedAt`, `fromDraftId/Version`, `sourceFingerprint` SHA-256 dei soli appunti clinici attivi con versione e
  testo, `sources` per sezione, `segmentOrder`, `appliedFields`, `amends`, `amendReason`, `engine`, `hash` =
  SHA-256 di text+sections), `notes` = testo approvato, campi confermati. Il testo precedente di `notes` va in
  `notesHistory` (`prima-dell-approvazione`, max 10). Le note esistenti non vengono toccate finché non si approva.
- `Visit.notes` è markdown minimo `**Titolo**` / `- voce`: `parseNotes`, `notesAsText`, `plainNotes` (PDF, giornale,
  esportazione AI, MCP) funzionano senza modifiche; MAI `personali`.
- `approvalStatus` è calcolato: `da-riapprovare` con `sections` interessate e `reasons` (`appunto-modificato`,
  `appunto-nuovo`, `appunto-rimosso`, `visibilita`, `ordine`) quando cambia un appunto clinico, una visibilità o
  l'ordine. Un appunto personale nuovo o modificato NON invalida la nota clinica. `Visit.notes` non cambia da sola.
- Nuova approvazione quando ce n'è già una = nuova `ApprovedNote` con `amends` (motivo predefinito "Nuova
  approvazione dopo modifiche"); `amend(ref, draftId, reason)` = rettifica con motivo obbligatorio. Doppia
  pressione su "Approva" senza cambiamenti → la stessa nota, niente scritto.
- Errore nel salvataggio della visita → nessuna nota, la versione 'approvata' della bozza diventa 'scartata', si
  può riprovare. `spazio-insufficiente` dell'archivio bozze passa invariato (niente scritto).

### Testo di riferimento e modifiche fuori da In poltrona (revisione trasversale)
- **Riferimento per In poltrona = `Visit.approvedNote`** (immutabile, con hash). `Visit.notes` è la sua copia per
  PDF/giornale/AI/MCP. Se `Visit.notes` viene cambiato fuori (VisitForm, "Sistema le note", client vecchio, conflitto
  vinto) `approvalStatus` diventa `da-riapprovare` con motivo `note-modificate` e `notesDivergent: true`; gli output
  restano quelli della nota approvata ma portano `notesDivergent: true` e `visitNotes` (il testo attuale): mai una
  divergenza silenziosa. La UI DEVE mostrare l'avviso e proporre "Riapprova" (riscrive `Visit.notes`, il testo
  modificato va in `notesHistory`) oppure "Importa le modifiche" (la UI aggiunge il testo come appunto clinico con
  `cp.manager.segments.add`, poi `compose` e approva). Confronto a meno degli spazi in coda.
- **Rete di sicurezza in `store.visits.save`** (`src/domain/approvedNoteMerge.ts`, `mergeVisitAfterChair`): un salvataggio
  senza `approvedNote`, con una versione più bassa o con lo stesso numero e hash diverso NON cancella né fa tornare
  indietro la nota salvata; se `notes` è un testo vecchio (quello della nota che il modulo aveva o quello di prima
  dell'approvazione) resta il testo approvato; un testo nuovo scritto a mano resta (→ `note-modificate`); i campi
  applicati dalla nota salvata e ignoti al modulo restano. "Applica versione persa" dei conflitti non passa di qui
  (scelta esplicita).
- **Regola obbligatoria per Codex**: dopo `approve`, `amend` e `applyField` ricaricare la visita
  (`store.visits.get(visitId)`) nel modulo aperto (Chair.tsx/VisitForm autosalvano `{...form}`): la rete di
  sicurezza evita la perdita, ma un modulo non ricaricato mostra dati vecchi e una sua modifica a `notes` crea una
  divergenza.
- **Numeri di versione**: una nuova approvazione prende `max(versione salvata, versioni delle note nelle copie dei
  conflitti della visita) + 1` (`openChairComposer(cp, store)` passa `store.conflicts`); `amendsHash` = hash della
  nota rettificata, così la catena resta univoca anche dopo un conflitto tra dispositivi.

### Output per Nordic Clinical (`outputs(ref)` / `nordicOutputs(note, approvedDraft?)`)
`notaStudio` (tutte le sezioni cliniche approvate in ordine), `riepilogoPaziente` (solo `domiciliari` + `richiamo`,
testo approvato), `daMonitorare`, `campiStrutturati` (applicati), `promemoriaPersonali` (dalla bozza APPROVATA
locale, SOLO per l'igienista: mai export, PDF, AI, MCP, PC, link). Ognuno ha `sections` + `text`.

### Collegamento per Codex (esatto)
```ts
import { store } from '../data'                                         // da src/pages/
import { openChairPersistence } from '../domain/chair/persistence'      // Fase 2
import { openChairComposer } from '../domain/chair/organize/composer'   // Fase 3
import { DraftError, SECTION_TITLES, SECTION_ORDER } from '../domain/chair/organize/types'

const cp = await openChairPersistence(store)          // una volta per sblocco (vedi Fase 2)
const chair = openChairComposer(cp, store)            // = new ChairComposer({ sessions: cp.manager, drafts: cp.drafts, visits: store.visits })
const ref = { visitId, patientId }

let d = await chair.compose(ref)                      // "Riordina": ChairDraft (nuova versione solo se gli appunti sono cambiati)
// d.items: { id, section, text, display?, sources[{segmentId, segmentVersion, span}], flags, origin, visibility,
//            reviewed?, excluded?, proposedField? } — mostrare display ?? text e, al tocco, lo span originale
//            (cp.manager.get(visitId) → appunto, testo .slice(span)); d.warnings in testa.
d = await chair.draft.moveItem(ref, d.id, itemId, 'osservazioni')
d = await chair.draft.editItem(ref, d.id, itemId, 'testo')
d = await chair.draft.addItem(ref, d.id, { section: 'domiciliari', text: '…' })
d = await chair.draft.removeItem(ref, d.id, itemId)   // esclude (restoreItem per rimettere)
d = await chair.draft.confirmItem(ref, d.id, itemId)  // "va bene così" su contraddizione/correzione/dubbio/da classificare
d = await chair.draft.undo(ref) / await chair.draft.redo(ref)
const pending = await chair.pendingReview(ref)        // id da risolvere prima di "Approva"
const props = await chair.fieldProposals(ref)         // [{ field, value, original, itemIds, confirmed }]
d = await chair.draft.confirmField(ref, d.id, 'plaqueIndex')   // conferma esplicita per ciascun campo
if (await chair.isStale(ref)) d = await chair.compose(ref)    // appunti cambiati dopo la composizione
const note = await chair.approve(ref, d.id, { applyFields: ['nextRecall'] })   // azione esplicita e separata
const st = await chair.approvalStatus(ref)            // { state, sections, reasons, version, sessionAvailable, draftChanged, notesDivergent }
form = await store.visits.get(visitId)               // OBBLIGATORIO dopo approve/amend/applyField (modulo aperto)
const n2 = await chair.amend(ref, d.id, 'motivo')     // rettifica dopo modifiche alla bozza
await chair.applyField(ref, 'nextTime')               // dopo l'approvazione, uno per volta
const out = await chair.outputs(ref)                  // NordicOutputs | undefined
await chair.discard(ref)                              // cancella le versioni di bozza (la nota approvata resta)
// errori: e instanceof DraftError → e.code (types.ts DraftErrorCode), e.details; ChairError('spazio-insufficiente') dall'archivio
```
- Ogni comando sulla bozza riceve `d.id` della versione mostrata: se è cambiata (altra scheda, doppio tocco) →
  `bozza-non-corrente` (ricaricare con `chair.current(ref)`).
- La schermata che importa `organize/*` (come `persistence`/`manager`) va aggiunta in `allowed` di
  `checkChairIsolation` in `src/domain/chair/visibility.test.ts`. I moduli di esportazione (AI, PDF, giornale,
  link, MCP) continuano a leggere SOLO `Visit.notes`: nessuna modifica necessaria.
- Invarianti §9.2: negazione evidenziata con il reperto (flag `negazione` + span), voce → appunto originale
  (`sources`), "da classificare"/contraddizioni/correzioni sempre visibili e da risolvere (`pendingReview`), forme
  normalizzate con l'originale (`display` + `text`, flag `numero.original`), campi con conferma esplicita,
  "Approva" separato. Nessun componente, CSS o testo visibile modificato in questa fase.

### Differenze rispetto al §9.1 dell'architettura
1. I comandi ricevono `ref = { visitId, patientId }` (isolamento) e i comandi sulla bozza anche `draftId`;
   `draft.undo/redo(ref)` invece di `(visitId)`.
2. `amend(ref, draftId, reason)` rettifica tramite la bozza (modificata con i comandi), non con testo libero.
3. `approve(ref, draftId, { applyFields, reason })`; in più `applyField`, `confirmField`, `confirmItem`,
   `restoreItem`, `pendingReview`, `fieldProposals`, `isStale`, `versions`, `current`, `outputs`, `approvalStatus`.
4. Sezione `promemoria` dell'architettura = `monitorare`; aggiunte `personali` (Fase 1) — come nel contratto.
5. Errori del motore: `DraftError` con codici propri (`validazione-bozza-fallita` come nel §9.1), separati da
   `ChairErrorCode` per non toccare l'unione della Fase 1/2.
6. Annulla/ripristina creano versioni (cronologia completa) invece di spostare la testa (`setHead` resta
   disponibile nella Fase 2 ma non è usato).

### Test
`organize/engine.test.ts` (esempi di Mario come uno o cinque appunti, casi difficili dell'architettura, FDI con
decidui, numeri, 216 casi della Fase 0 come appunti con invarianti di copertura/numeri/negazioni, gli stessi spezzati
a caso in più appunti con visibilità casuale ×3 con seme fisso, il validatore che rifiuta 10 manomissioni, SHA-256,
50 appunti lunghi), `organize/composer.test.ts` (percorso completo, modifiche manuali, annulla/ripristina,
ricomposizione con `fonte-cambiata`, approvazione con revisione, bozza obsoleta, errori di salvataggio, quota,
invalidazione per modifica/nuovo/visibilità/cestino/ordine, riapprovazione e rettifica, nota di un altro dispositivo,
40 sedute casuali con riclassificazioni senza alcun personale negli output per terzi), `organize/integration.test.ts`
(Dexie cifrato della Fase 2: bozza cifrata e mai in coda/backup, visita in coda, ricarica, invalidazione,
cancellazione della visita).

### Limiti noti
- Copertura delle regole: frasi rare finiscono in `da_classificare` (comportamento voluto); la dettatura lunga senza
  punteggiatura con una negazione a metà resta una voce sola dopo la negazione (prudenza).
- Il punteggio delle sezioni è euristico e tarato su casi sintetici; nessun dato reale.
- `nextTime` propone gli elementi da monitorare uniti da "; "; `nextRecall` richiede una sola durata senza dubbi.
- Contraddizioni solo per termini noti (sanguinamento, placca, tartaro, carie, dolore, tasca, mobilità,
  suppurazione, sensibilità, recessione), indici e richiami.
- `approvalStatus` su un altro dispositivo (seduta assente) = `approvata` con `sessionAvailable: false`.
- Due schede sulla stessa bozza: `bozza-non-corrente` protegge i comandi della stessa istanza; tra istanze diverse
  vale l'ultima scrittura dell'archivio (come per le sedute, Fase 2).
- Verificato solo in simulazione (Node, jsdom, fake-indexeddb): nessuna prova su dispositivi fisici.

## Normalizzazione dei numeri (decisione di Mario, 2026-12-22)

Mario ha approvato la normalizzazione delle sole espressioni numeriche inequivocabili ("diciotto per cento" → "18%",
"quattro mesi" → "4 mesi", "cinque millimetri" → "5 mm"), a tre condizioni: l'originale si conserva sempre, le
ambiguità si segnalano, i valori incerti non si interpretano mai in automatico.

- `ApprovedNote.originals?: { section, line, original }[]`: per ogni riga approvata scritta in forma normalizzata,
  il testo dettato da cui viene. Fa parte dell'impronta (`hash`) quando presente. Mai righe personali.
- Valori incerti (cifre staccate "1 8", numeri fuori scala, denti non validi): `flags` `numero.sospetto` e `ambiguo`,
  nessuna forma normalizzata, nessun campo strutturato proposto.
- Codex: accanto a una riga presente in `originals` mostrare anche l'originale (invariante 9.2.5).
