# Pazienti e cartella clinica · inventario Alba

Lettura statica di `origin/main` a `aadc274` (PR 39). Percorsi relativi a `src/`. Nessun avvio di Alba o accesso a dati. Questo è il perimetro da preservare nella futura migrazione. Il prototipo usa esempi locali e non sostituisce le funzioni operative elencate qui.

## Entrare, riconoscere e ritrovare

`App.tsx`, `pages/Patients.tsx`, `data/dexieStore.ts`, `data/util.ts`, `domain/patients.ts`, `ui/Avatar.tsx`, `ui/format.ts`

- **/pazienti** elenca le schede attive per cognome e nome, ordinamento italiano. Conteggio, foto o iniziali, cognome e nome, nascita ed età o dato assente, studi associati. Apertura per ID. Azione Nuovo, stati di caricamento, elenco vuoto e ricerca senza risultati.
- Ricerca libera con frammenti normalizzati anche in ordine diverso. Tutti i termini devono trovare riscontro tra nome, cognome, nascita ISO (anche anno), telefono e codice fiscale. Quest’ultimo manca nel suggerimento. L’email è esclusa. Con più studi si sceglie Tutti o uno studio. Un paziente può apparire in più studi. Ricerca e studio restano nell’indirizzo tramite `q` e `studio`.
- **/pazienti/nuovo** e **/pazienti/:id/modifica** condividono nome e cognome obbligatori, data di nascita, telefono, email, codice fiscale in maiuscolo, allergie e testo libero per anamnesi e avvertenze, dentista, ortodontista, selezione multipla studi, intervallo di richiamo personale (3, 4, 6, 9, 12 mesi oppure impostazione generale). Preselezione dello studio passato o dell’unico disponibile. Foto facoltativa alla creazione, sostituibile dalla scheda. In modifica si può archiviare e ripristinare, mantenendo lo storico.
- Dopo l’inserimento di nome e cognome, controllo anche tra gli archiviati, escludendo la scheda corrente. Corrispondenza media per nome e cognome normalizzati, alta anche per data coincidente a parità di nome completo o per codice fiscale uguale. Precedenza alle corrispondenze alte. Foto, nascita, codice fiscale e collegamento alla scheda aiutano a decidere. In creazione occorre confermare «Salva comunque» e la conferma decade se cambiano i dati. In modifica l’avviso lascia procedere. Nessuna fusione automatica.
- Indietro, salvataggio occupato, errore e conferma. Ritorno alla scheda o al percorso `ritorno` con `patient` valorizzato. L’ID e i metadati di creazione e modifica della scheda sono distinti dai dati anagrafici e dalla prima attività clinica.

## Leggere la cartella

`pages/PatientCard.tsx`, `data/types.ts`, `ui/Notes.tsx`, `ui/images.ts`, `domain/perio.ts`. I suffissi seguenti partono da **/pazienti/:id**.

| Area attuale | Informazioni e azioni |
| --- | --- |
| Testata | Caricamento, paziente non trovato, ritorno, Mostra, Modifica. Foto sostituibile, nome completo, nascita, età, codice fiscale, studi anche storici, indicazione di archivio. «Paziente dal» deriva dall’anno più remoto tra visite e appuntamenti fatti. |
| Avvertenze | Allergie e anamnesi evidenziate se presenti. Un campo vuoto non documenta un esito negativo. |
| Riferimenti | Telefono azionabile, dentista, ortodontista e mese di richiamo derivato dall’ultima visita. Email nel modulo. |
| Agenda | Fissa apre `/appuntamento/nuovo?patient=:id`. Fino a tre previsti da oggi compreso, con data, ora, studio e prestazione, apribili in `/appuntamento/:id`. Il confronto per data può includere orari già trascorsi oggi. Date delle mancate presentazioni separate. |
| Sondaggio | Ultima rilevazione strutturata disponibile anche quando l’ultima visita ne è priva. Riepilogo, legenda, profondità e confronto con la precedente rilevazione disponibile. |
| Storico | Nuova visita, prime quattro visite poi espansione e riduzione. Ogni voce apre la modifica. Data, studio e trattamento anche storici, note libere o riordinate, indici di placca e sanguinamento incluso zero, riepilogo parodontale, sondaggio libero e indicazioni per la prossima volta. |
| Galleria | Caricamento multiplo di immagini, miniature, apertura, categoria intraorale/radiografia/documento, didascalia modificabile, salva ed elimina con conferma. La foto profilo corrente resta fuori dalla griglia. Elaborazione locale, lato massimo 1600 e anteprima 320. Il modello ammette un riferimento alla visita, la galleria aggrega per paziente. «Documento» qui è un’immagine. |
| Uscita dei dati | Esporta per AI, stato e data del consenso, accesso alla firma, condivisione e conteggio nel registro, cancellazione definitiva distinta dall’archiviazione. |

