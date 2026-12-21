# In poltrona · flusso di lavoro e critica indipendente

Analisi del codice di Alba a `origin/main` `aadc274`, dell’[inventario Pazienti](patients-audit.md) e della simulazione precedente in `design/playground/patients/Tools.tsx`. Le osservazioni sui gesti di lavoro sono ipotesi da verificare. Non sono state condotte interviste, registrazioni o prove cliniche.

## Cosa esiste e cosa cambia

| Momento | Evidenza verificata nel codice di Alba | Scelta per il laboratorio |
| --- | --- | --- |
| Ingresso | `src/pages/Oggi.tsx` porta in poltrona con ID di paziente e appuntamento. `Chair.tsx` cerca la visita dell’appuntamento o la visita indicata. Senza appuntamento usa il primo studio associato. | Aggiungere accesso dall’appuntamento di oggi in Agenda e dalla cartella. Mantenere identità, data di nascita, sede e orario visibili. Il nome non è una chiave. Non scegliere in silenzio tra più studi. |
| Orientamento | `Chair.tsx` mostra età, ora e prestazione, allergie e anamnesi, nota, indicazioni e sondaggio precedenti. Richiede lo schermo attivo se supportato. | Separare visivamente il passato dalla rilevazione di oggi. Un indice precedente non deve diventare il valore odierno. Un dato assente resta tale. |
| Annotazione | Note e sondaggio sono pannelli alternativi. Esistono dettatura con testo provvisorio, modifica manuale, riordino, frasi modificabili, indici a passi di cinque, promemoria. `src/ui/useDictation.ts` privilegia il riconoscimento sul dispositivo con alternativa online esplicita per Safari. | Tracciare ogni frammento singolarmente. Rileggere, correggere e annullare una frase senza rimettere mano all’intero testo. Non dedurre un dente da una frase incerta. |
| Interruzioni | La coda di salvataggio aspetta 1,5 s dall’ultima modifica. In uscita e quando la pagina viene nascosta il codice tenta il salvataggio. Conclusione e uscita sono distinte. Solo la conclusione aggiorna lo stato dell’appuntamento associato. | Separare pausa, uscita e approvazione. Un’indicazione di bozza nel laboratorio rappresenta dati in memoria. Non attesta recupero dopo un arresto o sincronizzazione sul server. |
| Consegna | La precedente esplorazione Pazienti aveva un modulo unico, con note, due frasi, indici, sondaggio parziale e un pulsante finale. Nessuna procedura autonoma di consegna al PC. | Dalla stessa raccolta passare a una revisione verificabile. Approvare il testo, poi scegliere lo scopo e la destinazione. Una nota approvata non autorizza automaticamente un invio o la conservazione personale. |

## Cosa verificare nello studio

1. **Prima**. Chiedere di distinguere due omonime, poi di cambiare sede. Verificare su quale elemento si posa lo sguardo prima di annotare. Mostrare data intera, studio e prestazione anche quando si ritorna da un’interruzione. Se manca la nascita, non sostituirla con un’età presunta. Valutare se il dato mancante impedisca un’identificazione certa.
2. **Durante**. Con guanti, mani occupate e schermo distante, un comando che richiede precisione o pressione prolungata può risultare costoso. Provare una mano, tablet su supporto e tastiera. Confrontare due tocchi per frammento con un pedale esplicitamente attivato. Il pedale resta un’ipotesi. Concordare collocazione, protezione e gestione del dispositivo con lo studio prima di qualsiasi prova sul campo. Misurare i contatti necessari, senza presumere che meno tocchi garantiscano l’igiene.
3. **Rumore e interruzioni**. Presentare una frase troncata, una negazione e due numeri discordanti. Chiedere di correggere una sola voce e riprendere dopo una telefonata simulata. Annotare se si distingue ascolto, pausa e testo ancora provvisorio. Non riattivare l’ascolto al ritorno. Mai inviare l’audio a un servizio alternativo in automatico. In assenza di rete mantenere sempre disponibile il percorso manuale.
4. **Dopo**. Consegnare un promemoria privato e una frase comprensibile per il paziente, poi chiedere di preparare la nota per il gestionale. Verificare il contenuto sul PC prima della copia. Provare un secondo paziente senza lasciare aperto il precedente. Separare tempo per rivedere la nota, tempo di abbinamento e tempo di riutilizzo. I dieci secondi sono un obiettivo per il solo trasferimento, da misurare sul campo.
5. **Fine turno**. Revocare la postazione dallo smartphone e controllare il comportamento al ritorno della rete. Un browser non controlla gli appunti già copiati o le copie fatte dal gestionale. Prevedere anche studio cartaceo o postazione che vieta la copia.

