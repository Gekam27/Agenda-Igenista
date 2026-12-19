# Oggi · Nordic Clinical

Avvia `npm run design:dev` dalla radice. Apri [il confronto](http://127.0.0.1:5184/?oggi=compare), [A](http://127.0.0.1:5184/?oggi=a), [B](http://127.0.0.1:5184/?oggi=b) o [C](http://127.0.0.1:5184/?oggi=c). Nel confronto puoi scegliere schermo, tema e scala. Il titolo apre la proposta a finestra intera. Le tre simulazioni sono indipendenti. Ricaricando la pagina o cambiando tema si riparte dallo stato iniziale.

## Prova di lettura

Sono le 08:45 di lunedì 14 dicembre 2026. Prima di aprire la scheda, individua studio, orario della prima visita, avvertenza, materiale da preparare e azione per iniziare. Poi cerca il secondo avviso della giornata e il primo appuntamento di domani. Il [copione](playground/oggi/day.ts) contiene otto sedute oggi e quattro domani. Tutti i dati sono inventati.

| Schermo | A · Nordic Editorial | B · Nordic Precision |
| --- | --- | --- |
| 390 × 844 | Source Sans 3, margine con tratto orizzontale, nota vicina al nome. La prima riga inizia a 319 px. | Geist, iniziali e giorno selezionabile. La settimana occupa spazio e la prima riga inizia a 379 px. |
| 820 × 1180 | La colonna di destra raccoglie studio, tre preparazioni, scadenza e domani. La lettura della prima seduta resta lineare. | Tutti gli otto orari e la prossima seduta sono visibili insieme. Bisogna spostare lo sguardo a destra per leggere la prima avvertenza per esteso. |
| 1440 × 960 | Navigazione orizzontale e pagina a due colonne. Quattro nomi visibili, per il pomeriggio serve scorrere. | Navigazione laterale, intera giornata e dettaglio in parallelo. La maggiore densità riduce lo spazio per le note. |

A riprende la sequenza operativa di [Things](references/mobile/README.md) e il ritmo di lettura di [Craft](references/typography/README.md). B combina il passaggio tra giorni di [Fantastical](references/calendar/README.md), la navigazione di [Linear](references/desktop/README.md) e il rapporto elenco-dettaglio di [Attio](references/patients/README.md). Le due proposte cambiano anche composizione. Per isolare il carattere usare il campione Tipografia.

## Confronto con Alba

Riferimento esaminato in `src/pages/Oggi.tsx` su `origin/main` al commit `e6595cc`, compreso il promemoria di lavoro. Per acquisire Alba è stata montata la schermata originale con barra di navigazione e stili in un ambiente temporaneo isolato con archivio fittizio, data fissa e router in memoria. Il testo automatico di Alba può differire. Sul telefono la prima riga inizia a circa 933 px. La preparazione è evidente, ma per vedere la prima allergia occorre scorrere.

- Entrambe le proposte mantengono saluto, data, studio numerato, orari, pausa, conto alla rovescia, avvertenze, lettura, preparazione, scadenze, aggiunta, giorno successivo e cinque destinazioni. Su mobile la checklist si apre con un tocco e le scadenze seguono le sedute. A checklist aperta occorre scorrere per raggiungere le azioni.
- Si rinuncia al numero della settimana, alla pila di avatar e alla stima di durata dell’audio. Le iniziali restano in B. L’intestazione dello studio apre Agenda. La striscia di B è una scorciatoia per il cambio giorno. Età, storico e note delle sedute successive si leggono nel dettaglio. Le avvertenze rimangono in agenda.
- Prova a segnare una preparazione, entrare in poltrona, scrivere note, registrare un’assenza e ripristinarla, modificare o annullare una seduta. «Segna fatta» diventa «Scrivi note» con «Salva e concludi» nel modulo. L’annullamento richiede conferma. La modifica è limitata alla giornata e lo scenario blocca gli orari sovrapposti.
- Le destinazioni esterne a Oggi sono anteprime sintetiche. Poltrona e note condividono un modulo di prova. Il riepilogo per AI mostra orari, prestazioni e durate senza invio. La lettura usa solo una voce italiana locale oppure mostra il testo. Nessuna persistenza, autenticazione, sincronizzazione o connessione a servizi. Usare esclusivamente dati di fantasia.
- La giornata è predisposta per uno studio configurato. Restano fuori dall’esperimento la configurazione iniziale, più studi nella stessa giornata, i suggerimenti AI, il promemoria backup e gli stati di caricamento. Dopo martedì si può provare una giornata vuota.

## Verifica riproducibile

Con il [laboratorio](README.md) attivo in un altro terminale, esegui `node design/visual/oggi.mjs`. In alternativa compila con `npm run design:build`, avvia `npm run design:preview` e usa `LAB_URL=http://127.0.0.1:5185 node design/visual/oggi.mjs`.

Lo script misura i caratteri effettivamente disegnati da Chromium e verifica le azioni, il ritorno del focus, la sovrapposizione di orari e il cambio giorno. Produce anteprime in `design-artifacts/oggi/{a,b}` e tavole a scala naturale in `confronto`. I file semplici sono la prima schermata. Nei file `-full` la barra fissa viene portata a fondo pagina solo per lo scatto. I suffissi `-detail`, `-form` e `-prep` mostrano dettaglio, inserimento e preparazione aperta.

I sei scatti Alba sono nell’archivio della revisione. Per ricomporre le tavole a tre, copia la cartella `alba` dell’archivio in `design-artifacts/oggi/` prima della prova. Lo script non carica il codice di produzione. Le immagini sono candidate alla revisione umana e restano separate dalle baseline.

Le immagini in chiaro e scuro sono state ispezionate in Chrome su macOS alle tre dimensioni. Dopo le due critiche indipendenti sono stati corretti il comando audio e la navigazione di A, il rilievo della prossima visita e la posizione dello studio in B e il primo promemoria su entrambi i telefoni. Restano da verificare dispositivi fisici, tecnologie assistive, ingrandimento del testo e audio reale.

## C · Nordic Clinical

Source Sans 3 è la preferenza provvisoria. Il margine petrolio indica la prossima seduta, il fondo salvia indica la selezione. Il testo delle avvertenze rimane nella riga e il pannello lo ripete. Il tratto e il tempo residuo permettono di ritrovare la prossima visita anche durante la consultazione di un altro appuntamento.

- Sul telefono settimana e preparazioni si alternano. Il dettaglio sale dal basso e i moduli occupano lo schermo. A 390 × 844, anche con le tre preparazioni aperte, le due azioni rimangono sopra la navigazione.
- Da 768 px la selezione aggiorna il pannello senza aprire un dialogo. Gestione e moduli usano un foglio laterale. Dopo la revisione indipendente la selezione lascia ferma la lista e la scadenza con la data è visibile su tablet e desktop.
- Da 1100 px la barra laterale scorre indipendentemente. Per l’espansione prevedere gruppi Clinica (pazienti e richiami), Professione (amministrazione, ECM e documenti) e Contabilità (finanze e fisco). La prova mantiene le cinque destinazioni attuali. La colonna centrale ospita l’elenco, quella contestuale segue la selezione.
- I confronti sono in `design-artifacts/oggi/confronto/abc-*.png`. In `c/` i suffissi `-selected`, `-checked` e `-week` mostrano la selezione, la preparazione e la settimana. Verifica visiva in Chrome, tre dimensioni, due temi. Restano aperte le prove con tastiera virtuale, lettore di schermo e testo ingrandito.

### Esportazione AI · osservazione UX

Lettura di `src/pages/AiExport.tsx` e `src/domain/aiExport.ts` su e6595cc. Il testo viene preparato localmente. Copia e condivisione sono azioni esplicite. La frase «sempre anonimo» contrasta con il successivo invito a verificare il filtro. Iniziali, età, orario e note possono rendere riconoscibile una persona. La domanda libera viene aggiunta al testo senza lo stesso filtro delle note.

Proposta per una revisione futura vicino all’anteprima e ai comandi di uscita. «Abbiamo rimosso alcuni dati identificativi. Controlla note, orari e domanda prima di copiare o condividere. Chi riceve il testo potrebbe riconoscere una persona.» Mostrare anche ambito, intervallo e numero di persone. Nessun cambiamento al flusso o alle diciture in questa prova.
