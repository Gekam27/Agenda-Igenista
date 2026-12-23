# Consolidamento di dati e sincronizzazione (dopo la PR 37)

Ramo `claude/backend-data-consolidation`. Solo dati inventati e database in memoria. Supabase
vero non toccato. Le ipotesi sono verificate con test deterministici in
`src/sync/consolidation.test.ts`. I difetti confermati ma non ancora corretti sono marcati
`it.fails`: il test passa finché il difetto c'è, e va cambiato in `it` quando arriva la correzione.

> **Stato:** documento storico. Le decisioni P1-P5 sono state approvate e sono online con le PR 40-44; restano utili le
> motivazioni. Situazione attuale: [PROJECT-STATUS.md](PROJECT-STATUS.md).

## 1. Difetti confermati e già corretti

| # | Gravità | Difetto | Correzione | Test |
|---|---|---|---|---|
| C1 | **Alta** (regressione PR 37, già online) | Modificare la didascalia di una foto, o i dati di un documento senza cambiarne il file, bloccava la sincronizzazione degli altri telefoni. Il controllo "riga cambiata?" confrontava oggetti per identità, ma IndexedDB restituisce sempre una copia nuova | Confronto per valore (`updatedAt` + `payload`). Correzione urgente separata: **PR 38** | "la modifica della didascalia…" |
| C2 | Alta | Un giro di sync iniziato prima di "riscarica dal cloud" (o di un ripristino, o di un nuovo collegamento) poteva salvare il suo cursore sul database ripartito da zero. Tutti i record più vecchi del cursore non arrivavano più | `SyncMeta.linkId`: generazione del collegamento, cambiata da `link`, `adoptRemoteVault`, `resolveRestore('cloud')` e `importAll`. Stato, cursore, record e cassaforte si scrivono solo se la generazione è ancora la stessa, controllata nella stessa transazione | "un giro partito prima di 'riscarica dal cloud'…" |
| C3 | Media | Una rimozione di file rimasta in sospeso (rete caduta) veniva riprovata anche se nel frattempo la foto era "risorta" con una modifica più recente: i file della foto viva venivano cancellati | Un record vivo visto nel download toglie i suoi percorsi dalla lista in sospeso | "i file di una foto 'risorta'…" |
| C4 | Media | La cassaforte di un giro vecchio poteva sostituire quella di un nuovo collegamento | Già impedito dal controllo della chiave (`sameDek`) e dal blocco. Ora la scrittura avviene anche dentro la transazione con il controllo della generazione | "una cassaforte scaricata da un giro vecchio…" (guardia) |

| C5 | Media (regressione PR 37, trovata dalla revisione indipendente) | Ripristino di un backup dopo una rimozione di file fallita: i file della foto ripristinata venivano tolti dal cloud a fine giro. Gli altri telefoni ricevevano la foto senza file | Coperto da C3. In più, "riscarica dal cloud" azzera le rimozioni in sospeso | `restore-blobs.test.ts` (R1, R1b: falliscono su `main`, passano qui) |
| C6 | Bassa | `link()` subito dopo uno scollegamento poteva riusare il giro del collegamento precedente ancora in corso | `link()` attende la fine del giro precedente | — (dipende dai tempi) |

| C7 | **Alta** (trovato dalla revisione indipendente della PR 39) | Un giro di sync in corso durante un ripristino leggeva le righe dal database già ripristinato: le righe assenti dal backup diventavano lapidi e cancellavano i record nel cloud | Ogni riga da inviare si legge in una transazione che controlla collegamento e chiave del giro (`Run`) | `restore-inflight.test.ts` B1 |
| C8 | **Alta** | Stesso meccanismo per i file: il file vecchio del backup sovrascriveva nel cloud quello nuovo di un documento | Come C7 | B5 |
| C9 | **Alta** | Un ripristino di un'altra agenda a metà giro poteva caricare nel cloud la cassaforte dell'altra agenda | Cassaforte letta in transazione con controllo del giro. Controllo e cifratura con la chiave con cui il giro è partito | B2b |
| C10 | **Alta** | Doppio tocco "backup" poi "cloud" durante la scansione: lapidi per tutto il cloud. "Scollega" durante la scansione veniva annullato | `resolveRestore` ricontrolla, nella transazione finale, che il ripristino sia ancora in attesa sullo stesso collegamento | B3, B4 |
| C11 | Bassa | `resolveRestore` falliva se un giro vecchio era ancora in corso | Attende il giro precedente | N1 |

