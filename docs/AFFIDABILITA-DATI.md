# Affidabilità di dati locali e sincronizzazione (Fase 1)

Revisione del sottosistema dati cifrati locali + sincronizzazione (dicembre 2026).
Ramo `claude/backend-data-integrity`. Solo dati inventati, database in memoria,
nessun accesso a Supabase vero.

## Come funziona (verificato sul codice, non sulla documentazione)

1. **Scrittura locale** (`src/data/dexieStore.ts`): la riga cifrata (AAD `tabella:id:v1`)
   e la voce di coda `outbox[tbl+id] = {at}` si scrivono nella **stessa transazione** Dexie.
   Una voce per record: l'ultima vince. Le cancellazioni lasciano solo la voce in coda (lapide).
2. **Giro di sync** (`src/sync/engine.ts`): cassaforte → invio della coda a blocchi da 100,
   una tabella alla volta → download `rev > cursore` a blocchi da 500.
3. **Server** (`supabase/migrations/0001`): trigger `records_before_write`: una versione con
   `updated_at` più vecchio viene ignorata (tie = vince l'ultimo arrivato); `rev` da sequenza
   sotto `pg_advisory_xact_lock` per proprietario, quindi `rev` cresce nell'ordine di commit
   per ogni account (il cursore non può saltare righe di commit successivi).
4. **Foto e documenti**: file cifrati con una chiave per file (dentro il payload), caricati
   nel bucket `photos/<utente>/<id>/image|thumb` **prima** del record.

## Invarianti che il codice ora garantisce (con test)

| Invariante | Dove | Test |
|---|---|---|
| Una modifica locale fatta mentre si applica un record del cloud non viene sovrascritta né tolta dalla coda | `apply()` ricontrolla dentro la transazione finale | `reliability.test.ts` "applicazione…" |
| Una modifica/cancellazione vince sempre sulla versione da cui parte, anche con orologi sbagliati | `nextStamp()` in tutte le scritture e lapidi | "orologi diversi…" (2 test) |
| A parità di ora tutti i dispositivi convergono sul server | `remoteWins()` = regola del trigger | "a parità di ora…" |
| Un giro partito prima di "Scollega"/cambio account non riscrive lo stato | `patchMeta()` controlla l'account in transazione | "scollegare durante…" |
| Nessun file cifrato corrotto: byte e chiave sempre della stessa versione, file scaricati verificati | `blobsFor()` | "documento a cui è stato sostituito il file…" |
| I file nel cloud si tolgono solo se il server ha tenuto la cancellazione | `pull()` + `orphanBlobs` | "foto cancellata qui ma modificata dopo…" |
| Nessun record scaricato scartato in silenzio né blocco permanente | `deferred` in `SyncMeta`, riprovati a ogni giro, mostrati nello stato | "file che manca…", "record illeggibile…" |
| Nessun record perso se viene da una versione più nuova dell'app | `skipped` + riscaricamento dopo l'aggiornamento | "tabella che questa versione non conosce…" |
| Blocco dell'app a metà giro ≠ record illeggibile | `vault.key()` fuori dai try | "si blocca a metà giro…" |
| Backup = fotografia coerente | `exportAll()` in una transazione di sola lettura | "fotografia coerente…" |
| Ripristino che perderebbe dati (backup più nuovo, righe danneggiate) rifiutato senza toccare nulla | `importAll()` | "backup di una versione più nuova…" |
| Cassaforte: una versione più vecchia non sovrascrive sul server | migrazione `0013` | `supabase/tests/16_sincronizzazione.sql` |
| Un solo giro alla volta tra schede | Web Locks (`exclusive()`) dove disponibili | "due schede…" |

## Difetti confermati e corretti

Gravità: **A** = perdita o divergenza silenziosa di dati clinici; **M** = sync bloccata o
dati incoerenti recuperabili; **B** = raro o senza perdita.

1. **A – Sovrascrittura di modifiche locali durante l'applicazione** (ipotesi 1). `apply()`
   leggeva riga e coda, poi decifrava/scaricava in modo asincrono, poi scriveva e **cancellava
   la voce in coda** senza ricontrollare. Una nota scritta in quell'intervallo veniva persa e
   mai inviata. Riprodotto intercettando la lettura della coda. Correzione: decisione rifatta
   dentro la transazione (riga + coda + stato sync).
2. **A – Orologi sbagliati → divergenza permanente e cancellazioni rifiutate** (ipotesi 2, 7).
   Su un telefono con l'orologio indietro, una modifica (o cancellazione) fatta dopo aver visto
   la versione di un telefono con l'orologio avanti aveva un'ora "più vecchia": il server la
   ignorava in silenzio, il telefono toglieva la voce dalla coda e restava diverso per sempre;
   gli altri non ricevevano mai la modifica (o vedevano "risorgere" il record su un telefono
   nuovo). Correzione: `nextStamp(prev)` = max(adesso, versione precedente + 1 ms).
3. **B – Parità di ora**: il client ignorava le parità, il server teneva l'ultimo arrivato →
   due telefoni potevano restare diversi. Correzione: stessa regola del server.
4. **A – Stato sync riscritto dopo "Scollega"** (ipotesi 10). `setMeta` faceva leggi-poi-scrivi
   senza controlli: un giro in corso ricreava lo stato dopo lo scollegamento, e dopo un
   collegamento a un altro account poteva scriverci il **cursore del vecchio account** (la
   sequenza `rev` è unica per tutti gli account) → record del nuovo account saltati per sempre.
   Anche `link()` univa i campi del collegamento precedente. Correzione: `patchMeta(uid)` in
   transazione + stato nuovo a ogni collegamento.
5. **A – File di documento corrotto** (ipotesi 3). Sostituendo il file di un documento, l'altro
   telefono teneva i suoi byte vecchi con la chiave nuova: file illeggibile per sempre.
   Correzione: si riusano i byte locali solo con la stessa chiave; i file scaricati si
   verificano (GCM) prima di salvarli.
6. **M – Sync bloccata per sempre da file cancellati** (ipotesi 3, 4). La cancellazione di una
   foto toglieva i file dal cloud **prima** di sapere se il server teneva la lapide; se un altro
   telefono l'aveva modificata dopo, il record restava vivo senza file e ogni sincronizzazione
   degli altri telefoni falliva ("File non ancora disponibile"). Correzione: i file si tolgono
   solo quando la lapide torna dal server.
7. **M – Un record non applicabile bloccava tutta la sync** (ipotesi 4, 12): file mancante o
   payload non decifrabile = eccezione a ogni giro, nessun altro record arrivava. Correzione:
   il record resta da parte (cifrato) in `SyncMeta.deferred`, si riprova a ogni giro, lo stato
   della pagina Sincronizzazione dice quanti sono in attesa.
8. **A – Record di versioni più nuove saltati per sempre** (ipotesi 6, 11). Una versione vecchia
   dell'app ignorava i record di tabelle sconosciute ma spostava il cursore oltre: dopo
   l'aggiornamento non arrivavano mai. Correzione: `SyncMeta.skipped` + riscaricamento.
9. **M – Backup incoerente** (ipotesi 8): ogni tabella letta in una transazione diversa.
   Riprodotto cancellando un paziente a metà esportazione (paziente nel backup, appuntamenti no).
10. **A – Ripristino di un backup più nuovo perdeva tabelle in silenzio** (ipotesi 9, 11).
    Ora viene rifiutato prima di toccare i dati; anche righe senza `id`/`payload`.
11. **B – Cassaforte senza "vince il più recente" sul server** (ipotesi 10): l'upsert
    sovrascriveva sempre. Migrazione `0013` (solo aggiunte, rieseguibile). Se sia presente in
    produzione si verifica con la pipeline (PR 63), non a mano.

## Comportamenti verificati e corretti già prima (non difetti)

- Scrittura locale + coda sono atomiche; cancellazione del paziente a cascata in una transazione.
- Invio ripetuto dopo un errore di rete: idempotente (stessa ora → stesso contenuto, il
  client riconosce l'eco e non riscrive).
- Download interrotto a metà: il cursore si salva solo a fine blocco; si riprende senza perdite
  né doppioni (test con 620 record e una pagina che cade).
- `rev` non può saltare righe dello stesso account (lock per proprietario nel trigger).
- Ripristino: atomico (una transazione), file danneggiato o frase sbagliata = nessuna modifica;
  chiede conferma esplicita prima di sostituire; con la sync attiva la sync si ferma finché non
  si sceglie backup o cloud.

## Rischi residui e decisioni architetturali aperte

> **Aggiornamento:** elenco storico, scritto alla PR 37. Conflitti (P1), paziente cancellato con dati nuovi (P2),
> file immutabili (P3), ripristino annullabile (P4) e protocollo minimo (P5) sono stati realizzati nelle PR 40-44.
> L'orologio ibrido è stato scartato. I limiti ancora validi sono in [TECHNICAL-DEBT.md](TECHNICAL-DEBT.md).

- **Ultima-modifica-vince per record intero**: due modifiche offline allo stesso record su due
  telefoni → una delle due si perde (quella con l'ora più vecchia). È la regola di progetto;
  un'unione per campo (o la conservazione della versione perdente come "conflitto") è una
  modifica architetturale da decidere a parte.
- **Orologio molto avanti**: `nextStamp` garantisce che chi ha *visto* una versione la superi,
  ma un telefono con l'orologio avanti vince comunque su modifiche concorrenti non viste.
  Soluzione completa: orologio logico ibrido (HLC) con ora del server. Da progettare.
- **Integrità referenziale tra dispositivi**: se un telefono cancella un paziente mentre un
  altro, offline, gli aggiunge un appuntamento, l'appuntamento resta orfano. Serve una regola
  (es. cancellazione "logica" del paziente, o pulizia degli orfani) da decidere.
- **Corsa molto stretta sui file**: lapide letta da un telefono, poi un altro "resuscita" la
  foto caricando i file, poi il primo toglie i file. Il record resterebbe in attesa (non perso,
  non blocca la sync) finché i file non vengono ricaricati.
- **Ripristino con modifiche non ancora inviate**: il ripristino (confermato dall'utente)
  sostituisce anche le modifiche in coda non ancora sincronizzate. Si potrebbe salvare in
  automatico un backup prima del ripristino (raddoppia lo spazio con le foto).
- **Telefoni con versioni vecchie**: continuano a usare le regole vecchie (parità, cancellazione
  dei file all'invio) finché non si aggiornano; i telefoni nuovi non si bloccano più per colpa loro.
- **Colonne in chiaro aggiunte in futuro**: una versione vecchia che riscrive un record le
  metterebbe nel payload cifrato (l'indice della versione nuova non le troverebbe). Da tenere
  presente quando si aggiungono colonne indicizzate.

## Per l'interfaccia (Codex)

Nessuna modifica a pagine o stili. Unico cambiamento visibile: in `syncStatus()` il campo
`error` è valorizzato anche con stato `idle` quando ci sono record in attesa (la pagina
Sincronizzazione lo mostra già). `SyncResult` ha il campo nuovo `deferred`.
