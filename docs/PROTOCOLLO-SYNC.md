# Protocollo minimo di sincronizzazione (P5)

**Obiettivo:** fermare le versioni dell'app non aggiornate prima che scrivano nel cloud con
regole incompatibili, senza perdere i dati che hanno sul telefono.

## Come funziona
- `SYNC_PROTOCOL` in `src/sync/engine.ts` è il protocollo di questa versione (oggi **3**). Le versioni fino alla PR 36 sono protocollo 1 e non inviano il numero; 2 = PR 37-39; 3 = P1-P4 (conflitti, figli nella lapide del paziente, file versionati, istantanee).
- **Server** (migrazione `0014_protocollo_sincronizzazione.sql`):
  - `public.sync_config.min_protocol` contiene il minimo.
  - Un trigger su `records` e `vaults` rifiuta, con il messaggio "Aggiorna l'app…", le scritture dei telefoni sotto il minimo.
  - Il trigger vale anche per le versioni già installate, che non sanno nulla del protocollo: le loro scritture valgono 1.
- **App:** prima di ogni collegamento, adozione, ripristino o giro di sync legge il minimo. Se è più alto del suo protocollo si ferma con `ProtocolTooOldError` prima di scrivere qualsiasi cosa. La coda resta sul telefono.
- **Compatibilità prima della 0014:** se `sync_config` non esiste, l'app non invia la colonna `proto` e considera il minimo uguale a 1. Si può quindi pubblicare l'app prima di eseguire la migrazione.

## Aggiornamento progressivo di una modifica incompatibile
1. Si pubblica la versione nuova (protocollo N+1). Se possibile resta compatibile in lettura e scrittura con N, come la doppia scrittura dei file in P3.
2. Si aspetta che i telefoni si aggiornino. Il service worker aggiorna la PWA alla riapertura.
3. Dal pannello di Supabase: `update public.sync_config set min_protocol = N+1;`. Da questo momento le versioni vecchie vedono "Aggiorna l'app" e tengono le modifiche in coda finché non si aggiornano.

**Il passaggio a 3 in pratica:** dopo l'unione di P1-P4, quando tutti i telefoni hanno la versione
nuova, `min_protocol = 3`. Solo DOPO si pubblica una versione con `LEGACY_BLOB_WRITE = false`
(vedi `docs/FILE-IMMUTABILI.md`): prima, un telefono vecchio leggerebbe solo i percorsi vecchi.

## Rollback
Prima si riabbassa `min_protocol`, poi si ripubblica la versione vecchia. Nell'ordine inverso, i
telefoni con la versione vecchia resterebbero fermati, ma senza perdere dati.

## Limiti noti
- I file (bucket `photos`) non sono controllati: una versione vecchia può ancora caricare file prima che il suo record venga rifiutato. Non è una perdita di dati, solo traffico.
- Un `UPDATE` diretto senza `proto` su una riga appena inserita da una versione nuova passerebbe. Nessuna versione dell'app fa UPDATE diretti (solo upsert).
- Un rifiuto consuma comunque un numero di `rev` (buchi innocui).

## Per Mario
La migrazione `0014`, come tutte, la applica la pipeline (`docs/database/PIPELINE.md`), mai il SQL Editor. È solo un'aggiunta e oggi non
ferma nessuno (minimo = 1).
