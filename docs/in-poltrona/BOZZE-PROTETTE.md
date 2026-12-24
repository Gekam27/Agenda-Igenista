# In poltrona: protezione, recupero e sincronizzazione degli appunti non approvati

Dalla PR 61 gli appunti dettati in poltrona entrano in cartella solo con "Approvo la nota". Fino a quel momento
stavano solo sul dispositivo: telefono rotto o perso, appunti persi. Ora di ogni seduta esiste una **copia cifrata**
che entra nel backup, nelle copie di recupero e nella sincronizzazione. Resta separata dalle note definitive.

## Che cosa cambia per chi la usa

- Una seduta iniziata sul telefono si ritrova, con la sua bozza, sul Mac (con la sincronizzazione attiva) e in un
  backup `.agenda`. Si può iniziare su un dispositivo e approvare sull'altro.
- In cartella (`Visit.notes`, `Visit.approvedNote`) non cambia niente finché non si approva.
- Scritti sugli stessi appunti da due dispositivi senza rete: si sommano. Lo stesso appunto corretto in due modi resta
  con entrambi i testi, il secondo segnato "da controllare". Nessuna schermata di conflitto.
- Una visita cancellata su un dispositivo che non aveva visto gli ultimi appunti **torna**, con loro, e "Da rivedere"
  chiede se confermare la cancellazione.
- **"Solo personale" viaggia anche lui**, cifrato, solo verso i propri dispositivi e il proprio backup. Continua a non
  uscire mai verso terzi: nota, PDF, link, esportazione AI, MCP.

## Come funziona

- Tabella `chairNotes` (Dexie v10): una riga per seduta, `id` = id della visita. In chiaro solo paziente e data, come
  nella visita. È una tabella come le altre: cifratura per riga, coda, lapidi, backup, istantanee. Nel cloud passa dal
  controllo generico su `records.tbl`: **nessuna migrazione SQL**.
- `chairSessions` e `chairDrafts` restano le tabelle di lavoro, solo locali. Nella copia non vanno le pile
  annulla/ripristina né le versioni di bozza superate (di queste solo gli id).
- `chairLocal.reconcile()` è l'unico punto che rende pari seduta e copia, nei due versi. Gira dopo ogni comando,
  all'apertura di In poltrona, prima di un backup, dopo un ripristino e a inizio e fine sincronizzazione.
  - `noteVer` sulla seduta è la versione della copia da cui discende, `noteDirty` dice che dopo è cambiata. Se la copia
    è ferma a `noteVer` la seduta la sostituisce; se è cambiata si uniscono.
  - Se la copia non si riesce a scrivere, l'appunto è salvo lo stesso: resta `noteDirty` e si riprova.
  - La revisione della seduta cresce solo se cambiano gli appunti: annulla e ripristina restano validi.
- L'unione è in `src/domain/chair/copy.ts`, logica pura. Il risultato è lo stesso da qualunque lato si parta, e unire
  di nuovo non cambia niente. Dubbi: vince sempre ciò che conserva il testo e tiene riservato il personale.
- Una seduta chiusa resta chiusa solo se chi l'ha chiusa conosceva tutti gli appunti.
- Una cancellazione vale solo per gli appunti che chi ha cancellato conosceva. Per questo la lapide di una visita ora
  elenca la versione della copia (`children`), come già quella del paziente.
- Ripristino con la sincronizzazione attiva: qualunque scelta si faccia, gli appunti del cloud più nuovi del backup si
  uniscono, se il backup contiene la loro visita. Le altre tabelle si comportano come prima.
- La copia vive quanto la seduta, anche dopo l'approvazione, e se ne va con la visita o il paziente.

## Limiti

- **App non aggiornate.** Un dispositivo con la versione vecchia salta la tabella e la recupera quando si aggiorna.
  Se intanto cancella una visita o un paziente, non dice quali appunti conosceva: vale la cancellazione, come prima.
  Un backup nuovo che contiene appunti non si apre con l'app vecchia, che chiede di aggiornarsi.
- **Dexie v10 non torna indietro.** Una versione vecchia riaperta sullo stesso database funziona ma ignora la copia: non
  la aggiorna e non la cancella. Alla prossima apertura della versione nuova si riallineano, e le copie di pazienti e
  visite cancellati nel frattempo se ne vanno.
- **Spazio pieno**: il backup si esporta lo stesso, ma gli ultimi appunti possono mancare se la loro copia non si è
  potuta scrivere.
- Prima della prima sincronizzazione o del primo backup gli appunti sono, come tutto il resto, solo sul dispositivo.
- "Conosceva" vuol dire arrivato sul dispositivo, non letto: chi cancella una visita già sincronizzata cancella anche
  gli appunti che non ha aperto.
- Le bozze superate non viaggiano: su un altro dispositivo "annulla" della revisione parte dalla bozza ricevuta.

## Da provare su dispositivi veri

1. Dettare sull'iPhone senza approvare, aprire la stessa seduta sul Mac, approvare lì, ricontrollare sull'iPhone.
2. iPhone in modalità aereo: appunti sullo stesso paziente da iPhone e Mac, poi rete attiva: ci sono tutti.
3. Aggiornare l'app con una seduta in sospeso già sul telefono: si ritrova.

Test: `src/domain/chair/copy.test.ts` (prove casuali), `src/sync/chair-notes.test.ts`, `src/sync/chair-local.test.ts`,
`src/domain/chair/__qa23__/`.