**Revisione indipendente della PR 37** (un agente separato, worktree pulito su `main` e confronto
con il codice di prima):
- Regressioni confermate: C1 (già nella PR 38, unita) e C5.
- Verificati senza problemi: chiamanti di `nextStamp` (nessuna pagina ordina o confronta per `updatedAt`), esportazione in una sola transazione (formato identico), validazione del ripristino (backup vuoti e con foto, documenti e impostazioni ripristinati), rilevamento dell'eco e regola di parità, `link()`/`freshMeta`, campo `error` con stato `idle` (solo la pagina Sync lo mostra), Web Locks (nessun `sync()` annidato).
- Nota per i test: con l'ambiente jsdom, dopo `modify()` Dexie restituisce i byte delle foto come oggetti semplici, perché fake-indexeddb e jsdom hanno `Uint8Array` di "mondi" diversi. È un problema solo dei test: quelli con foto e ripristino usano l'ambiente `node`.

Ipotesi verificate e **non** risultate difetti:
- **Invio interrotto dopo il primo file:** il telefono nuovo non salva un file che non corrisponde al record, aspetta, e lo riceve al giro dopo. Test di guardia.
- **Migrazione 0013 e telefoni con versioni vecchie:** un invio vecchio della cassaforte viene ignorato senza errore (PostgREST risponde ok). Il telefono vecchio vede poi `updated_at` più recente e adotta quella del cloud. Compatibile.
- **Account diverso dopo "Scollega":** già coperto dal controllo della chiave, ora anche dalla generazione.

## 2. Difetti confermati che richiedono una decisione (P1–P5)

### P1. Modifiche cliniche concorrenti: oggi una delle due si perde in silenzio

> **Aggiornamento:** implementato con discendenza delle versioni (`ver`/`anc`) invece di `baseAt`, che si è dimostrato insufficiente. Dettagli, compatibilità, rischi e contratto per Codex: [CONFLITTI-CLINICI.md](CONFLITTI-CLINICI.md).

Due telefoni offline modificano la stessa seduta. Vince quella con l'ora più recente, e l'altra
sparisce ovunque (comportamento documentato, test `engine.test.ts` › "conflitti").

| Alternativa | Pro | Contro |
|---|---|---|
| A. Copia del conflitto a livello di record **(consigliata)** | Semplice, nessuna fusione automatica del testo clinico, niente si perde. Funziona offline | Serve una schermata "conflitti da rivedere" (Codex) |
| B. Fusione per campo | Meno conflitti da rivedere | Le note cliniche sono testo libero: fondere cambia il significato. Utile solo per campi indipendenti (stato appuntamento, telefono). Più complessa |
| C. Cronologia delle versioni | Massima tracciabilità | Lo spazio cresce senza limiti (foto). Non dice all'utente che c'è stato un conflitto |
| D. Risoluzione assistita senza copia | — | Va comunque conservata la versione persa: si riduce ad A |

