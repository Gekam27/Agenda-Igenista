# Agenda · inventario funzionale di Alba

Riferimento in sola lettura su `origin/main` al commit `0395146`. L’inventario descrive il comportamento esistente da preservare nella futura implementazione. Le sorgenti indicate sono relative alla radice di quella revisione.

## Consultazione

| Azione | Comportamento attuale |
| --- | --- |
| Aprire Agenda | `src/App.tsx` e `src/pages/Agenda.tsx` espongono `/agenda`. I parametri `date`, `view`, `studio` selezionano data, vista e filtro. I valori iniziali sono oggi, settimana e tutti gli studi. Le modifiche sostituiscono la voce corrente della cronologia e mantengono gli altri parametri. |
| Spostarsi nel tempo | Precedente e successivo avanzano di sette giorni o di uno secondo la vista. Oggi ripristina la data corrente. La settimana parte dal lunedì della data selezionata. |
| Filtrare | Con più studi si sceglie Tutti oppure un singolo studio. La lettura include gli estremi del periodo ed è ordinata per data e ora in `src/data/dexieStore.ts`. Badge con numero o iniziale e colore personalizzabile in `src/ui/studio.tsx`. |
| Leggere la settimana | Una scheda per giorno riepiloga gli studi con appuntamenti, il numero di appuntamenti non annullati, il primo inizio e la fine più tarda. Il conteggio indicato come pazienti include anche assenze e sedute fatte. Senza appuntamenti compaiono gli studi fissi pertinenti o la dicitura Libero. La domenica vuota senza studio fisso viene omessa. Oggi ha bordo e testo dedicati. |
| Aprire una scheda settimanale | Il collegamento `/giorno/:date` porta alla pagina Oggi della data scelta. Il filtro studio non viene passato. La vista Giorno interna ad Agenda è distinta. |
| Leggere il giorno | Elenco con ora di inizio e fine, avatar e nome, studio, tipo di seduta anche se archiviato, stato testuale se diverso da previsto. Gli annullati rimangono visibili attenuati. Una giornata senza righe mostra un messaggio datato. La riga apre `/appuntamento/:id`. |
| Aggiungere | Entrambe le viste offrono `/appuntamento/nuovo` con la data selezionata e, quando presente, lo studio filtrato. |

Le viste esistenti sono Settimana e Giorno. Una griglia oraria, il dettaglio contestuale e la creazione da una fascia libera costituiscono cambiamenti di interazione rispetto ad Alba. La pagina Agenda non espone direttamente le note cliniche.

## Creazione e modifica

Percorso di riferimento in `src/pages/AppointmentForm.tsx`.

- **Ingresso.** Caricamento iniziale, ritorno indietro e collegamento alla configurazione se manca uno studio o un tipo di seduta. In modifica si carica il record. In creazione si accettano i parametri `date`, `time`, `studio`, `patient`. In assenza di indicazioni valgono oggi, le 09:00, il primo studio fisso per la data oppure il primo disponibile, il primo tipo di seduta e la sua durata, con ripiego a 45 minuti. Lo stato iniziale è previsto.
- **Identità.** Ricerca per nome, cognome o anno con otto risultati al massimo, avatar, data di nascita se disponibile, studi associati anche archiviati, stato senza risultati. Si può cambiare paziente oppure crearne uno con ritorno alla creazione di un appuntamento conservando giorno, ora e studio.
- **Studio.** Le opzioni segnalano i giorni fissi. Cambiando data in creazione viene preselezionato lo studio fisso se è unico. In modifica la scelta rimane invariata. Un giorno fisso è un suggerimento, non un vincolo di apertura.
- **Tempo.** Giorno e ora obbligatori, passo di cinque minuti, durata da 5 a 480 minuti a intervalli di cinque. Cambiare trattamento ne ripristina la durata predefinita. Il modulo mostra la fine calcolata e accetta note facoltative.
- **Conflitti.** L’avviso mostra orari e durate senza bloccare il salvataggio. La verifica considera tutta la giornata, anche gli altri studi. Esclude il record stesso e gli appuntamenti annullati. Due intervalli contigui sono compatibili. Riferimento in `src/domain/patients.ts`, funzioni `findOverlaps` e `studiosForDate`.
- **Date.** `src/domain/dates.ts` usa data civile locale ISO, ore e minuti a 24 ore, etichette italiane e calcolo dell’ora finale modulo 24 ore. La ricerca di sovrapposizioni resta circoscritta alla stessa data.
- **Salvataggio.** Sono necessari paziente, studio e tipo di seduta. Il modulo mostra gli errori e disabilita l’invio in corso. L’app salva l’appuntamento, associa al paziente lo studio se manca, mostra la conferma e apre `/giorno/:date` sulla data salvata.

## Stato e operazioni distruttive

In modifica si può scegliere Previsto, Fatto, Annullato o Non presentato. Riferimenti in `src/data/types.ts` e `src/ui/format.ts`. L’eliminazione definitiva è un comando separato con conferma esplicita, suggerimento di usare Annullato per conservare lo storico e ritorno alla pagina precedente.

Anche `src/pages/Oggi.tsx` permette di aprire la scheda paziente, entrare in poltrona, scrivere note, spostare o modificare la seduta, segnare un’assenza, ripristinare Previsto e annullare. In `src/pages/VisitForm.tsx` il salvataggio della visita collegata tramite `appt` contrassegna l’appuntamento come fatto. Questi collegamenti incidono sullo stato che si ritrova in Agenda.

## Confronto visivo di partenza

Quattro schermate di Chrome in tema chiaro in `design-artifacts/agenda/alba/{mobile,desktop}-{week,day}.png`. La pagina Agenda originale, gli stili e la barra di navigazione della revisione indicata sono stati montati in un ambiente temporaneo con router in memoria, archivio simulato e richieste esterne bloccate. Dati di fantasia del 16 dicembre 2026, ore 10:15 di Roma. Il badge di Brera mostra B, come previsto in Alba per il colore personalizzato.

- **390 × 844.** La settimana mostra sei righe e il pulsante di aggiunta è parzialmente coperto dalla navigazione prima dello scorrimento. Nel giorno, le etichette delle prestazioni possono lasciare visibile una sola lettera del nome o nasconderlo del tutto. Anche lo stato può essere tagliato.
- **1440 × 960.** L’elenco largo 720 px lascia grandi margini. I riepiloghi settimanali permettono di contare le sedute ma non di situare gli intervalli liberi o le sovrapposizioni. Nel giorno si leggono nomi e stati. Le otto righe di mercoledì comprendono un annullamento, che spiega il conteggio di sette nel riepilogo.
