# Sincronizzazione, conflitti, offline: verifica di integrazione (23 dicembre 2026)

Solo dati inventati, database in memoria, cloud finto. Supabase vero non toccato. Nessuna migrazione SQL,
nessuna nuova versione Dexie, `SYNC_PROTOCOL` resta 3, `min_protocol` resta 1, `LEGACY_BLOB_WRITE` resta attivo.

## Difetti riprodotti e corretti

| # | Gravità | Difetto | Correzione | Test |
|---|---|---|---|---|
| V1 | **Alta** | Modulo aperto, intanto la sincronizzazione porta la modifica di un altro dispositivo, poi si salva: la modifica arrivata spariva senza conflitto, perché il salvataggio risultava disceso da lei | Il salvataggio confronta l'`updatedAt` di partenza con la riga attuale. Se la riga non è di questa scheda dell'app, la versione sovrascritta si conserva in `conflicts` | `integration-review` M1–M5 |
| V2 | **Alta** | Un documento tra 10 e 15 MB (l'app accetta 15, il bucket 10) fermava l'intera sincronizzazione, a ogni giro e per sempre, ricezione compresa | Il record rifiutato resta in coda, il resto parte, lo stato lo dice. Si riprova se cambia o una volta al giorno | I1, I5, I6 |
| V3 | **Alta** | Paziente cancellato mentre un giro stava inviando una sua modifica: partiva una lapide senza l'elenco dei dati, e gli altri dispositivi cancellavano il paziente nascondendo le sedute nuove | La lapide parte solo con la voce di coda attuale | I4 |
| V4 | Media | Seduta salvata per un paziente cancellato altrove con il modulo aperto: salvata ma invisibile | Errore chiaro, il testo resta sullo schermo | T2 |
| V5 | Media | Orologi diversi: salvare un record cancellato o cambiato altrove, con ora più avanti, lasciava i dispositivi diversi per sempre | La nuova ora supera anche la lapide nota, e la riga si ricontrolla dentro la transazione | T1, M6 |
| V6 | Media | Rete caduta a metà del primo invio di un paziente: gli altri ricevevano le sedute senza il paziente | I pazienti vivi partono per primi, le cancellazioni per ultime | I3 |
| V7 | Bassa | Ricollegamento seguito da una modifica prima dell'invio: conflitto finto sugli altri dispositivi | `SENT_UNKNOWN` in coda | I2 |
| V8 | Media | Accesso scaduto con rete debole: l'app diceva "Accedi di nuovo". Su iPhone l'errore di rete compariva come "Load failed" | Riconosciuto come assenza di rete | `status.test.ts` |
| V9 | Bassa | `filesNotResent` era calcolato ma non mostrato da nessuna parte. Con una tabella non accettata dal cloud l'app ripartiva ogni 3 secondi | Avviso nello stato; `sendableCount()` | `status.test.ts`, I5 |

## Revisione indipendente

Un revisore separato ha riprodotto altri 8 casi. Sette sono corretti, con i test "trovati dalla revisione indipendente" e
`push-offline.test.ts`: visita nuova di In poltrona senza versione di partenza (`Chair.tsx`), versione di B assorbita da
un'altra scrittura della stessa scheda, righe riscritte da app vecchie, S14 dopo un invio caduto, notifica del mattino che
non si spegneva senza rete, file sostituito durante un giro, nota approvata persa se l'approvazione arrivava durante un
salvataggio (difetto già presente su `main`). L'ottavo è il caso teorico elencato nei limiti.

Trovato dopo, con gli e2e: se il blocco automatico scattava durante un salvataggio, l'ultimo testo poteva perdersi, o in
poltrona la visita si salvava ma allo sblocco si apriva una seduta vuota. Ora la chiave si prende all'inizio del
salvataggio (R-L) e `Chair.tsx` aggiorna l'indirizzo anche dopo il blocco (`e2e/blocco.spec.ts`, 60 ripetizioni verdi).

## Simulazione casuale

`src/sync/simulation.test.ts`: tre dispositivi con orologi sfasati, rete che cade prima o dopo l'effetto di una
richiesta, moduli aperti, cancellazioni di visite e pazienti, scelte sui conflitti. Alla fine controlla che i
dispositivi siano uguali tra loro e al cloud, che la coda sia vuota, che nessun testo sia sparito senza che chi l'ha
sostituito l'avesse visto e che nessuna seduta sia senza paziente. In CI girano 25 semi; per di più:
`SIM_SEEDS=1-300 npx vitest run src/sync/simulation.test.ts`.

## Limiti che restano

- **S14**: vedi [PAZIENTE-CANCELLATO.md](PAZIENTE-CANCELLATO.md). Limite scelto (cancellazione subito definitiva): la perdita è sempre dichiarata.
- **Moduli di Lavoro** (`Work.tsx`): passano `updatedAt` di partenza solo quando lo stesso campo è cambiato sia qui sia
  altrove (`mergeEdits`); per i documenti anche quando è stato sostituito lo stesso file (`mergeDoc`), e la versione persa
  si conserva con il suo file. Un file sostituito con un altro dello stesso nome, tipo e dimensione non si riconosce.
- **Due moduli aperti nella stessa scheda** sullo stesso record: vince l'ultimo salvataggio, senza conflitto. Le versioni
  arrivate da altri dispositivi nel frattempo si conservano comunque (R-C).
- **Scheda paziente oltre un milione di caratteri**: rifiutata dal cloud, ma le sue sedute partono lo stesso. Caso teorico.
- **Web Locks**: dove il browser non li ha, due schede possono sincronizzare insieme. I controlli in transazione restano.

## Prove che richiedono dispositivi veri

- iPhone e computer sullo stesso account: modulo aperto sul telefono, modifica dal computer, salvataggio.
- Modalità aereo a metà di un invio con foto; app sospesa da iOS durante la sincronizzazione e riaperta.
- Ritorno dopo più di un'ora (accesso scaduto) con rete debole.
- Un documento PDF di 12 MB sul bucket vero (il messaggio di rifiuto è quello documentato, non verificato dal vivo).
