# Ripristino sicuro (P4)

Stato: implementato sul ramo `claude/ripristino-sicuro` (si appoggia a P3 → P2 → P1). Dexie passa
alla versione 7 (tabelle locali `recovery` e `recoveryRows`). Nessuna migrazione SQL.

## Il problema

Ripristinare un backup, riscaricare tutto dal cloud o collegare il telefono a un'altra agenda
sostituivano i dati locali. Si chiedeva conferma, ma non restava uno stato recuperabile, nemmeno
per le modifiche non ancora inviate.

## Cosa fa adesso

- **Istantanea automatica.** Prima di ogni operazione distruttiva (ripristino di un backup,
  "riscarica dal cloud", collegamento a un'agenda del cloud su un telefono con dati), la stessa
  transazione copia tutte le tabelle locali in `recoveryRows`: dati, coda di invio (cioè ciò che non
  era ancora sincronizzato), stato della sync, cassaforte, impostazioni, conflitti, lapidi.
  - **Atomica:** o istantanea e ripristino insieme, o niente. Spazio pieno a metà significa nessun
    dato cambiato (`InsufficientSpaceError`).
  - **Cifrata come i dati vivi:** le righe sono copiate così come sono, payload cifrati e file
    cifrati. La cassaforte copiata contiene la chiave solo protetta dalla frase segreta di allora.
  - **Locale:** mai sincronizzata, mai nei backup.
  - **Senza la chiave "apri senza frase":** le righe `device` (chiave usabile senza frase segreta) e
    `attempts` (attesa dopo gli errori) della cassaforte non entrano mai. Fino a dicembre 2026 ci entravano
    per errore: una copia della chiave restava sul disco anche dopo aver attivato il blocco. Quelle copie si
    tolgono da sole alla prima apertura dell'app aggiornata.
- **Controllo dello spazio prima** (`navigator.storage.estimate`). Se lo spazio non basta, il
  ripristino non parte e il messaggio chiede di esportare un backup su file e liberare spazio.
  Esiste l'opzione esplicita `importAll(…, { withoutSnapshot: true })` per ripristinare senza copia:
  da offrire solo come scelta consapevole.
- **Annulla** (`backup.undoRestore(id)`): rimette lo stato dell'istantanea, dopo averne fatta una
  dello stato attuale, così anche l'annullamento si può annullare. La cassaforte si blocca: serve la
  frase segreta (o la chiave di recupero) di allora.

## Niente cursori o collegamenti riattivati per sbaglio

- Dopo un annullamento il collegamento ha sempre una nuova generazione (`linkId`): un giro di sync in
  corso si ferma senza scrivere.
- La sync riparte da sola solo se si annulla proprio il ripristino ancora in attesa di scelta. In quel
  caso niente era uscito dal telefono: si riparte dal cursore di prima e le modifiche in coda vengono
  inviate.
- In tutti gli altri casi la sync resta ferma finché l'utente sceglie di nuovo chi vince (schermata
  già esistente). Gli altri casi sono: ripristino già risolto, "il backup vince" già arrivato agli altri
  dispositivi, un altro ripristino in attesa nel frattempo, collegamento fatto dopo l'istantanea.
- Se nel frattempo si è scollegata la sync, o collegata a un altro account, l'annullamento non
  ricollega il vecchio account.

## Se il ripristino era già arrivato agli altri dispositivi

Esempio: "il backup vince", poi annulla. Gli altri dispositivi hanno già ricevuto lo stato del backup,
comprese le cancellazioni. Dopo l'annullamento questo telefono ha di nuovo i dati di prima, ma la sync
aspetta. Due scelte:
- **"Questo telefono vince"** (`resolveRestore('backup')`): lo stato di prima torna ovunque, compresi
  i record che il ripristino aveva cancellato. Le modifiche fatte nel frattempo dagli altri non si
  perdono: restano come conflitti (P1).
- **"Il cloud vince"**: si tiene lo stato del cloud. L'istantanea "prima dell'annullamento" resta
  disponibile.

Test: "ripristino già arrivato agli altri… e poi annullato".

## Conservazione

- Al massimo 2 istantanee (la più recente e quella prima). Durante un annullamento possono essere 3
  (quella annullata, quella appena fatta e la più recente delle altre): annullamenti ripetuti non
  accumulano copie (test R2 in `final-review.test.ts`).
- Ognuna si cancella da sola dopo 30 giorni: all'apertura dell'app o quando torna in primo piano
  (`src/platform/snapshotExpiry.ts`), alla lettura dell'elenco o al ripristino successivo.
  L'ordine segue la creazione, non l'orologio: un'ora futura (orologio sbagliato) conta come adesso.
