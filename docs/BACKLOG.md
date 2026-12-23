# Backlog

Unico elenco di ciò che resta da fare. Aggiornato: 24/12/2026. Limiti accettati: [TECHNICAL-DEBT.md](TECHNICAL-DEBT.md).
Quando una voce è finita si toglie da qui e si aggiorna [PROJECT-STATUS.md](PROJECT-STATUS.md).

## 1. Decisioni di Mario, per priorità

| # | Decisione | Raccomandazione | Che cosa sblocca |
| --- | --- | --- | --- |
| D1 | Unire la PR 65 | Sì, subito dopo la 62: chiude l'ultimo caso di appuntamenti senza paziente dopo un ripristino | correttezza del ripristino |
| D2 | Unire la PR 63 e configurare le credenziali | Sì. Primo passo: controllare in Supabase che "Deploy to production" dell'integrazione GitHub sia spento | D3, D4 e ogni modifica futura al database |
| D3 | Applicare la 0016 (solo permessi) | Sì, con la pipeline, dopo la riconciliazione | permessi espliciti |
| D4 | Dove provare la 0015 e quando unire la PR 52 | Prova su un secondo progetto Supabase gratuito; unire solo dopo la prova iPhone più MacBook | trasferimento al PC |
| D5 | Bloccare per mancato consenso anche l'aggiunta di foto e i messaggi di richiamo | Sì, stessa regola già usata per la condivisione | coerenza dei consensi |
| D6 | Indirizzo dedicato ([INDIRIZZO-DEDICATO.md](INDIRIZZO-DEDICATO.md)) | Sì, prima di usare dati veri: dati, Face ID e link non seguono il cambio di indirizzo | uso reale |
| D7 | Repository pubblico o privato | Decidere prima della commercializzazione. Con il piano gratuito GitHub Pages richiede il repository pubblico, quindi va con D6 | prodotto commerciale |
| D8 | Alzare `min_protocol` a 3, poi `LEGACY_BLOB_WRITE = false` | Sì, ma solo quando tutti i dispositivi sono aggiornati ([PROTOCOLLO-SYNC.md](PROTOCOLLO-SYNC.md)) | fine della doppia scrittura dei file |
| D9 | Attivare la notifica del mattino ad app chiusa | Dopo D2: servono 0005 e 0006, chiavi VAPID e la funzione `giornale-mattino` | notifiche su iPhone |
| D10 | Proteggere il ramo `main` su GitHub | Sì: richiedere la CI verde, è gratuito sui repository pubblici | meno rischio di pubblicare codice rotto |
| D11 | Consigliare il blocco all'apertura al primo avvio | Sì, come suggerimento: oggi è spento | protezione se si perde il telefono |

## 2. Lavoro tecnico pronto, senza decisioni

| Attività | Dipende da | Note |
| --- | --- | --- |
| Bozze In poltrona: protezione, recupero, sincronizzazione | PR 61 | in corso |
| Due schede sulla stessa seduta: provare che nessun appunto si perda | PR 61 | sembra già risolto nel codice, manca la prova (D1 di `in-poltrona/FASI2-3-QA.md`) |
| Informativa: citare le copie di recupero locali tenute 30 giorni | PR 59 | requisito 5 di `RIPRISTINO-SICURO.md` |
| Avvisi moderati di `npm audit` e dipendenza `date-fns` mai usata | PR 62, 59 | solo strumenti di build |
| `patients.remove` e `visits.remove` dentro `writeGuard` | PR 62, 59 | rischio basso |
| Lista "Richiami" a gruppi | nessuna | con 2.000 pazienti si apre in 4-5 secondi; coinvolge il layout, quindi Codex |
| Chiudere la PR 64 | fine dei merge | mai da unire |

## 3. Prove su dispositivi veri

Con pazienti inventati. I passi sono nei documenti indicati, qui c'è solo l'elenco.

