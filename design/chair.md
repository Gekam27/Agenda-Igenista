# In poltrona · diario di seduta

[Inizia una seduta](http://127.0.0.1:5184/?poltrona=p0) · [Cinque appunti già raccolti](http://127.0.0.1:5184/?poltrona=p0&esempio) · [Tema scuro](http://127.0.0.1:5184/?poltrona=p0&esempio&theme=dark) · [Modulo precedente](http://127.0.0.1:5184/?pazienti&card=1&legacyChair)

**Proposta da revisionare.** Il laboratorio usa dati di fantasia. Non inserire dati reali. Funzionano le interazioni, il riordino per regole di esempio e la memoria temporanea nella stessa pagina. Nessun microfono, foto reale, modello AI, servizio di persistenza, invio, lettura o scrittura degli appunti di sistema. Ricaricando si perde lo stato. Nulla viene scritto in cartella né nel calendario.

## Un percorso da provare

1. Aprire [Oggi C](http://127.0.0.1:5184/?oggi=c), [Agenda](http://127.0.0.1:5184/?agenda) o la [cartella](http://127.0.0.1:5184/?pazienti&card=1). Scegliere Marta Bellini del 05/03/1988, seduta del 16 dicembre 2026 alle 10:45 a Porta Venezia. Controllare l’allergia e l’indicazione precedente. Gli esempi iniziali coincidono. Modifiche successive in altre pagine del laboratorio non sono sincronizzate.
2. Premere **Detta**, attendere la frase simulata e premere **Ferma**. Ripetere per cinque frammenti, oppure caricare l’esempio a diario vuoto. La simulazione mostra parole progressive, pausa voce e arresto. Interrompere prima del termine produce un frammento segnalato. Dopo 15 secondi o nascondendo la pagina la dettatura passa in pausa. Nessun ascolto continuo. Scrivi permette l’intero percorso manuale. Un tocco sull’appunto riapre il testo. Annulla agisce sul più recente e permette di ripristinarlo.
3. Provare gli indici, anche zero, un sito di sondaggio o una prestazione effettivamente svolta. L’ultima misura e la prestazione prevista rimangono riferimenti. Il promemoria interno ha una categoria separata. Il pulsante + su telefono e tablet raccoglie gli altri strumenti. In Opzioni provare il timer, la rete assente, il rumore, il microfono indisponibile, il dente incerto o un valore diverso. Alt/Option + D, N e R attivano dettatura, scrittura e misure fuori dai campi. Le frasi personalizzate valgono nella pagina e devono essere prive di elementi personali.
4. **Rivedi → Riordina con AI simulata** oppure **Procedi manualmente**. La versione simulata cambia ordine, punteggiatura e due stringhe prestabilite. Il testo libero non viene interpretato. La selezione manuale conserva ordine e parole. In entrambe confrontare gli originali numerati, correggere ed escludere. Ogni ambiguità segnalata richiede verifica oppure esclusione. Per la frase sullo scovolino scegliere la fonte. Solo per questo esempio supporre che l’operatore abbia chiarito che lo ha riferito la paziente.
5. Approvare la bozza, scegliere le voci e approvare il testo destinato allo studio. Modificandolo decade l’approvazione. I cinque risultati hanno selezioni e approvazioni distinte. Cambiare la selezione rigenera quel testo. Tornando a modificare le fonti della bozza si azzerano le versioni derivate. Il ritorno al diario richiede conferma.
6. **Trasferisci al PC → Simula scansione → Conferma postazione → Invia nota → Simula copia**. Controllare il contenuto ricevuto e la cartella di destinazione. Provare anche Turno, Cambia paziente, conferma di fine seduta e seconda persona. Nel turno già associato si riparte dalla postazione bloccata. La [scheda tecnica](chair-transfer.md) descrive condizioni e limiti della simulazione.

## Esempio verificato

| Origine | Trattamento della frase |
| --- | --- |
| 1 · Sensibilità al freddo settore inferiore. | Punteggiatura, senza diagnosi o causa dedotta. |
| 2 · Ricordarsi di controllare il 36. | Elemento da monitorare. Non risulta già eseguito. |
| 3 · Non utilizza lo scovolino. | Negazione mantenuta. Fonte assegnata dall’operatore durante la prova. |
| 4 · Indice di placca diciotto per cento. | Resa numerica equivalente, confrontabile con l’originale. |
| 5 · Richiamo tra quattro mesi. | Aprile 2027 come proposta per questo esempio datato. Nessuna prenotazione. |

Testo finale preparato per lo studio nel percorso provato.

> Osservazioni — Sensibilità al freddo, settore inferiore.
>
> Riferito dal paziente — Non utilizza lo scovolino.
>
> Indici e misure — Indice di placca: 18%.
>
> Da monitorare — Ricordarsi di controllare il 36.
>
> Richiamo — Richiamo tra quattro mesi.

Nessuna prestazione viene dichiarata eseguita per il solo fatto che era in agenda. Per il promemoria si può selezionare la seconda frase. Il riepilogo paziente parte vuoto e ammette, per scelta prudenziale, prestazioni effettuate, indicazioni fornite e richiamo. Per esempio selezionare la quinta frase, riscriverla come «Il richiamo è previsto tra quattro mesi» e approvare. L’anteprima nasconde cartella e note interne. Per la stampa viene preparata una versione separata. Il laboratorio non invia nulla alla stampante.

## Confronto e motivazioni

Nel modulo precedente del laboratorio il campo note inizia a circa 506 px su 844. Tre selettori e la data precedono la scrittura. Il pulsante principale conclude la seduta. Nel diario l’azione primaria resta nella stessa posizione per avvio e arresto. L’identità, la nascita, lo studio e gli avvisi rimangono visibili mentre scorrono gli appunti. Il margine orario riprende Agenda. Gli avvisi di trascrizione hanno una gerarchia diversa dall’allergia.

Sul telefono Storico apre il dettaglio precedente e il diario lascia spazio al pollice. Sul tablet verticale lo storico resta a fianco. Sul tablet orizzontale e sul computer compare anche la colonna degli strumenti. Durante la revisione il confronto affiancato diventa una coppia originale e bozza per ogni frammento sul telefono. Il confronto visivo nello ZIP riguarda il modulo precedente di Pazienti, mentre l’analisi dell’attuale implementazione Alba deriva dal codice.

| Critica indipendente | Modifica o decisione |
| --- | --- |
| [Flusso clinico e prodotto](chair-workflow.md) | Identità per ID, conferma fra più appuntamenti, separazione tra previsione e attività, ritorno esplicito alla bozza. Da validare lo scorrimento che precede l’ingresso su Oggi mobile. |
| [Voce e interazioni, dieci riferimenti](chair-voice.md) | Nessuna attribuzione automatica alla paziente della frase ambigua. Trasferimento bloccato nella simulazione offline. Verificare che un’esclusione parziale non spezzi una frase. |
| [Direzione visiva e critica dei render](chair-critique.md) | Tolta la duplicazione della visita precedente sui formati ampi, riposizionato l’annullamento con l’orario, riservato spazio a Includi, reso visibile il comando finale sul telefono. |

## Quante azioni richiede

Un’azione indica l’attivazione di un controllo o una scelta di valore. Lettura, dettatura, battute, scorrimento, apertura della pagina sul PC e incolla effettivo restano fuori dal conteggio.

| Percorso | Azioni osservate |
| --- | --- |
| Entrare da Oggi o dalla cartella con un solo appuntamento | 1 dalla schermata pertinente. Da Agenda 2 includendo la selezione. |
| Registrare un frammento completo | 2, avvio e arresto. Pausa e ripresa aggiungono 2. |
| Scrivere un’osservazione predefinita come categoria | 2 comandi più digitazione. Frase rapida già visibile su desktop 1. |
| Diario di cinque appunti → nota approvata | 6 azioni contate nel browser, incluse scelta della fonte e verifica. |
| Nota approvata → copia simulata | 5 azioni contate nel browser, di cui 4 dopo l’apertura. Chiusura immediata facoltativa aggiunge 1. |
| Secondo invio in turno già associato | 3 dalla postazione bloccata fino alla copia, oltre all’apertura. |

L’azione più plausibile da ridurre è la scelta ripetuta del metodo di revisione, ricordando una preferenza solo dopo averne verificato la comprensibilità. Mantenere la verifica di identità, destinazione e contenuto. Provare separatamente un pedale o un comando intenzionale equivalente alla scorciatoia. I comandi vocali per agire sui dati restano ipotesi distinte dalla dettatura.

## Verifica e limiti

Con il laboratorio avviato tramite `npm run design:dev` eseguire `node design/visual/chair-access.mjs`, `node design/visual/chair-flows.mjs` e `node design/visual/chair.mjs`. Per ripetere sulla build usare `npm run design:build`, `npm run design:preview` e `LAB_URL=http://127.0.0.1:5185` per ciascuna prova. Chrome su macOS. Le acquisizioni sono candidate per la revisione in `design-artifacts/chair`. Nessuna baseline aggiornata.

- Verificati 12 ingressi su telefono e desktop, con omonime, allergia, nascita e anamnesi mancanti, assenza di appuntamento e selezione fra due prenotazioni. Controllati pausa, uscita con bozza, rientro, modifica di una frase e isolamento di tre schede.
- Verificati rumore, microfono indisponibile, numero FDI ambiguo, valori di placca discordanti, percorso manuale offline, zero, sondaggio singolo, separazione di promemoria e anteprima paziente, modifica dopo approvazione, sei errori di trasferimento, cambio di paziente in turno e revoca.
- Acquisite sette viste in chiaro e scuro a 390 × 844, 820 × 1180, 1180 × 820 e 1440 × 960. Nessun debordamento orizzontale nei contenitori controllati. Verificati caricamento del carattere e corrispondenza tra testo approvato e contenuto simulato sul PC.
- Il rilevamento dei conflitti copre esempi di placca, sanguinamento, richiamo, ripetizioni e incertezze. Non certifica la correttezza semantica. Il sondaggio copre l’inserimento di un sito per volta, gli allegati sono illustrazioni e il mese del richiamo è esemplificato solo per la frase e data campione. Il testo libero richiede sempre controllo umano.
- La bozza comprende appunti inseriti, non parole ancora provvisorie, campi aperti o versioni della revisione. Nessun recupero dopo ricarica. Il cambio di paziente nel turno azzera la nota visualizzata, non può eliminare copie esterne. Da verificare ripresa dopo arresto, guanti, igiene, rumore, dispositivi fisici, tecnologie assistive e tempi con professionisti reali.
