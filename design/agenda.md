# Agenda · Nordic Clinical

[Apri la settimana](http://127.0.0.1:5184/?agenda) · [Giorno](http://127.0.0.1:5184/?agenda&view=giorno) · [Inventario di Alba](agenda-audit.md)

La prova riguarda soltanto Agenda e il modulo appuntamenti. Il riferimento è `origin/main` a `0395146`. Lunedì 14 – domenica 20 dicembre 2026, orologio fermo a mercoledì alle 10:15. Trenta appuntamenti inventati su due studi, compresi due omonimi, due avvertenze, un’assenza, un annullamento e una sovrapposizione.

## Come provarla

Dalla radice del progetto avvia `npm run design:dev` e apri il collegamento iniziale. Il cambio di tema mantiene il contesto. Ricaricando si perdono le modifiche locali e rimangono i parametri di consultazione.

1. Seleziona il martedì e confronta le 13:30 con le 14:15. Nella griglia il gruppo color ambra apre il giorno. Passa a Brera, poi a tutti gli studi.
2. Torna a oggi. Apri Marta Bellini e verifica la corrispondenza tra nome, data di nascita, avvertenza e studio. Prova la modifica dello stato e l’uscita dalla conferma di eliminazione.
3. Prova Nuovo appuntamento alle 09:00 e cerca Anna Sala. Le date distinguono le due persone. L’avviso di conflitto consente di correggere l’orario o proseguire.
4. Usa Tab e Invio per selezionare una seduta, Esc per chiudere il dettaglio, Alt con le frecce orizzontali per cambiare periodo e Alt+N per aggiungere. Le scorciatoie sono proposte del laboratorio. I controlli nativi trattengono le proprie combinazioni.

## Confronto con la versione corrente

| Ambito | Preservato nella simulazione | Cambiamento proposto |
| --- | --- | --- |
| Settimana | Lunedì come inizio, conteggio senza annullati, intervalli della giornata, studi e giorni fissi, accesso al giorno | Griglia temporale su schermi larghi. Riepilogo espandibile anche sui piccoli. Il fine settimana libero resta raggiungibile. |
| Giorno | Sequenza, orari, stato compresi annullati, studio, tipo di seduta | Il nome ha una riga dedicata. L’orario barrato segnala l’annullamento e il riepilogo ne esplicita il conteggio. Le avvertenze sono accessibili senza leggere le note. |
| Studio | Tutti oppure un solo studio, parametri di data, vista e filtro, destinazione modificabile nel modulo | Il filtro sta nella barra laterale o in un selettore. Il blu e il verde hanno marcatori 1 e B. Se si salva fuori dal filtro il prototipo torna a tutti gli studi. |
| Modulo | Ricerca per nome o anno, scelta e cambio paziente, data, ora, studio suggerito, prestazione, durata, fine, note, conflitto trasversale non bloccante, quattro stati in modifica, conferma separata di eliminazione | Foglio laterale o pagina mobile. Dopo il salvataggio si torna al giorno interno al laboratorio. Il comando Elimina è distinto dal cambio di stato. |
| Navigazione | Precedente, successivo, oggi e cambio scala | Pannello contestuale, accesso da tempo libero con proposta al quarto d’ora, scorciatoie e selezione diretta. Il modulo conserva il passo di cinque minuti. |

**Nuove funzioni di interfaccia sperimentali.** La griglia oraria, il raggruppamento dei conflitti, l’indicatore dell’ora, gli avvisi nella consultazione, le scorciatoie e il dettaglio contestuale sono proposte. Gli intervalli ravvicinati possono condividere uno spazio per restare selezionabili. Solo gli intervalli realmente sovrapposti ricevono la dicitura specifica. La fascia iniziale 08–18 si estende per mostrare gli appuntamenti. Uno spazio vuoto indica l’assenza di sedute visibili col filtro attuale. Non certifica la disponibilità dello studio.

## Decisioni per dispositivo

- **390 × 844.** La settimana mostra date e conteggi sopra il giorno. Dettaglio dal basso, modulo a pagina intera e creazione raggiungibile col pollice. La navigazione globale dell’app rimane fuori dalla prova.
- **820 × 1180.** La selezione aggiorna il dettaglio accanto alla lista. La settimana mantiene i sette giorni, senza comprimere i testi in colonne strette.
- **1180 × 820.** Griglia a tutta larghezza con dettaglio temporaneo. Nel giorno torna il pannello affiancato.
- **1440 × 960.** Barra laterale, griglia e pannello persistente. Il pannello cede spazio quando le colonne diventerebbero troppo strette. Le celle indicano la presenza di avvertenze, il dettaglio ne mostra il testo. Evitare note cliniche nelle celle.

## Riferimenti e critica

Le [viste di Fantastical](https://flexibits.com/fantastical/help/calendar-views) hanno guidato la distinzione tra lettura cronologica e distribuzione dei tempi. I [Calendar Sets](https://flexibits.com/fantastical/help/calendar-sets) hanno suggerito di distinguere filtro e assegnazione. [Linear Peek](https://linear.app/changelog/2019-09-23-improved-peek) ha orientato il dettaglio senza perdita del contesto, [Things Today e Upcoming](https://culturedcode.com/things/support/articles/4001304/) il rapporto tra settimana sintetica e lista sul telefono.

In Alba a 390 px i trattamenti comprimono i nomi fino a nasconderli. Il prototipo recupera l’identità su più righe a costo di meno sedute per schermata. A 1440 px Alba occupa una colonna da 720 px. La griglia rende leggibili gli intervalli liberi ma richiede una seconda lettura nel pannello per le note. Dopo la revisione indipendente sono stati corretti il titolo ripetuto, il conteggio degli annullati, gli studi privi di nome e l’indicatore dell’ora sovrapposto alla colonna adiacente.

## Verifiche e limiti

Con il server attivo esegui `node design/visual/agenda.mjs`, oppure usa `LAB_URL=http://127.0.0.1:5185 node design/visual/agenda.mjs` con la build servita da `npm run design:preview`. Gli scatti in `design-artifacts/agenda` sono anteprime. Le quattro immagini di Alba e le tavole comparative sono incluse nel pacchetto della revisione. Chrome su macOS, quattro viewport, due temi. Il test copre dettaglio, modifica e conferma interrotta, salvataggio dello stato, creazione, navigazione, filtro, scorciatoia e larghezza. Le immagini sono state ispezionate dopo le correzioni.

Nessun servizio, dato reale o salvataggio permanente. Non vengono simulati registrazione di un paziente, configurazione iniziale, associazioni persistenti, errori del backend, archivi storici, tutte le destinazioni dell’app o il collegamento alla visita. Il calendario usa il giorno ISO e orari dimostrativi. Restano da validare passaggi di mezzanotte, giornate con molti studi e sedute brevissime, omonimi dello stesso anno, lettore di schermo e tastiere virtuali su dispositivo. Nessun trascinamento, algoritmo di disponibilità o regola di prenotazione aggiuntiva.

## Rifinitura di Agenda · revisione in attesa

[Scenario ordinario](http://127.0.0.1:5184/?agenda) · [Scenario di carico](http://127.0.0.1:5184/?agenda&scenario=dense)

Il riferimento per il prima è il laboratorio al commit `91250bf`. Le tavole confrontano la stessa data, lo stesso tema e gli stessi dati. Le note seguenti aggiornano la descrizione iniziale.

| Intervento | Motivo e verifica |
| --- | --- |
| Data più evidente su desktop, pesi alleggeriti e colonna allineata per studio e stato nelle liste ampie | Il periodo orienta la pianificazione. I nomi restano leggibili senza attribuire la stessa enfasi a ogni metadato. Solo la creazione mantiene il pulsante pieno nella vista desktop. |
| Contorno d’inchiostro e tacca sul bordo della seduta selezionata, focus tratteggiato | La selezione lascia intatti tinta e bordo dello studio. La data corrente ha una sottolineatura. Il numero o l’iniziale identifica lo studio anche senza colore. |
| Agenda mobile con cinque destinazioni e azione di aggiunta da 48 px | La barra passa da 77 a 64 px sul profilo 390 × 844. Il primo appuntamento sale da 376 a 337 px. Le altre destinazioni sono anteprime locali per mantenere lo stato della prova. |
| Prestazione su una riga dedicata, orario finale aggiornato e conflitto con intervalli e studi | Evitare di tagliare il nome della prestazione e chiarire il conflitto prima del salvataggio. I selettori restano nativi. Frecce ed Invio nella ricerca, Esc per tornare dalla conferma di eliminazione. Le transizioni brevi di colore rispettano il movimento ridotto. |
| Scala oraria uniforme adattata alla durata minima | Sei sedute da 15 minuti restano selezionabili singolarmente. La settimana occupa più altezza. Due conflitti distinti, da tre e due appuntamenti, aprono la giornata sul primo elemento coinvolto. Le avvertenze rimangono separate dagli avvisi di orario. |

Il caso di carico è sintetico e volutamente estremo. Ogni studio ha quattro appuntamenti. Il nome lungo e gli omonimi servono per verificare l’identità. Una cella corta può abbreviare il nome, che resta completo nell’etichetta accessibile, nel giorno e nel dettaglio.

Con il laboratorio avviato eseguire `node design/visual/agenda.mjs` e `node design/visual/agenda-dense.mjs`. Quest’ultimo verifica dieci combinazioni nei due temi, compreso 320 × 720, la famiglia effettivamente resa, i bersagli di navigazione, la riduzione del movimento, il passaggio da gruppo a giorno, gli stati da tastiera, la ricerca di omonimi e i cinque filtri. Le prove sono in Chrome su macOS con viewport simulati. Controllo puntuale sui colori calcolati per celle, nomi, indicatori, avvisi, barra e alcune etichette dei moduli. Minimo osservato 5,38 a 1 in chiaro e 7,45 a 1 in scuro. Restano da verificare lettori di schermo, dispositivi reali, zoom del testo e colori personalizzati diversi dai cinque esempi. Nessuna baseline aggiornata.
