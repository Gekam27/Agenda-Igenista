# File immutabili per versione (P3)

Stato: implementato sul ramo `claude/file-immutabili` (si appoggia a P2 → P1). Nessuna migrazione SQL:
la policy dello storage (`photos_owner`, cartella = id utente) copre già i percorsi nuovi e la lettura
dell'elenco dei file.

## Il problema

I file cifrati di foto e documenti stavano in un percorso unico per record (`<utente>/<id>/image`).
Due telefoni che sostituivano lo stesso file si sovrascrivevano a vicenda: l'invio di chi perdeva poteva
arrivare dopo e lasciare nel cloud il file sbagliato. Il record restava "in attesa" per sempre sugli
altri telefoni. Lo stesso percorso unico causava corse sulle rimozioni.

## Come funziona

- **Percorso per versione:** `<utente>/<id>/<v>/image|thumb`, con `v` = primi 16 caratteri esadecimali
  di SHA-256 della chiave del file. Il server non può ricavare la chiave. Un file caricato non viene mai
  sovrascritto con contenuto diverso, quindi metadati e file restano sempre coerenti.
- **Invio:** prima i file della versione, poi (transizione) il percorso vecchio, poi il record. Un invio
  interrotto si riprova da capo: caricare di nuovo è innocuo.
- **Lettura:** prima il percorso per versione, poi quello vecchio, sempre verificando il file con la sua
  chiave. Un file trovato solo nel percorso vecchio viene copiato in quello per versione (al sicuro).
- **Conflitti (P1):** il file della versione remota che perde ora si recupera dal suo percorso e resta
  col conflitto. Era il rischio residuo di P1.

## Pulizia senza corse (e riparazione)

Lo storage non ha cancellazioni condizionate ("cancella solo se nessuno lo usa"). Per questo:

1. **Candidati:** solo documenti a cui è cambiato il file e record cancellati (le foto non cambiano mai
   file). Al massimo 20 per giro.
2. **Attesa:** si pulisce solo un record fermo da almeno 7 giorni, mai con modifiche in coda o in
   attesa su questo telefono.
3. **Stato vero:** la versione da tenere la dice il record com'è adesso nel cloud, non la copia locale,
   che può essere indietro. Se il record è vivo si tengono la sua versione e il percorso vecchio; se è
   cancellato si toglie tutto.
4. **Età dei file con l'ora del server**, non del telefono: un telefono con l'orologio avanti non vede
   "vecchio" un file appena caricato. Chi sta per inviare un record con una versione vecchia la ricarica
   prima, e l'ora riparte.
5. **Telefono sospeso:** se tra il controllo e la rimozione passano più di 30 secondi, si rinuncia.
6. **Riparazione:** per 14 giorni dopo l'invio, una volta al giorno, chi ha inviato una versione
   controlla che i suoi file siano ancora nel cloud. Se mancano, li ricarica dai byte locali. Copre la
   piccola finestra che resta tra il controllo e la rimozione (test "D1").
   Se un controllo fallisce (rete, spazio, errore di lettura) si riprova al giorno dopo; se i 14 giorni
   scadono con l'ultimo tentativo fallito, il file finisce in `SyncMeta.healFailed` e il giro di sync
   restituisce `filesNotResent`: l'app deve mostrarlo ("N file non reinviati"), mai nasconderlo (test R4).

Garanzia risultante: un file usato da un record non viene tolto, salvo una finestra di millisecondi
che la riparazione chiude al giro successivo di chi ha il file. In un caso estremo (quel telefono non
si sincronizza più) il record resterebbe in attesa sugli altri, ma il file non è perso: resta su quel
telefono.

Prima di P3 i file di un record cancellato si toglievano subito, all'arrivo della lapide. Ora si
tolgono dopo 7 giorni. Sono cifrati e senza chiave, quindi l'attesa non espone dati. Per il GDPR, la
cancellazione definitiva dei file di un paziente cancellato avviene entro 7 giorni più il primo giro
successivo.

## Doppia scrittura (transizione)

`LEGACY_BLOB_WRITE = true`: le app senza P3 leggono solo il percorso vecchio, quindi per ora lo si
continua a scrivere.

Rischi valutati:
- Un invio che poi perde sovrascrive il percorso vecchio. Per le app nuove è innocuo, perché leggono il
  percorso per versione. Un'app vecchia invece resta in attesa su quel record, come già prima di P3.
- Se un'app vecchia ha caricato una versione solo nel percorso vecchio e un'app nuova lo sovrascrive
  prima che qualcuno lo copi al sicuro, quel file si perde, come già prima di P3. Il caso è documentato
  dal test `it.fails` "D3" in `file-versions-edge.test.ts`.
- Costo: due caricamenti in più per file, finché dura la transizione.

**Fine della transizione** (decisione di Mario, quando tutti i telefoni hanno l'app aggiornata):
alzare `min_protocol` (P5, PR 40) e mettere `LEGACY_BLOB_WRITE = false`. Da lì il caso D3 non può più
capitare.

## Perdite (solo spazio, nessun dato esposto)

Restano nel cloud i file di un invio interrotto mai completato, quelli di una versione mai arrivata
come record, e i candidati persi con "riscarica dal cloud" o con lo scollegamento. Sono cifrati.
Una pulizia completa richiederebbe un elenco di tutto lo storage, oppure una funzione lato server:
non serve ora.

## Test

- `src/sync/file-versions.test.ts` (6 scenari: percorsi, pulizia dopo l'attesa, record cancellato,
  telefono rimasto indietro durante la pulizia, ripristino di un backup con una versione già tolta,
  file della versione remota nel conflitto).
- `src/sync/file-versions-edge.test.ts` (casi della revisione indipendente: corsa tra controllo e
  rimozione con riparazione, record in attesa qui, costo, orologio avanti, D3 come limite noto).
- `consolidation.test.ts`: il vecchio `it.fails` "due telefoni sostituiscono lo stesso file" ora è un
  test normale. Il test "invio interrotto" ora pretende di più: il telefono nuovo riceve subito il
  record com'è nel cloud, col suo file, mentre prima restava in attesa.

## Per l'interfaccia (Codex)

Nulla di nuovo. I record in attesa di file sono già mostrati come "in attesa" (stato della sync).

## Revisione pre-merge: il caso D3 è corretto

Prima: un telefono con P3 che inviava un documento destinato a perdere (modifica più vecchia di quella
nel cloud) scriveva comunque il suo file nel percorso vecchio, sovrascrivendo l'unica copia del file
caricato da un'app senza P3. Ora, finché `LEGACY_BLOB_WRITE` è acceso, per i documenti si legge prima il
record nel cloud (`getRecord`) e il percorso vecchio si scrive solo se il cloud non ha una versione più
recente. Le foto non cambiano mai file e non ne hanno bisogno. Costo: una lettura per documento inviato.

Resta una finestra stretta: un'app vecchia che invia proprio tra la lettura e l'invio. Si chiude per
sempre con `min_protocol = 3` e poi `LEGACY_BLOB_WRITE = false`.