- **iPhone**: aggiornamento dell'app installata, avvio senza rete, tastiera nei moduli ([VERIFICA-MOBILE-ACCESSIBILITA.md](VERIFICA-MOBILE-ACCESSIBILITA.md)); Face ID, blocco in secondo piano, revoca di un link senza rete ([sicurezza/VERIFICA-ACCESSI.md](sicurezza/VERIFICA-ACCESSI.md)); dettatura e tastiera ([in-poltrona/INTERFACCIA-NORDIC.md](in-poltrona/INTERFACCIA-NORDIC.md)); richiami e notifiche ([AGENDA-RICHIAMI.md](AGENDA-RICHIAMI.md)).
- **iPhone e MacBook insieme**: stesso appuntamento modificato su entrambi; backup e ripristino ([BACKUP-ED-ESPORTAZIONE.md](BACKUP-ED-ESPORTAZIONE.md)); revoca del consenso e link ([PAZIENTI-E-CARTELLE.md](PAZIENTI-E-CARTELLE.md)); trasferimento con QR dopo D4 (`in-poltrona/FASE4-QA.md` nella PR 52).
- **MacBook**: collegamento MCP su Claude Desktop vero ([../mcp/LEGGIMI.md](../mcp/LEGGIMI.md)).
- **Android**: mai provato su un telefono vero.

## 4. Prima di aprire le registrazioni

Requisiti, non sviluppi in corso.

- Indirizzi delle notifiche push accettati solo da Apple, Google, Mozilla e Microsoft (migrazione SQL e controllo nella funzione).
- D3 e D6 fatte; una copia di sicurezza del database, che il piano gratuito non offre (e si sospende dopo una settimana senza uso).
- Chiave dei dati nuova quando una frase segreta è compromessa: da progettare.
- `org_access` in sola lettura da far rispettare; schermate per organizzazione e abbonamento.
- Penetration test ([sicurezza/PEN-TEST.md](sicurezza/PEN-TEST.md)) e cifratura mista ([sicurezza/MODELLO-CIFRATURA.md](sicurezza/MODELLO-CIFRATURA.md)).
- Chi è titolare del trattamento dei dati negli studi: risposta del legale.

## 5. Futuro, fermo per scelta

Nessuno sviluppo finché Mario non lo riapre. I documenti esistono già: ripartire da quelli.

| Tema | A che punto è | Serve per ripartire |
| --- | --- | --- |
| Piano generale | [piano](https://claude.ai/artifact/E8NLbGF5yoMyM6hyJR8PNd) | fine del consolidamento |
| Società | [guida](https://claude.ai/artifact/UQyPm7igfqgqs4ffe1XgDb): SRL startup innovativa consigliata | decisione di Mario, commercialista |
| Abbonamenti e più utenti | schema e funzioni in [PIATTAFORMA.md](PIATTAFORMA.md) | società, Stripe, ambiente di prova, schermate |
| Legale e privacy | [bozze](https://claude.ai/artifact/6Mn4KmV8ZCGT2DUSXFQk7X) con 18 domande per l'avvocato | avvocato |
| Nome, marchio, dominio | da scegliere | 3-5 nomi candidati da verificare |
| Onboarding, prezzi, sito | [mockup](https://claude.ai/code/artifact/4112fe23-f885-435a-a087-023f17ce4c4d) nel vecchio stile "Alba" | ridisegno in Nordic Clinical |
| Beta e crescita | [piano](https://claude.ai/artifact/ETTkx15WjWZg8YGc6cQoq1): 15 persone | sezione 4 completa |
| Sicurezza della versione pubblica | [piano](https://claude.ai/artifact/Wd4GKVk6quSqShSzrQwzDE) | sezione 4 |
| Fisco e progetto finanziario | [studio](https://claude.ai/artifact/2kGkWsvERem9guDKtQ431P) | **da non iniziare** prima della fine del consolidamento; i servizi a pagamento dopo |
| Collegamento ai gestionali degli studi | solo un'idea | ricerca su quali offrono un accesso |

Idee di prodotto: disegno Nordic Clinical per visita, recap, Lavoro e impostazioni; in poltrona stampa, forma discorsiva,
allegati e cronometro; PDF come allegati; unione di pazienti doppi; spostare una visita a un altro paziente; scadenze
professionali nelle notifiche; trasferimento al PC in modalità continua.