- "Cancella tutto" fatto dall'utente cancella anche le istantanee. Le operazioni automatiche non le
  cancellano mai.
- **GDPR:** cancellare un paziente lo toglie anche dalle istantanee (paziente, suoi dati, suoi
  conflitti, anche quelli senza patientId cercati per tabella+record). Vale sia sul telefono dove lo
  si cancella sia sugli altri, quando la cancellazione arriva con la sync (e il paziente non risorge
  per dati nuovi, P2). Un annullamento non lo riporta indietro (test R1). Non valgono come
  cancellazione confermata le lapidi di un ripristino "vince il backup" (si devono poter annullare)
  né quelle delle versioni vecchie dell'app, che non portano l'elenco dei figli.

## Rischi residui

- **Memoria:** istantanea e annullamento lavorano a pezzi (200 righe, 20 per foto, documenti e conflitti).
- **Spazio:** per un po' l'istantanea raddoppia lo spazio occupato. Safari arrotonda la stima dello
  spazio, quindi il controllo preventivo è indicativo; la garanzia vera è la transazione atomica.
- **Frase dimenticata:** l'annullamento richiede la frase segreta (o la chiave di recupero) di
  allora. Se l'utente ha ripristinato proprio perché l'aveva dimenticata, l'annullamento di quel
  ripristino non serve. L'istantanea "prima dell'annullamento" permette comunque di tornare indietro.
- **Interruzione:** collegare un'altra agenda svuota e poi scrive la nuova cassaforte in due
  transazioni, come già prima. Un arresto in mezzo lascia il telefono "nuovo", con l'istantanea
  presente ma raggiungibile solo dalle impostazioni, dopo la configurazione.

## Test

`src/sync/restore-snapshot.test.ts` (10 scenari: annullamento prima della scelta con modifiche non
inviate e foto, annullamento dopo propagazione, annulla l'annullamento, "riscarica dal cloud",
collegamento a un'altra agenda, spazio insufficiente, errore di scrittura a metà, conservazione, niente
nel cloud o nei backup, paziente cancellato) e `restore-snapshot-edge.test.ts` (5 casi della revisione
indipendente).

## Per l'interfaccia (Codex)

Impostazioni › Backup mostra ora le copie con «Rimetti», la chiave di recupero e la scelta senza copia
(punti 1, 2 e 4), con i componenti già esistenti. Contratto (`DataStore.backup`):

```ts
store.backup.snapshots(): Promise<SnapshotInfo[]>   // { id, at, reason, rows, expiresAt }
store.backup.undoRestore(id): Promise<void>
store.backup.importAll(file, secret, { withoutSnapshot?: boolean })
```

Requisiti:
1. Dopo un ripristino (backup, "riscarica dal cloud", collegamento a un'altra agenda), mostrare in
   Impostazioni › Backup "Annulla l'ultimo ripristino", con data e scadenza (`expiresAt`).
   `reason`: `import` = backup ripristinato, `cloud` = riscaricato dal cloud, `adopt` = collegata
   un'altra agenda, `undo` = prima di un annullamento.
2. Prima di annullare, una conferma che dica: "Servirà la frase segreta di quel momento. Se il
   ripristino era già stato inviato agli altri dispositivi, dovrai scegliere di nuovo chi vince".
3. Dopo l'annullamento l'app è bloccata: portare alla schermata di sblocco. Se la sync è in attesa di
   scelta, mostrare la schermata già esistente "backup o cloud".
4. Con `InsufficientSpaceError`, mostrare il messaggio così com'è e offrire "Esporta un backup".
   "Ripristina senza copia di sicurezza" (`withoutSnapshot`) va offerto solo con una seconda conferma
   esplicita.
5. Nell'informativa privacy: le copie locali di sicurezza restano sul telefono fino a 30 giorni (i
   pazienti cancellati ne vengono tolti subito). **Fatto**: riga "Copie di sicurezza" in
   `src/domain/informativa.ts`, versione `2026-12.2`.

## Revisione pre-merge

- Anche "Riscarica dal cloud" (`resolveRestore('cloud')`) segnala lo spazio pieno durante l'istantanea
  come `InsufficientSpaceError`, come gli altri ripristini (test Q1 in `review-restore-b.test.ts`).
- Nota: quando un paziente viene cancellato su un altro telefono, sparisce dalle istantanee anche ciò
  che questo telefono non aveva mai inviato di lui. È voluto (GDPR) e prevale su "un ripristino non
  perde dati non sincronizzati".
