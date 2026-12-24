# Backlog

Unico elenco di ciò che resta da fare. Aggiornato: 24/12/2026. Limiti accettati: [TECHNICAL-DEBT.md](TECHNICAL-DEBT.md).
Quando una voce è finita si toglie da qui e si aggiorna [PROJECT-STATUS.md](PROJECT-STATUS.md).

## 1. Decisioni di Mario, per priorità

| # | Decisione | Raccomandazione | Che cosa sblocca |
| --- | --- | --- | --- |
| D1 | Unire la PR 69, poi la 65 | Sì. La 69 corregge i difetti trovati dalla revisione, compresi compensi azzerati e link non più revocabili dopo un ripristino; la 65 chiude l'ultimo caso di appuntamenti senza paziente dopo un ripristino | correttezza del ripristino |
| D2 | Unire la PR 67 | Sì, dopo la 65: le copie di recupero scadute oggi possono restare oltre 30 giorni | privacy, dipendenze |
| D3 | Unire la PR 68 | Sì, dopo la 69 e dopo un backup. I difetti trovati dalla revisione sono già corretti nel ramo. Anche gli appunti "Solo personale" viaggiano, cifrati, ma solo verso i propri dispositivi e il proprio backup | bozze non più perse con il telefono |
| D4 | Unire la PR 66 (documenti) | Sì: contiene già l'esito della revisione | |
| D5 | Unire la PR 63 e configurare le credenziali | Sì, lasciando `MIGRAZIONI_AUTOMATICHE` non impostata. Primo passo: controllare in Supabase che "Deploy to production" dell'integrazione GitHub sia spento | D6, D7 e ogni modifica futura al database |
| D6 | Applicare la 0016 (solo permessi) | Sì, con la pipeline, dopo la riconciliazione. `applica` esegue tutte le mancanti: se manca la 0005 parte anche quella, e senza la 0005 la 0016 fallisce | permessi espliciti |
| D7 | Dove provare la 0015 e quando unire la PR 52 | Prova su un secondo progetto Supabase gratuito; unire solo dopo la prova iPhone più MacBook. Con la pipeline attiva, unire la 52 applica la 0015 in produzione | trasferimento al PC |
| D8 | Bloccare per mancato consenso anche l'aggiunta di foto e i messaggi di richiamo | Sì, stessa regola già usata per la condivisione | coerenza dei consensi |
| D9 | Indirizzo dedicato ([INDIRIZZO-DEDICATO.md](INDIRIZZO-DEDICATO.md)) | Sì, prima di usare dati veri: dati, Face ID e link non seguono il cambio di indirizzo | uso reale |
| D10 | Proteggere il ramo `main` su GitHub | Sì: richiedere la CI verde, è gratuito sui repository pubblici | meno rischio di pubblicare codice rotto |
| D11 | Alzare `min_protocol` a 3, poi `LEGACY_BLOB_WRITE = false` | Sì, ma solo quando tutti i dispositivi sono aggiornati ([PROTOCOLLO-SYNC.md](PROTOCOLLO-SYNC.md)) | fine della doppia scrittura dei file |
| D12 | Attivare la notifica del mattino ad app chiusa | Dopo D5: servono 0005 e 0006, chiavi VAPID e la funzione `giornale-mattino` | notifiche su iPhone |
| D13 | Consigliare il blocco all'apertura al primo avvio | Sì, come suggerimento: oggi è spento | protezione se si perde il telefono |
| D14 | Repository pubblico o privato | Decidere prima della commercializzazione. Con il piano gratuito GitHub Pages richiede il repository pubblico, quindi va con D9 | prodotto commerciale |

## 2. Lavoro tecnico pronto, senza decisioni

| Attività | Dipende da | Note |
| --- | --- | --- |
| Documenti di Lavoro: avvisare se lo stesso documento è cambiato altrove | PR 69 | manca solo in `DocSheet` di `src/pages/Work.tsx` |
| Riepilogo AI riscritto dal PC dopo un ricollegamento: falso conflitto | PR 69 | collegamento MCP |
| Seduta In poltrona rimasta sul dispositivo dopo "vince il cloud" | PR 68 | cifrata e nascosta, di un paziente che non c'è più |
| Prove automatiche di blocco, Face ID e sincronizzazione su WebKit | nessuna | oggi solo Chromium |
| Lista "Richiami" a gruppi | Codex | con 2.000 pazienti si apre in 4-5 secondi; tocca il layout |

## 3. Prove su dispositivi veri