**Proposta A in dettaglio:**
- Ogni riga porta `baseAt`, cioè l'`updatedAt` della versione da cui è partita la modifica. È un campo in chiaro solo dentro il payload di sync, che è cifrato per intero.
- Quando una versione ne sostituisce un'altra che non ha mai visto (`locale.updatedAt > remoto.baseAt`), quella perdente si salva in una tabella cifrata e sincronizzata `conflicts` (Dexie v6), con `{tbl, recordId, versione persa, chi l'ha vinta}`.
- L'id del conflitto è derivato da `tbl:id:updatedAt perdente`. Due telefoni che rilevano lo stesso conflitto producono lo stesso record, quindi niente doppioni.
- L'app non fonde mai il testo. L'utente vede "2 versioni di questa seduta" e sceglie quale tenere, oppure le copia a mano. Fino ad allora vale la vincente.
- Telefoni vecchi senza `baseAt`: nessun rilevamento. Si comportano come oggi.
- Ambito iniziale: `visits`, `patients`, `appointments`, `aiNotes`, `consents`. I conflitti di foto e documenti riguardano solo i metadati (i file restano).

### P2. Paziente cancellato mentre un altro telefono, offline, gli aggiunge dati clinici

> **Aggiornamento:** implementato come proposto (elenco cifrato nella lapide + resurrezione con conflitto P1), con versioni precedenti nell'elenco e pazienti inviati per ultimi. Dettagli: [PAZIENTE-CANCELLATO.md](PAZIENTE-CANCELLATO.md).

Confermato (`it.fails` "una seduta registrata offline…"): la seduta nuova resta nel database ma il
paziente non c'è più, quindi l'app non la mostra.

**Invariante proposta:** un dato clinico creato o modificato senza aver visto la cancellazione del
suo paziente non viene mai cancellato né nascosto automaticamente.

**Politica proposta:**
- La lapide del paziente porta, cifrato, l'elenco dei figli che il telefono ha cancellato insieme a lui. Oggi le lapidi hanno payload vuoto; il server accetta un payload anche sulle righe cancellate.
- Un telefono che riceve la lapide e ha figli vivi non in elenco, cioè creati in parallelo, non cancella il paziente. Lo rimette in vita con una nuova ora (`nextStamp`) e crea un conflitto P1: "paziente cancellato su un altro dispositivo, ma con dati nuovi: confermi la cancellazione?".
- Se l'utente conferma, si cancella tutto con un nuovo elenco.
- Telefoni vecchi (lapide senza elenco): niente resurrezione automatica. Un controllo all'avvio segnala però i figli orfani come conflitto, così non restano invisibili.

Alternative scartate:
- **Cancellazione "logica" del paziente** (archiviato con `deletedAt` e cancellazione vera dopo N giorni): più semplice, ma ritarda la cancellazione richiesta per GDPR e non risolve i figli creati dopo.
- **"Vince sempre la cancellazione":** viola l'invariante.

### P3. File sostituiti in contemporanea: il file di chi vince può essere sovrascritto

> **Aggiornamento:** implementato con percorsi per versione, doppia scrittura in transizione, pulizia con attesa (ora del server, stato del cloud) e riparazione automatica. Dettagli: [FILE-IMMUTABILI.md](FILE-IMMUTABILI.md).

Confermato (`it.fails` "due telefoni sostituiscono lo stesso file…"). I file stanno in un percorso
unico per record (`<utente>/<id>/image`), quindi l'invio del telefono che perde può arrivare dopo e
sovrascrivere il file di chi vince. Il record resta in attesa per sempre sugli altri telefoni: non
è perso, ma è senza file. Lo stesso percorso unico è all'origine della corsa residua sulle
rimozioni.

**Proposta: percorsi immutabili per versione del file**, `<utente>/<id>/<v>/image|thumb`, dove
`v` = primi 16 caratteri di SHA-256 della chiave del file (cifrata nel payload: il server non può
ricavarla).
- Un file caricato non viene mai sovrascritto. Il record indica la sua versione, quindi metadati e file sono sempre coerenti.
- Rimozione: si elencano le versioni nella cartella del record e si tolgono solo quelle diverse dalla versione corrente; tutte, se il record è cancellato. Serve `listBlobs(prefix)` nell'adattatore (Supabase Storage `list`).
- **Compatibilità:** per un periodo di transizione i telefoni nuovi scrivono anche il percorso vecchio, che i telefoni vecchi leggono. Leggono prima il percorso per versione e poi il vecchio, sempre verificando il file. Nessuna migrazione dei file esistenti: chi trova solo il percorso vecchio lo usa.
- Costo: un caricamento in più per file finché dura la transizione.

### P4. Ripristino sicuro: oggi sostituisce tutto, anche le modifiche non sincronizzate

> **Aggiornamento:** implementato (Dexie v7, istantanea a righe, al massimo 2, 30 giorni, annullamento che non riattiva cursori vecchi). Dettagli e contratto per Codex: [RIPRISTINO-SICURO.md](RIPRISTINO-SICURO.md).

Il ripristino chiede conferma, ma non lascia uno stato recuperabile.

**Proposta: istantanea automatica prima di ogni ripristino**, in una tabella locale `recovery`
(Dexie v6, una sola istantanea, mai sincronizzata).
- Copia le righe così come sono: sono già cifrate, quindi non serve la chiave e funziona anche dalla schermata di blocco. Include anche coda di invio, stato sync e cassaforte. Si scrive nella stessa transazione del ripristino: o tutto o niente.
- Spazio: prima si controlla `navigator.storage.estimate()`. Se lo spazio non basta, il ripristino si ferma e chiede di fare prima un backup su file. Con molte foto l'istantanea raddoppia temporaneamente lo spazio.
- "Annulla il ripristino" rimette l'istantanea: un'azione esplicita, con la sync in pausa come oggi. L'istantanea si cancella da sola dopo 30 giorni o al ripristino successivo.
- Backup danneggiato o frase sbagliata: già oggi nessuna modifica, con test. Ripristino interrotto: già atomico.

### P5. Versioni vecchie della PWA

Rischi:
- regole diverse tra versioni (parità, file);
- colonne in chiaro future che una versione vecchia sposterebbe nel payload;
- tabelle nuove, già gestite dalla PR 37;
- un telefono non aggiornato per mesi.

**Proposta:**
- `protocol` (intero) nel record della cassaforte del cloud. Ogni versione dell'app conosce il protocollo più alto che sa gestire.
- Se il cloud richiede un protocollo più alto, la sync si ferma con il messaggio "aggiorna l'app": niente scritture con regole vecchie, e i dati locali restano.
- Le modifiche incompatibili (es. P3 senza doppia scrittura) alzano il protocollo; quelle compatibili no.
- Il service worker già aggiorna la PWA; si aggiunge un controllo all'avvio.

**Orologio logico ibrido (HLC): non ora.** `nextStamp` già garantisce che chi ha visto una versione
la superi. Con P1 i conflitti veri non si perdono più, quindi l'ordine esatto tra modifiche
concorrenti conta poco. Un HLC servirebbe solo se un telefono con l'orologio molto avanti
continuasse a "vincere": con P1 la versione perdente resta comunque recuperabile. Si rivaluta se
compaiono problemi reali.

## 3. Tabella delle decisioni (priorità e consiglio)

| Priorità | Decisione | Consiglio | Impatto | Compatibilità e migrazione |
|---|---|---|---|---|
| 0 | Unire la PR 38 (didascalie) | **Sì, subito** | Toglie un blocco della sync online | Nessuna |
| 1 | P1 copia dei conflitti clinici | **A: copia a livello di record** | Nessuna modifica clinica persa in silenzio | Dexie v6 (tabella `conflicts`). Nessuna SQL (la 0009 accetta tabelle nuove). Schermata conflitti per Codex |
| 2 | P2 paziente cancellato con dati nuovi | **Elenco dei figli nella lapide + resurrezione con conflitto** | Nessun dato clinico nuovo nascosto | Dipende da P1. Lapidi con payload cifrato (server già compatibile) |
| 3 | P3 percorsi file per versione | **Sì, con doppia scrittura di transizione** | File sempre coerenti, fine delle corse sui file | `listBlobs` nell'adattatore. Nessuna SQL. Nessuna migrazione dei file esistenti |
| 4 | P4 istantanea prima del ripristino | **Sì** | Ripristino annullabile | Dexie v6 (tabella `recovery`). Un pulsante "Annulla ripristino" per Codex |
| 5 | P5 protocollo minimo | **Sì, leggero** | Telefoni vecchi fermati invece che incoerenti | Campo nella cassaforte del cloud (jsonb, nessuna SQL) |
| — | HLC | **No per ora** | — | — |

Ordine di lavoro proposto: P1 → P2 (si appoggia a P1) → P3 → P4 → P5. Ognuno in una PR propria con test.

## Per l'interfaccia (Codex)

Nessuna modifica a pagine o stili in questo ramo. Con P1 e P2 servirà:
- una lista "da rivedere": `store.conflicts.list()`, poi `store.conflicts.resolve(id, 'keep-current' | 'apply-lost')` (contratto completo in [CONFLITTI-CLINICI.md](CONFLITTI-CLINICI.md));
- un avviso discreto quando ci sono conflitti.

Con P4 servirà un pulsante "Annulla l'ultimo ripristino".