## Dall’appuntamento alla seduta

- **Agenda, giorno e Oggi**. `pages/Agenda.tsx`, `pages/Oggi.tsx`, `domain/giornale.ts`, `pages/AppointmentForm.tsx`. Settimana, `/giorno/:date`, dettaglio e modifica. Il selettore mostra fino a otto risultati con nascita e studi. Creazione contestuale del paziente e ritorno con data, ora e studio. Al salvataggio l’associazione con lo studio può essere aggiornata. Oggi collega scheda, preparazione della prestazione e «prossima volta», avvisi, note di visita e In poltrona tramite `?appt=:id`. Distinguere previsto, fatto, annullato e non presentato, inclusi annullamento e ripristino. Una seduta in calendario e una visita documentata sono entità distinte.
- **/visita** e **/visita/:visitId**. `pages/VisitForm.tsx` carica la visita per ID oppure recupera quella dell’appuntamento. Nuova visita con data dell’appuntamento o oggi, studio dell’appuntamento o primo associato e prestazione se disponibile. Precedente visita e ultimo sondaggio antecedenti alla data di riferimento. Data, prestazione e studio, note con riordino, indici opzionali limitati a 0–100, sondaggio testuale e grafico, prossima volta, mese di richiamo libero o scorciatoie 3/4/6/12 mesi. Salvare imposta a fatto l’eventuale appuntamento associato. Eliminazione della visita confermata, senza ripristino esplicito dello stato nel modulo.
- **Rilevazione**. `ui/perio/PerioEditor.tsx`, `ui/perio/PerioChart.tsx`, `domain/perio.ts`. Selezione di dente FDI e sito, sei siti, profondità in mm, sanguinamento al sondaggio, assente, mobilità 0–3. Tastierino, avanzamento automatico, indietro, salto e confronto. Conservare la differenza tra valore zero e sito non misurato.
- **/poltrona**. `pages/Chair.tsx`. Contesto del paziente, età, trattamento, orario, avvertenze, note precedenti e promemoria. Schermo mantenuto attivo se supportato, note e sondaggio, digitazione, riordino, dettatura con testo provvisorio, errori, alternativa da tastiera e scelta esplicita per l’online. Frasi rapide personalizzabili e ripristinabili nelle impostazioni, da tenere prive di dati personali. Indici con passi di cinque, promemoria, salvataggi automatici in sequenza. Senza appuntamento `?visita=:id` permette di riprendere la stessa visita. Distinguere uscita e fine seduta.
- **Richiami e riepilogo**. `pages/Recalls.tsx`, `domain/recalls.ts`, `domain/recallDays.ts`, `pages/Recap.tsx`. Pazienti attivi con visite, filtro studio. Il mese esplicito dell’ultima visita precede intervallo personale, impostazione generale e fallback a sei mesi. Orizzonte fino al mese della data odierna più 28 giorni. Scaduti nei mesi precedenti. Appuntamento previsto da oggi o stato manuale legato a quella scadenza (`recallContact` con stato, data e mese). Suggerimento di disponibilità, prenotazione, segna contattato/prenotato, ripristina, telefono, modifica recapito mancante e messaggio WhatsApp rivedibile con invio esterno. Il riepilogo collega eventi e richiami alla scheda.

