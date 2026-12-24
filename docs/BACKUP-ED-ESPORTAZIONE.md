# Backup, esportazione, importazione e ripristino

Verifica del 23 dicembre 2026. Il ripristino annullabile è descritto in `RIPRISTINO-SICURO.md`.

## Cosa c'è

| Funzione | Dove | Stato |
|---|---|---|
| Backup cifrato `.agenda` (dati, foto, documenti, conflitti, impostazioni) | Impostazioni › Backup | completo |
| Ripristino con frase segreta o chiave di recupero | primo avvio e Impostazioni | completo (la chiave di recupero nelle Impostazioni mancava) |
| Annulla un ripristino | Impostazioni › Backup | il motore c'era ma nessuna schermata lo usava: collegato |
| Promemoria dopo 7 giorni | Oggi | completo |
| Scheda paziente in PDF o link | scheda paziente | completo (mancava la cartella parodontale) |
| Esportazione anonima per l'AI | `#/esporta-ai` | completa |
| Lettura del backup dal PC | `mcp/` | completa, file fino a 200 MB |

Fuori dal backup per scelta: sedute e bozze di In poltrona, copie di recupero, passkey, coda e stato della sincronizzazione.

## Regole

- **Formato invariato** (`version: 1`): i backup vecchi si aprono con l'app nuova e viceversa. `exportFile` e
  `readBackup` lavorano a pezzi, perché con centinaia di MB di foto la versione precedente esauriva la memoria.
  Usare sempre `exportFile()` e passare a `importAll` il file scelto, non `JSON.parse(await file.text())`.
- **Ultimo backup** (`markExported`) solo dopo la consegna del file. Annullare la condivisione non spegne il promemoria.
- **Mai scrivere con la chiave di un'altra agenda.** Ogni scrittura cifrata chiama `writeGuard()` prima di
  cifrare e la funzione restituita come prima riga della transazione (che comprende `db.vault`). L'identità è
  `createdAt` della cassaforte. Una scheda rimasta indietro riceve `VaultReplacedError` e si blocca.
- **Del telefono, non dei dati:** iscrizione alla notifica ad app chiusa, blocco all'apertura, attesa dopo gli
  errori. Ripristini, annullamenti e collegamenti non li cambiano.
- **Un ripristino o un annullamento non dimentica** due cose della stessa agenda: i link della scheda ancora apribili
  (`keepOpenLinksIn`), altrimenti non si potrebbero più revocare, e le eliminazioni di pazienti non ancora inviate,
  altrimenti il paziente resterebbe nel cloud e sugli altri dispositivi. Il link di un paziente che nel
  backup non c'è non torna nel registro, ma si revoca da «Privacy e GDPR» (`src/pages/OpenLinks.tsx`): l'elenco dei
  link aperti arriva dal server, meno quelli che una scheda di questo dispositivo può già revocare. Il server non
  conosce nomi, quindi si riconoscono da giorno e ora. Non si revocano da soli: un link sconosciuto può venire da un
  altro dispositivo non ancora sincronizzato. Serve l'accesso allo stesso account cloud.
- **"Vince il backup" non tocca le tabelle che l'app non conosce** (scritte da una versione più nuova): si riscaricano
  dopo l'aggiornamento. Chi aggiunge una tabella chiama `forgetUnknownDeletions` nel suo upgrade Dexie.
- **File rovinati:** si decifra e si controlla tutto prima di toccare i dati.
- **Esportazione AI:** si tolgono dalle note i nomi di tutti i pazienti. Le parole singole solo se scritte con la
  maiuscola: un nome tutto minuscolo ("ha chiamato lucia") può restare, come avvisa la schermata.

## Da provare su dispositivi veri

1. iPhone, app sulla schermata Home: backup con molte foto e salvataggio in File. Se la preparazione dura più di
   qualche secondo iOS può rifiutare il foglio di condivisione, e l'app passa al download.
2. iPhone: che il selettore lasci scegliere i file `.agenda` da iCloud Drive, anche non ancora scaricati.
3. Quante foto regge un iPhone vecchio. Le misure disponibili sono di un computer.
4. Spazio quasi pieno su Safari, che arrotonda la stima.

Test: `src/data/backup-restore.test.ts`, `src/sync/integrated-review.test.ts`, `src/sync/restore-*.test.ts`, `src/sync/review-restore-*.test.ts`,
`e2e/sicurezza.spec.ts`.