Unico elenco. Usare **solo pazienti inventati**. Ogni prova può essere fatta da sola, tranne la prima.

### Prima di tutto: il backup

1. Su ogni dispositivo con dati: Impostazioni, "Fai il backup adesso", salva il file `.agenda` fuori dal telefono. Farlo **prima di accettare l'aggiornamento** (è l'unica copia sicura se qualcosa va storto) e di nuovo prima della PR 68.
2. Apri https://gekam27.github.io/Agenda-Igenista/ e aggiorna l'app su iPhone e MacBook (il sito pubblicato non è mai stato aperto durante la revisione). I dati devono esserci tutti e la sincronizzazione deve finire senza errori.

### iPhone da solo

3. App dalla schermata Home in modalità aereo: si apre e mostra la giornata.
4. Nuovo appuntamento e note della visita: la tastiera non copre i pulsanti in basso.
5. Face ID: attivalo, blocca, sblocca. Con il blocco attivo lascia l'app in secondo piano per più di un minuto: si blocca e il testo della visita non si perde. Nel selettore delle app il contenuto è velato.
6. In poltrona: "Scrivi" e "Detta" aprono la tastiera al primo tocco; prova il microfono della tastiera, "Tieni premuto per dettare" anche con i guanti, una chiamata durante la dettatura, lo schermo spento a metà frase.
7. In poltrona: rivedi e approva la nota. Un appunto "Solo personale" non deve comparire nella nota né nei documenti.
8. Richiami: messaggio WhatsApp e chiamata verso numeri tuoi, anche un fisso con il prefisso separato.
9. Notifiche del mattino, della sera e della domenica con l'app installata: senza nomi di pazienti.
10. Foto: una HEIC dalla libreria e una scattata sul momento, dritte e leggibili. Poi dieci insieme.
11. Lavoro: allega un PDF e una foto in Documenti e riaprili.
12. VoiceOver: apri e chiudi un foglio, leggi un avviso e il sondaggio.
13. Backup con molte foto e un link della scheda, dal foglio di condivisione di iOS, salvando il backup in File; poi scegli un `.agenda` da iCloud Drive.

### iPhone e MacBook insieme

14. Stesso appuntamento aperto su entrambi, cambia lo stesso campo: compare l'avviso con l'altro valore. Ripeti con una scheda paziente, su campi diversi: restano entrambe le modifiche.
15. Due modifiche alla stessa visita in modalità aereo, poi torna la rete: "Da rivedere" mostra le due versioni.
16. Manda un link della scheda, metti l'iPhone in modalità aereo, revoca il consenso alla condivisione, torna in rete: il link non si apre più. Ripeti eliminando il paziente con un link attivo.
17. Elimina un paziente con sedute fatte: i compensi in Lavoro non cambiano su nessuno dei due.
18. Ripristina un backup con la sincronizzazione attiva, poi prova "Annulla un ripristino" nelle Impostazioni.
19. Modalità aereo durante l'invio di una foto; poi riapri dopo più di un'ora con rete debole.

### MacBook da solo

20. Safari: scrivi un mese a mano in Lavoro ("11/2026").
21. Collegamento alla propria AI in Claude Desktop ([../mcp/LEGGIMI.md](../mcp/LEGGIMI.md)): nessun nome di paziente deve arrivare all'AI.

### Solo dopo altre approvazioni

22. Dopo la PR 68: detta sull'iPhone senza approvare e approva sul Mac; appunti su entrambi in modalità aereo, poi rete; aggiorna l'app con una seduta non finita.
23. Dopo D7: trasferimento con QR, passi in `in-poltrona/FASE4-QA.md` (PR 52).
24. Dopo D6: Security Advisor di Supabase senza errori, poi accesso, sincronizzazione e un link dal telefono. Nel pannello: iscrizioni chiuse e TOTP attivo.
25. Dopo D12: la notifica del mattino arriva una sola volta con l'app chiusa.

Quando capita un telefono Android: dettatura, WhatsApp e installazione non sono mai stati provati lì.
Origine e dettagli delle prove: i paragrafi "da provare" dei documenti di ogni area.

## 4. Prima di aprire le registrazioni

Requisiti, non sviluppi in corso.

- Indirizzi delle notifiche push accettati solo da Apple, Google, Mozilla e Microsoft (migrazione SQL e controllo nella funzione).
- D6 e D9 fatte; una copia di sicurezza del database, che il piano gratuito non offre (e si sospende dopo una settimana senza uso).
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
