# In poltrona v2 — Fasi 2 e 3: contratto tecnico

Approvate da Mario il 22/12/2026 (missione "completamento del motore In poltrona"). Riferimenti: docs/IN-POLTRONA-ARCHITETTURA.md (§5, §6, §8, §9), docs/in-poltrona/FASE1-CONTRATTO.md (incl. "Visibilità"), docs/in-poltrona/FASE1-QA.md, docs/AFFIDABILITA-DATI.md, docs/CONSOLIDAMENTO-DATI.md, docs/CONFLITTI-CLINICI.md.

Vincoli: nessuna modifica diretta a Supabase, nessun servizio a pagamento, nessun modello generativo o API esterna, nessun dato sanitario reale, nessuna modifica a min_protocol, LEGACY_BLOB_WRITE attivo, niente trasferimento QR, nessuna modifica di design oltre allo stretto necessario (Codex sta implementando Nordic Clinical), nessun audio salvato. Logica dietro interfacce TypeScript documentate e stabili.

Decisione di Mario: gli appunti "Solo personale" sono SEMPRE esclusi da tutto ciò che va allo studio o al paziente (nota clinica, riepilogo paziente, PDF/stampa, esportazioni AI, MCP, trasferimento PC, link condivisi). Ogni percorso verso terzi passa da `forThirdParties` / `notesForVisit` (Fase 1) o dagli output clinici della Fase 3.

## Fase 2 — persistenza reale delle sedute (branch claude/in-poltrona-fase2)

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
