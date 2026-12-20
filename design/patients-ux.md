# Pazienti · architettura delle informazioni

Ipotesi di lavoro per la revisione, ricavate dai percorsi di `origin/main` a `aadc274`. Non sono state condotte interviste né prove con pazienti o professionisti. Ogni esempio usa dati inventati.

## Prima della seduta

**Sto aprendo la cartella giusta?** In `src/pages/Patients.tsx` Alba offre ricerca per nome, cognome, anno e telefono, filtro per studio e avviso sui possibili duplicati in creazione. Mantenere la data completa accanto al nome, anche nella ricerca. Un paziente può frequentare più studi. Il colore dello studio e le iniziali non identificano la persona. Se due persone condividono nome e anno, confrontare giorno, mese e studio. Se anche questi coincidono, consentire una verifica dei recapiti nell’anagrafica prima di avviare operazioni. Evitare di esporre telefono e codice fiscale a tutta larghezza nell’elenco.

**Qual è il contesto di oggi?** Alba colloca in alto i riferimenti e mostra fino a tre appuntamenti futuri. L’ultima visita può scendere oltre la prima schermata. Proposta per la prima lettura della cartella, in ordine di priorità.

1. Nome, data di nascita e studi. In assenza di data, esplicitare la lacuna.
2. Avvertenze pertinenti riportate con testo e segnale grafico. Evitare il rosso per una semplice informazione mancante. Un campo vuoto non garantisce assenza di allergie.
3. Prossima seduta con data, ora, studio e prestazione. Distinguere il mese di richiamo da una prenotazione effettiva.
4. Ultima visita con data, note e indicazioni per la prossima volta. Conservare il riferimento alla visita di origine per evitare che un vecchio promemoria sembri appena inserito.

## Durante e dopo la seduta

| Domanda | Esistente | Proposta da valutare |
| --- | --- | --- |
| Come entro in poltrona? | `Chair.tsx` accetta un appuntamento o una visita senza appuntamento. `PatientCard.tsx` offre Nuova visita. | Collegamento diretto dalla cartella. Specificare la seduta associata o l’assenza di appuntamento. Con più prenotazioni lasciare una scelta esplicita. |
| Cosa è cambiato? | Storico iniziale di quattro visite, accesso al resto, note, indici, sondaggio e indicazioni successive. | Usare la data nel margine, un riassunto leggibile e l’apertura del dettaglio. Tenere distinte le misure mancanti e i valori pari a zero. |
| Dove trovo una foto? | Foto profilo, intraorali, radiografie e documenti immagine. | Filtrare per categoria, ordinare per data, aprire un elemento alla volta. Esplicitare il tipo anche se manca la miniatura. |
| Cosa posso mostrare? | `PatientView.tsx` separa progressi, indici e prossima data dalla cartella operativa. | Mostra deve occupare l’intera superficie. Escludere elenco di altre persone, note, contatti, anamnesi, allegati e comandi di amministrazione. Condividi e Mostra hanno effetti diversi. |
| Cosa resta da fare? | La scheda include appuntamenti futuri e assenze. Visite e appuntamenti hanno cicli distinti. | Affiancare la cronologia degli appuntamenti, compresi annullamenti e assenze, senza trasformarli in visite cliniche. Rendere raggiungibili consenso, condivisione e dati anagrafici senza sottrarre spazio alla lettura quotidiana. |

## Dispositivi e criteri di prova

- **Telefono.** Una superficie alla volta. Aprire una persona dalla ricerca, leggere l’avvertenza ed entrare nella seduta senza navigare tra più schede. Tornare all’elenco controllando posizione e filtro.
- **Tablet.** Privilegiare la lettura delle note e delle immagini. Il cambio di orientamento deve mantenere la persona selezionata. Prima di mostrare lo schermo verificare che la lista sia completamente nascosta.
- **Desktop.** Consentire di passare tra i risultati senza ripetere la ricerca. Separare le azioni frequenti da quelle distruttive. Un filtro senza risultati non deve lasciare una cartella precedente azionabile per errore.

### Protocollo per la prossima revisione

1. Cercare due omonimi e leggere ad alta voce la data e lo studio del profilo scelto prima di aprirlo. Ripetere con la tastiera.
2. Aprire un profilo incompleto. Verificare che un dato omesso non venga rappresentato come una risposta negativa o come uno zero.
3. In una cartella con dodici visite recuperare la nota più recente e una visita più vecchia, quindi cercare un documento tra molti allegati.
4. Aprire la vista per la persona assistita. Chiuderla e controllare che identità, storico e selezione siano ancora coerenti.
5. Confrontare da agenda, elenco e poltrona il paziente associato alla seduta. Questa verifica tra aree richiede una futura integrazione. Le anteprime del laboratorio non provano il corretto salvataggio, la sincronizzazione o il consenso.

## Confronto di partenza con Alba

Acquisizioni in Chrome su macOS, tema chiaro, in `design-artifacts/patients/alba/{mobile,desktop}-{list,card}.png`. Le pagine originali, i componenti, gli stili e la barra inferiore di `aadc274` sono stati montati in un ambiente temporaneo isolato con navigazione in memoria, dati di fantasia condivisi con il laboratorio e richieste esterne bloccate. Data fissata al 16 dicembre 2026 alle 10:15. Nessuna immagine di pazienti. Sono state verificate le prime schermate, senza scorrimento.

- A 390 × 844 i due risultati Bellini Marta si distinguono per età, anno e studio. Il nome lungo della sesta persona viene troncato. L’avvertenza e il prossimo appuntamento della cartella campione sono visibili, ma la nota più recente resta fuori dalla schermata.
- A 1440 × 960 Alba usa una colonna centrale larga 720 px per risultati e dettaglio in pagine successive. L’ultima nota appare vicino al bordo inferiore dopo recapiti, appuntamento ed esportazione AI. Per verificare un altro risultato occorre tornare all’elenco.
