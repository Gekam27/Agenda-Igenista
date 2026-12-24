# Verifica di accessi e isolamento dei dati (23 dicembre 2026)

Solo dati inventati, su PostgreSQL locale e browser di prova. Nessuna prova contro il
Supabase di produzione. Analisi su `main` a `d02cc7e`, poi allineata alle PR 47, 48 e 49.

## Cosa c'è davvero

| Funzione | Stato |
| --- | --- |
| Cassaforte locale (frase segreta, chiave di recupero, attesa dopo gli errori) | funziona |
| Face ID / impronta (passkey PRF) | funziona nel browser di prova; mai provato qui su un iPhone |
| Blocco all'apertura e automatico | funziona, facoltativo e spento di serie (scelta di Mario) |
| Accesso al cloud: email, password e codice a 6 cifre obbligatorio | funziona; iscrizioni chiuse in produzione |
| Regole per riga: ognuno vede solo i propri dati, solo con il secondo fattore | funziona |
| Link cifrato della scheda (scadenza, aperture, PIN, revoca) | funziona, con i difetti corretti qui sotto |
| Collegamento AI sul PC (`mcp/`) | rilette le protezioni della pagina locale e la scrittura limitata alle note AI; nessun difetto trovato |
| Organizzazioni e ruoli (titolare, collaboratrice, segreteria, commercialista) | **solo nel database**: nessuna schermata, nessun invito, dati clinici mai condivisi |
| Abbonamenti e "sola lettura" | **scollegati**: `org_access` calcola lo stato, ma niente lo applica |
| Pannello amministratore | **solo la funzione** `admin_overview()`, nessuna schermata |
| Notifica del mattino ad app chiusa | **non attiva**: manca `VITE_VAPID_PUBLIC_KEY` |
| Cifratura mista, chiavi per studio, `access_log`, recupero con l'assistenza | **solo progetto** (`MODELLO-CIFRATURA.md`) |

## Difetti confermati e corretti

| # | Difetto | Correzione | Prova |
| --- | --- | --- | --- |
| 1 | Con i permessi predefiniti di Supabase ogni utente collegato poteva chiamare `personal_org()` con l'id di un'altra persona e avere l'id della sua organizzazione. Le prove non lo vedevano: il database finto non imitava quei permessi. | migrazione 0016; prove ripetute con i permessi vecchi e nuovi di Supabase | `20_isolamento.sql` |
| 2 | `authenticated` poteva avere `TRUNCATE` su record, cassaforti e link: svuota la tabella senza guardare le regole per riga. Non è raggiungibile dall'API dell'app: difesa in più. | 0016 | `20`, `21_permessi.sql` |
| 3 | Con i permessi nuovi (tutti i progetti dal 30/10/2026) l'app non può registrare la notifica del mattino, e il server non può segnarla come mandata: ripartirebbe ogni 5 minuti per 3 ore. | 0016 e funzione `giornale-mattino`: segna prima di mandare | `20_isolamento.sql` |
| 4 | "Link revocato" anche quando non lo era: con sessione senza secondo fattore o di un altro account il database tocca zero righe senza dare errore. | la revoca controlla la riga toccata | `src/share/access.test.ts` |
| 5 | Cancellando un paziente spariva il registro delle condivisioni: i suoi link ancora attivi non si potevano più revocare. | si revocano prima; se non si riesce, l'app lo dice e chiede. Vale sia da «Privacy» sia da «Cancella scheda» | `src/share/access.test.ts` |
| 6 | "Accedi di nuovo" accettava un account diverso: sincronizzazione ferma, link e notifiche nell'account sbagliato. | account rifiutato, sessione tolta | `e2e/accessi-sync.spec.ts` |
| 7 | "Cancella tutti i dati", e la chiusura del foglio con un accesso rifiutato o a metà, lasciavano sul dispositivo la sessione del cloud. Scollegando restava attiva anche la notifica del mattino. | uscita completa (`src/sync/leave.ts`); con la rete ferma aspetta pochi secondi, poi cancella lo stesso | `e2e/accessi-sync.spec.ts`, `src/share/access.test.ts` |
| 8 | Frase segreta, chiave di recupero e passkey cambiate quasi insieme in due schede: l'ultima annullava l'altra (chiave su carta che non apre, passkey tolta che torna). Se intanto l'agenda veniva sostituita, la cassaforte nuova era sovrascritta. | si rilegge la cassaforte subito prima di salvare e si cambiano solo quei campi | `vault-concurrency.test.ts` |
| 9 | Errori fatti con l'orologio avanti: attesa anche di anni prima di poter riprovare. | l'attesa riparte da quella prevista e scorre | `vault-concurrency.test.ts` |