## Mostrare, condividere, conservare

- **/vista** in `pages/PatientView.tsx` e `domain/progress.ts`. Vista dedicata al paziente con nome, avatar, rapporto nel tempo, andamento separato dei due indici, messaggi anche in assenza di misure, prossimo appuntamento o richiamo esplicito, Fine. Tenere fuori note, elenco degli altri pazienti e strumenti interni.
- **/consenso** in `pages/ConsentPage.tsx` e `domain/informativa.ts`. Titolare nelle impostazioni, informativa e versione conservate alla firma, data, firmatario paziente/genitore/tutore, nome, cura obbligatoria e scelte distinte per foto, condivisione e promemoria. Firma cancellabile, salvataggio immagine, storico, PDF e revoca datata.
- **/condividi** in `pages/SharePatient.tsx`. Avviso per consenso mancante o contrario, senza blocco dei pulsanti basato sulla scelta. Destinatario obbligatorio, ruolo dentista/ortodontista/altro, finalità, selezione di anagrafica, contatti, avvertenze, visite, indici, sondaggio e richiamo. Ultime 1/3/5 o tutte le visite, foto selezionate tranne profilo. PDF o, se disponibile, link a scadenza con limite aperture e PIN opzionale da comunicare separatamente. Registro, stato, aperture e revoca del link.
- **/esporta-ai?paziente=:id** in `pages/AiExport.tsx`, `domain/aiExport.ts`. Ambito paziente oltre a giorno e settimana, anteprima locale, prompt, copia e condivisione. Anche escludendo identificativi strutturati resta necessario rileggere il testo libero.
- **/privacy** in `pages/Privacy.tsx`, `domain/retention.ts` e `data/dexieStore.ts`. Registro globale, consensi mancanti tra gli attivi, schede anche archiviate da rivedere dopo dieci anni dall’ultima attività o dalla creazione in assenza di attività. Soglia dell’app, senza eliminazione automatica. Conferma della cancellazione definitiva. La rimozione locale coinvolge paziente, appuntamenti, visite, foto, consensi, registro e note AI con coda di sincronizzazione. Evitare di promettere la cancellazione delle copie già consegnate.

## Migrazione e rischi da verificare

| Situazione osservata in Alba | Proposta da valutare |
| --- | --- |
| Nomi troncati e schede senza nascita, archiviate escluse dall’elenco | Nome su più righe, data e studio anche nei moduli, secondo riscontro solo quando serve. Accesso esplicito alle archiviate e stato «nessun risultato per questo studio». |
| Cartella lunga, avvertenze assenti quando vuote | Identità stabile, avvisi in testo, dato non compilato distinto da assenza dichiarata. Su mobile tornare alla stessa ricerca e posizione. |
| Solo tre previsti, mancate presentazioni a parte | Nuova consultazione unificata dello storico appuntamenti separata dalle visite, senza dedurre note cliniche dallo stato. Accesso diretto In poltrona dalla cartella come nuova scorciatoia, verificando l’appuntamento da associare. |
| Creazione da appuntamento con ritorno parziale, foto salvata dopo la scheda, visita salvata prima dello stato | Verificare che un’interruzione non produca doppioni o perdita della bozza. Simulare errore e ripresa prima di migrare. Verificare sempre corrispondenza tra ID di paziente, appuntamento e visita. |
| Condivisione consentita dall’interfaccia anche con avviso, modalità Mostra su schermi ampi | Rendere evidente la scelta registrata prima dell’uscita dei dati. Qualsiasi modifica dei vincoli richiede una decisione separata. Provare Mostra a schermo intero anche con la ricerca aperta. |
| Solo immagini nella galleria clinica | Filtro per categoria e navigazione tra molte immagini sono migliorie di consultazione. PDF clinici generici, nuova anamnesi strutturata e fusione di doppioni sarebbero estensioni di prodotto. |

Nessuna di queste proposte modifica le regole operative nel laboratorio.
