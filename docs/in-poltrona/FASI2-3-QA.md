# In poltrona v2 — Fasi 2 e 3: piano di Quality Assurance (Agente 3)

Stato: suite scritta dal contratto (`docs/in-poltrona/FASI2-3-CONTRATTO.md`) **prima** del codice delle Fasi 2 e 3,
22/12/2026, ramo `claude/in-poltrona-qa23` (base 6d8a64f). Solo dati sintetici, nessun servizio esterno.
Sarà eseguita sul codice unito in un passo successivo ("giro 2"), correggendo solo l'adattatore.

## 1. Dove sono le prove

`src/domain/chair/__qa23__/`

| File | Cosa prova | Casi |
|---|---|---|
| `adapter.ts` | **unico** punto con i nomi e le firme indovinati (assunzioni P1–P6, M1–M7 in testa al file) | — |
| `fixtures.ts` | pazienti inventati (con omonimi), generatore con seme, marcatori, i 5 esempi, guasti simulati (quota, interruzione), cattura della console | — |
| `phase0-golden.json` | impronte delle uscite di `tidyNotes`/`tidyNotesReport`/`tidyDictation`/`spokenPunctuation`/`classify` sui 216 casi della Fase 0, calcolate su 6d8a64f | — |
| `p2-schema.test.ts` | Dexie v8, migrazione v7→v8, colonne in chiaro minime, cifratura per riga (AAD), payload scambiati, owner, niente audio | 11 |
| `p2-recovery.test.ts` | autosalvataggio a ogni comando con ricarica dopo **ogni** comando, ricarica a metà comando, incompiute, pausa/ripresa dopo ricarica, promemoria 7/30 giorni, scarto esplicito, niente approvazione automatica, 50 appunti × 20 sedute, 300 appunti con pila piena | 12 |
| `p2-faults.test.ts` | quota piena (anche avvolta in AbortError Dexie), cinque comandi a quota piena, modifica/riclassifica/annulla a quota piena, quota su una seduta sola, transazione interrotta, database chiuso a metà comando, riga danneggiata, cassaforte bloccata (anche con salvataggio in sospeso), **due schede** (alternate, contemporanee, seduta chiusa dall'altra) | 13 |
| `p2-lifecycle.test.ts` | cancellazione paziente (omonimo intatto, seduta aperta, autosalvataggio in corsa, salvataggio in sospeso, lapide PR 42, cancellazione arrivata dal cloud), cancellazione visita, cancella tutto, wipe con istantanea + annulla, backup senza tabelle della seduta, backup manomesso, ripristino stessa agenda (orfane via), ripristino con seduta aperta, annulla ripristino PR 44, backup di un'altra agenda, cambio account, scollegamento, blocco/sblocco | 18 |
| `p2-sync.test.ts` | outbox/cloud/lapidi/conflitti mai con tabelle della seduta (cloud con vincolo `allowedTables`), `enqueueAll`, conflitto PR 41 con seduta aperta, sync in corsa durante 20 scritture, risurrezione PR 42, "il backup vince" PR 44 | 6 |
| `p2-offline.test.ts` | percorso completo senza rete (fetch/XHR mai chiamati); console, localStorage, sessionStorage, BroadcastChannel senza testo degli appunti anche nei percorsi d'errore | 2 |
| `p3-engine.test.ts` | motore puro: i 5 esempi, contraddizioni reciproche, correzioni mai applicate, 10 negazioni (T20, T43, U05, U06, U10, U13, U16…), duplicati/prefissi numerici (U02, U23, V04), numeri sospetti e unità, FDI (in cifre, in lettere, spezzati, decidui, non-denti), da classificare, personali, cestino e versioni, determinismo, **validatore** contro 10 manomissioni, 60 sedute casuali | 102 |
| `p3-draft.test.ts` | versioni con parentId, annulla/ripristina (anche dopo ricarica, ramo nuovo), errori, modifiche manuali preservate (modificate, spostate, aggiunte), `fonte-cambiata` (modifica e cestino della fonte), rigenerazione parziale, personali non spostabili, riclassificazione, comporre ≠ approvare, campi solo con conferma uno per uno, niente cartella parodontale, Visit.notes compatibile con parseNotes/plainNotes, notesHistory, note vecchie intatte, invalidazione (modifica, riclassifica, riordino, cestino, nuovo appunto, comando nullo, dopo ricarica), rettifica con `amends` | 23 |
| `p3-outputs.test.ts` | notaStudio (ordine, niente personali), riepilogoPaziente (solo domiciliari/richiamo, solo righe prese dagli appunti), promemoriaPersonali, campiStrutturati (solo confermati), daMonitorare, niente uscite senza approvazione, uscite ferme dopo invalidazione | 7 |
| `privacy.test.ts` | **40 sedute casuali** sul motore puro + **8 percorsi completi** su Dexie vero: comandi casuali (aggiunte, modifiche, riclassificazioni, cestino, annulla/ripristina, sync a metà), composizione, approvazione con tutti i campi, poi controllo di 15 uscite | 48 |
| `regression.test.ts` | 216 casi della Fase 0 identici (impronte), suite PR 40–46 presenti, SYNC_PROTOCOL = 3, LEGACY_BLOB_WRITE attivo, 14 migrazioni SQL, SYNC_TABLES invariate, motore senza rete/modelli/DOM, moduli di esportazione che non leggono seduta o bozza, guardia della Fase 1 verde, niente localStorage nei file del motore | 17 |

**Totale: 259 casi** (di cui 100 generati da semi fissi). Ogni file di test carica i moduli con lo stesso
`import.meta.glob` pigro e li passa all'adattatore: finché i moduli non esistono il progetto compila e il caso fallisce
con "QA23: esportazione assente per …".

Eseguire: `npx vitest run src/domain/chair/__qa23__` (tutto il resto: `npx vitest run --exclude 'src/domain/chair/__qa23__/**'`).

### Perché l'adattatore non importa il motore
La guardia della Fase 1 (`testing/importGuard.ts`) controlla ogni file non di test che importa da `src/domain/chair`.
Invece di aggiungere i file QA a `KNOWN_CHAIR_FILES` (conflitto sicuro con il ramo della Fase 3, che ci aggiunge
`organize/`), l'adattatore non importa nulla dal motore e non ne nomina i tipi: i moduli arrivano dai file di test.
Nessun file esistente è stato modificato.

## 2. Scenari principali

### Privacy (decisione di Mario)
Un marcatore inconfondibile (`zq…` personale, `kv…` clinico) è inserito in ogni testo. Alla fine è **ammesso** solo
il testo CORRENTE degli appunti clinici attivi; tutto il resto è vietato: appunti personali, testo scritto quando
l'appunto era personale e poi riclassificato, versioni precedenti, cestino. Uscite controllate:
Visit.notes, la Visit intera (con `approvedNote`), notaStudio, riepilogoPaziente, campiStrutturati, daMonitorare,
esportazione AI (paziente, giorno, settimana), brief, PDF del paziente, link condiviso (sigillato e riaperto),
MCP (`Views` del server sul PC che legge il backup: scheda, agenda, periodo, panoramica), backup decifrato, outbox,
istantanee di ripristino decifrate, console. In più: nessuna riga `chairSessions`/`chairDrafts` in backup,
istantanee, outbox, cloud; **ogni** marcatore clinico ammesso arriva in Visit.notes (niente si perde); i personali
ancora personali compaiono in promemoriaPersonali.

### Persistenza
- Ricarica = nuovo `createDexieStore` sullo stesso database e sblocco con la frase (come la riapertura dell'app):
  lo stato osservabile (appunti anche nel cestino, cronologia, pile annulla/ripristina, pausa) deve essere identico.
- Guasti: le scritture sulle tabelle della seduta falliscono a comando (prototipo di `Table`, filtrato per nome).

### Esito sul codice di oggi (prima delle Fasi 2 e 3)
259 casi, 17 verdi (vincoli e regressioni), gli altri falliscono per "esportazione assente" o "organize/ non esiste
ancora". Il resto della suite: 75 file, 3588 verdi, 1 fallimento atteso (S14), 1 saltato. `tsc -b` e lint verdi.

### Validazione della suite stessa (senza committare nulla)
- **Fase 2**: con una v8 provvisoria e un repository minimo scritto al volo (cifratura per riga, owner fisso, niente
  cascata) 33 casi su 62 sono verdi (autosalvataggio e ricarica, cifratura, AAD, owner delle bozze, crash, cassaforte,
  backup, sync…); i 29 rossi sono esattamente le funzioni mancanti di quel repository minimo (unfinished, quota,
  cascate, istantanee) più un difetto vero da evitare (sotto).
- **Fase 3**: con un organizzatore ingenuo (una voce per frase, parole chiave) gli invarianti, il validatore contro le
  10 manomissioni e le 60 sedute casuali sono verdi; i 12 rossi sono le attese semantiche (negazioni, FDI in lettere,
  correzioni, sospetti) che un motore ingenuo non soddisfa. Gli invarianti della suite non sono quindi impossibili
  né banali.

### Rischi già visibili nel codice attuale (da evitare nella Fase 2)
1. `SYNC_TABLES = ENCRYPTED_TABLES = Object.keys(PLAIN)` e `exportAll`/`importAll`/`wipe automatico` iterano su queste
   liste: aggiungere `chairSessions`/`chairDrafts` a `PLAIN` le manderebbe **nel cloud e nei backup**. Servono liste
   separate (cifrate ≠ sincronizzate ≠ nel backup).
2. `snapshotTables()` esclude solo `recovery`/`recoveryRows`: senza estendere `SNAPSHOT_EXCLUDED` le sedute
   finirebbero nelle istantanee (verificato con la v8 provvisoria) e un "annulla ripristino" le riporterebbe.
3. `importAll` svuota tutte le tabelle tranne istantanee e syncMeta: con la v8 le sedute dei pazienti ancora presenti
   verrebbero cancellate. Il contratto chiede di togliere solo le orfane (verificato con la v8 provvisoria).
4. `patients.remove` e `visits.remove` aprono transazioni con un elenco fisso di tabelle: le tabelle della seduta vanno
   aggiunte **nella stessa transazione** (altrimenti un autosalvataggio in corsa può far risorgere la seduta).
5. La coda del `ChairSessionManager` è per istanza: due schede (due manager sullo stesso database) leggono e
   riscrivono la seduta intera → perdita silenziosa di appunti (verificato: 20 scritture contemporanee accettate, solo 11 sul disco).
   Serve una scelta esplicita (versione/compare-and-set nella transazione, BroadcastChannel, o rifiuto segnalato).

### Punti lasciati aperti dal contratto (provati con un'interpretazione, da confermare)
- `resume(visitId)` del §5 contro `resume(ref)` della Fase 1: l'adattatore usa il SessionRef.
- Ripristino della **stessa** agenda: le sedute dei pazienti presenti restano (lettura di "orfane eliminate").
- Scollegamento senza sostituzione dei dati: le sedute restano locali (mai di un altro owner, mai nel cloud).
- Due schede: ammesso "tutte salvate" oppure "conflitto segnalato"; vietata solo la perdita silenziosa.
- Approvazione con voci da risolvere: ammesso il rifiuto; `approveAll` sposta prima le voci `da_classificare`.
- `amend(visitId, { draftId, reason })`; se manca, la rettifica passa da una nuova approvazione con `amends`.
- Uscite senza approvazione: errore oppure uscite vuote (mai dalla bozza).
- I "cinque esempi di Mario" non sono nel repository: si usano T01 dell'architettura (E1) e quattro sedute composte
  dai casi T/U/V di `agente2-note.md` (E2–E5, in `fixtures.ts`). Da sostituire se Mario fornisce i suoi testi.

## 3. Simulato qui vs. dispositivi fisici

| Aspetto | Qui (Node + fake-indexeddb) | Serve il dispositivo |
|---|---|---|
| Cifratura, schema v8, migrazione | sì (Web Crypto di Node, IndexedDB simulato) | migrazione su un'installazione vera con dati della v7 (build di prova) |
| Ricarica / chiusura accidentale | sì: nuovo store sullo stesso database | uccisione dell'app iOS dal multitasking, ricarica di Safari, PWA sulla Home riaperta |
| Spazio insufficiente | sì: QuotaExceededError simulato sulle scritture | pressione di spazio reale (iOS sfratta i dati delle PWA; Safari ha quote diverse) |
| Transazione interrotta | sì: AbortError e database chiuso | spegnimento/batteria scarica durante il salvataggio |
| Due schede | sì: due store sullo stesso database | due schede Safari/Chrome vere, PWA + scheda |
| Offline | sì: fetch/XHR finti, `navigator.onLine` falso | modalità aereo reale, rete che cade a metà |
| Sync, conflitti, ripristino | sì: cloud in memoria | non necessario per la Fase 2 (nessuna rete), consigliato un giro con il progetto "prova" |
| Motore di riorganizzazione | sì (puro, deterministico) | no |
| Prestazioni | misura indicativa nel contenitore | iPhone di fascia bassa con 20 sedute da 50 appunti |

**Nulla di questa suite è verificato su dispositivi fisici.** Le righe "Serve il dispositivo" restano da fare a mano.

## 4. Protocollo manuale sui dispositivi (aggiunte alle prove della Fase 1, §4 di FASE1-QA.md)

Build di prova (`npm run build:prova`), pazienti "Prova A" e "Prova B" creati apposta (anche un omonimo "Prova A"),
nessun dato reale, cancellare tutto alla fine. Dispositivi: iPhone Safari in scheda, iPhone PWA sulla Home,
Android Chrome, computer Chrome/Edge.

| # | Prova | Atteso |
|---|---|---|
| 15 | Seduta con 10 appunti (3 "Solo personale"), poi **ricaricare la pagina** a metà dettatura | alla riapertura la seduta è tra le incompiute, appunti identici (anche personali, cestino, annulla) |
| 16 | iPhone: **chiudere l'app dal multitasking** subito dopo aver aggiunto un appunto (entro 1 s) | l'appunto c'è alla riapertura; se manca, l'ultimo stato salvato è intero (mai metà) |
| 17 | iPhone PWA: aprire, scrivere, bloccare lo schermo per 10 minuti, riaprire | seduta intatta; se la cassaforte chiede la frase, dopo lo sblocco tutto torna |
| 18 | **Modalità aereo** per tutta la seduta: avvio, 20 appunti, pausa, ripresa, componi, approva | tutto funziona; nessun messaggio di rete; la nota approvata si sincronizza solo quando torna la rete |
| 19 | **Pressione di spazio**: telefono con meno di 500 MB liberi (riempire con un video), poi 50 appunti | se compare "spazio insufficiente" nessun testo sparisce; liberato spazio, "Riprova" salva tutto |
| 20 | Due schede (o PWA + Safari) sulla stessa seduta, scrivere alternando | o tutti gli appunti presenti, o un avviso chiaro; mai un appunto sparito senza avviso |
| 21 | Cancellare "Prova A" (omonimo presente) con la sua seduta aperta in un'altra scheda | la seduta di Prova A sparisce e non torna; quella dell'omonimo resta |
| 22 | Backup su file con seduta aperta; aprire il file con il collegamento MCP sul PC | nessun appunto personale né bozza nel file e nelle risposte MCP |
| 23 | Ripristinare il backup, poi "Annulla ripristino" | i dati tornano; le bozze locali cancellate dal ripristino non tornano (comportamento documentato) |
| 24 | Seduta lasciata incompiuta per 8 giorni (cambiare la data del telefono) | avviso nell'elenco; a 31 giorni proposta di eliminazione; nulla cancellato da solo |
| 25 | Approvare, poi modificare un appunto | stato "da riapprovare" con la sezione indicata; Visit.notes, PDF e link restano quelli approvati |

Registrare per ogni dispositivo: versione di sistema e browser, esito (OK / KO / note), spazio libero, tempi di
ricarica. Nessun audio, nessun dato reale.

## Giro 2: esecuzione sul codice unito (22/12/2026)

Ramo `claude/in-poltrona-qa23` con `origin/claude/in-poltrona-fase3` unito (contiene la Fase 2 e il main con la
PR 46). Nessun codice di produzione toccato.

### Allineamento dell'adattatore (nessuna asserzione indebolita)
- P1/P2: `openChairPersistence(store, { now, newId })` → `cp.manager` (manager della Fase 1 persistente); `cp`
  esposto in `QaEnv`. `unfinished()` reale (`segmentCount`, `reminder: 'avviso' | 'proposta-eliminazione'`) letto
  senza cambiare la normalizzazione; `hasPendingSave` per il salvataggio in sospeso.
- P5: `cp.drafts` riceve il `SessionRef` in ogni metodo: la facciata `QaDrafts` ora prende `ref` (save/list/latest/
  previous/next/deleteAll) e salva `{ id, status, payload }`. Colonna in chiaro `head` (0/1, testa della visita)
  aggiunta all'elenco ammesso: documentata nel contratto, nessun dato.
- M1: `openChairComposer(cp, store, { now })`; comandi con `ref` e (sulla bozza) `draftId`, il ref si legge dalla bozza
  (`visitId/patientId`). Uscite reali `{ sections, text }` → si usa `text`; `appliedFields` reali `{ field, value, at }`
  → nomi dei campi.
- M3: `organizeItems(OrganizeSegment[])` con `{ id, text, version, visibility }`, seguito da `markRelations` (che
  `composeDraft` applica sempre: senza, contraddizioni e duplicati non comparivano nel motore provato).
- M7: `approveAll` conferma ("va bene così") le voci di `pendingReview` invece di spostarle.
- Esempi: aggiunto E1b, i cinque testi di Mario (confermati dal coordinatore) dettati come UN appunto, con le
  stesse attese di E1 (E1 li ha come cinque appunti). Nuovo file `review.test.ts` (7 sonde della revisione).

### Attese cambiate perché il contratto implementato lo consente (documentato in "come è stata implementata")
1. Annulla/ripristina della bozza CREANO una versione col contenuto precedente/successivo (Differenze 6): le prove
   controllano contenuto e `parentId`, non il numero di versione.
2. L'approvazione salva una versione 'approvata' della bozza: `fromDraftId` = la versione corrente dopo
   l'approvazione, con lo stesso contenuto della bozza approvata.
3. Paziente cancellato su un altro telefono: seduta subito invisibile, righe tolte dalla pulizia al prossimo elenco
   o alla prossima apertura (la prova ora lo verifica in quest'ordine).
4. Dente non FDI ("sul 19"): ammesso come flag `dente` con `valido: false` + `ambiguo` (segnalato, mai certo).
5. Nota approvata e uscite usano la forma normalizzata sicura (`display`: "18%", "4 mesi") come la Fase 0; il
   riepilogo paziente è controllato riga per riga contro `text`/`display` delle voci (nessuna parola inventata).
6. Guardia localStorage limitata ai file del motore (`src/domain/chair/`, `src/data/chair*`): `pages/Chair.tsx` salva
   solo il flag del consenso alla dettatura (già nel main).

### Esito
- Suite QA23: 267 casi, 266 verdi, 1 rosso (difetto D1 sotto). Suite completa: 93 file, 3954 verdi + 1 rosso (D1),
  1 fallimento atteso, 1 saltato; con `NODE_OPTIONS=--expose-gc` uguale. `tsc -b`, lint, `npm run build` verdi;
  `npm run build:e2e-sync && npx playwright test --trace off`: 33/33.
- Privacy: 48 casi casuali (40 sul motore, 8 percorsi completi con sync, backup, MCP, istantanee, console) verdi.

### Difetti e rischi residui
- **D1 [fase2] CHIUSO** (revisione `rev` in `putSession` e unione automatica, già nella Fase 2; verificato di nuovo
  con la copia protetta: `persistence.test.ts` › "Fase 2 (QA D1)" e `chair-notes.test.ts` › "QA D1"). Com'era: due schede sulla stessa seduta perdono appunti in silenzio.** Ogni scheda ha il suo
  manager e riscrive la seduta intera (vince l'ultima scrittura, scelta documentata ma non mitigata).
  Prova: `p2-faults.test.ts` › "scritture contemporanee da due schede (10 + 10)": 20 scritture accettate, 10 sul disco.
  Rimedio possibile: confronto di `updatedAt`/versione nella transazione di `putSession` (rifiuto segnalato) o un
  BroadcastChannel/Web Lock per seduta; in alternativa la UI deve impedire la seconda scheda.
- minore [fase3] nota approvata e riepilogo in forma normalizzata, non nel testo originale (contratto §8 dice "testo
  originale"); coerente con la Fase 0, da confermare con Mario.
- minore [fase2] CHIUSO: visita cancellata su un altro telefono, la seduta locale restava finché il paziente esisteva.
  Ora se ne va con la visita, se chi l'ha cancellata conosceva gli appunti (`BOZZE-PROTETTE.md`).
- minore [fase2] stato in sospeso in memoria in chiaro anche ad app bloccata; `deliverDictation` a quota piena non
  tiene il testo (lo restituisce alla UI: `review.test.ts` lo verifica).
- Nulla verificato su dispositivi fisici.