Registrare per ciascuna prova numero di tocchi, passaggi tra dispositivi, tempo fino alla prima nota, richieste di assistenza e correzioni. Un invio alla destinazione sbagliata, un’identità errata o una negazione persa sono errori bloccanti anche se il flusso risulta veloce.

## Critica di prodotto

- L’azione più preziosa è poter interrompere il lavoro e ritrovare il contesto corretto. La bozza va legata a persona, appuntamento o seduta libera e studio. Usare il solo ID della persona è insufficiente con due visite nella stessa giornata. Al cambio di persona devono decadere anche registrazione, trascrizioni tardive, selezione del testo, conferme e postazione destinataria già scelta.
- La sequenza «approva, seleziona, conferma» ha senso solo quando ogni gesto risponde a una diversa decisione. Evitare di richiedere nuovamente il trattamento già noto. La prestazione prevista non prova l’esecuzione. Rifiutare contraddizioni senza bloccare la possibilità di completare manualmente.
- La postazione di turno riduce le scansioni ma rende più facile confondere candidati consecutivi. Mostrare il nome della postazione e la destinazione in ogni invio. L’assenza di archivi sul PC simulato non dimostra l’assenza di copie residue.
- Prima della produzione restano da verificare precisione dei termini in italiano, rumore, introduzione di errori nella riorganizzazione, perdita di connessione durante una consegna, protezione dei dati e autorizzazioni per ciascuno studio. La prova non misura accuratezza vocale, durata reale o sicurezza.

## Traccia di verifica dell’ingresso

Il giorno di prova è il 16 dicembre 2026. Oggi C e Agenda ricavano la sequenza dal calendario fittizio. Aprire Marta Bellini delle 10:45 da Oggi, dallo stesso appuntamento in Agenda e dalla cartella del 05/03/1988. Attesi Porta Venezia, mantenimento parodontale, lattice, 18% e 9% come misure precedenti. L’omonima del 18/11/1994 è di Brera. Luca Conti ha dati mancanti. Il confronto storico A/B/C e i test dei moduli precedenti mantengono il proprio copione tramite `legacyChair`.

Le pagine del laboratorio non condividono un archivio. Il contesto è passato nello stesso documento al momento del clic. Un cambio di pagina non sincronizza modifiche, annotazioni o appuntamenti fra le simulazioni. I campioni di carico dell’Agenda restano separati.

### Esito delle prove di accesso

In Chrome a 390 × 844 chiaro e 1440 × 960 scuro, verificate sei aperture per formato. Per Marta del 1988, identificativi `p0` e `next` coincidenti dai tre ingressi. Per Marta del 1994, `p1` senza appuntamento da Brera. Per Luca, `p3`, nascita assente e prenotazione `2-5` alle 14:30. Aggiungendo una seconda prenotazione a Marta delle 16:00 la cartella richiede la scelta. Il test ha verificato l’ora e la distinzione dall’ID della prima prenotazione.

Dalla cartella aperta con un appuntamento occorre un tocco, con due appuntamenti ne occorrono due. Partendo dall’Agenda servono selezione e ingresso. Su Oggi desktop basta un clic per la prossima seduta. Su telefono, con due righe precedenti, occorre anche scorrere fino al comando. L’eventuale accesso fisso in Oggi merita una prova specifica, fuori dal perimetro di questa esplorazione. Misure sui soli ingressi con dati di fantasia, senza includere identificazione, ricerca o revisione.