Il thread **backup e ripristino** corregge nella sua PR: chiave "apri senza frase" copiata nelle
istantanee, blocco e attese annullati da un ripristino, scheda rimasta aperta con la chiave di un'altra
agenda. Ha ricevuto anche due punti trovati leggendo il codice: scelta del blocco persa collegando
un'altra agenda, blocco attivato in una scheda ma non nelle altre.

## Revisione indipendente

Un secondo agente ha cercato errori nelle correzioni. Nessun modo di leggere i dati di un altro account.
Ha trovato che la prima versione dei punti 7 e 9 non bastava (con la rete ferma «Cancella tutti i dati»
restava in attesa; l'attesa per l'orologio non scorreva), più casi minori: accessi lasciati a metà, link
non mandato e non revocato che spariva dal registro, prove troppo permissive. Corretti con una prova dove possibile.

## Limiti noti, non corretti

- **Due schede, stesso istante** (risolto dalla PR 60, cambi in una sola transazione): tra la rilettura della cassaforte e il salvataggio (difetto 8) passano
  pochi millisecondi. Per chiudere anche quelli serve una transazione unica in `dexieStore.ts`, che allora
  stava cambiando il thread backup.
- **Due dispositivi senza rete** cambiano uno la frase e l'altro la chiave di recupero: vince la
  cassaforte più recente e l'altro cambio si perde (difetto 8, ma tra dispositivi). Tocca le regole di
  sincronizzazione. Fino ad allora: dopo aver cambiato la chiave di recupero, sincronizzare subito.
- **Cambiare la frase segreta non cambia la chiave dei dati**: vecchi backup e un PC già collegato si
  aprono ancora con la frase di prima. Se una frase è stata scoperta serve una chiave nuova (da progettare).
- **Il testo cifrato di un link scaduto** resta sul server finché non se ne crea un altro. Non si apre.
- **La scadenza massima di 30 giorni** si calcola da `created_at`, che un client modificato può scrivere:
  riguarda solo i link propri.
- **Indirizzo push libero**: un account può registrare un indirizzo https qualsiasi, che il server
  chiamerebbe. Prima di aprire le iscrizioni va limitato ai servizi di Apple, Google, Mozilla e Microsoft.
- **Ritirare il consenso** alla condivisione non revocava da solo i link già mandati. Risolto dalla PR 56.
- **Consultabili senza codice a 6 cifre**: nome dell'organizzazione, ruolo e stato dell'abbonamento
  (scelta della 0010). Nessun dato di pazienti.

## Cosa richiede ancora una prova reale

1. Dopo la 0016, in Supabase: **Security Advisor** senza errori; accesso, sincronizzazione, creazione,
   apertura e revoca di un link dal telefono.
2. iPhone vero: attivare Face ID, blocco dopo un minuto in secondo piano, velo nel selettore delle app.
3. Creare un link, togliere la rete, provare a revocarlo e a cancellare il paziente (dati inventati).
4. Notifica del mattino, quando le chiavi VAPID ci saranno: arriva una volta sola.
5. Nel pannello Supabase: iscrizioni chiuse, TOTP attivo, durata delle sessioni.

## La migrazione 0016

Cambia solo permessi: nessun dato, nessuna regola per riga. Si può rieseguire e non dipende dalla 0015.
**Non è stata eseguita in produzione.** L'app pubblicata funziona con e senza.
