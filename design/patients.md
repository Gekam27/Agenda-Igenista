# Pazienti e cartella clinica · proposta in revisione

[Elenco](http://127.0.0.1:5184/?pazienti) · [Cartella complessa](http://127.0.0.1:5184/?pazienti&card=1) · [Tema scuro](http://127.0.0.1:5184/?pazienti&card=1&theme=dark)

Tre letture indipendenti accompagnano la proposta. L’[inventario completo](patients-audit.md) è la lista di controllo per una futura migrazione da Alba a `aadc274`. L’[analisi dei flussi](patients-ux.md) documenta anche come sono stati acquisiti i confronti. Lo [studio visivo con critica del primo render](patients-visual.md) collega le scelte ai riferimenti ufficiali di Apple, Linear e Things.

## Percorso di prova

Usare solo dati di fantasia. Le modifiche vivono nella pagina e si perdono ricaricando o passando ad altre aree del laboratorio. I 13 profili simulano il 16 dicembre 2026.

1. Cercare Bellini. Le due Marta frequentano studi diversi. Le due Anna Sala frequentano lo stesso studio. Confrontare le date complete anche dopo un salvataggio. Con ⌘/Ctrl K si torna alla ricerca, con le frecce si percorrono i risultati, con Invio si apre la scheda evidenziata ed Esc chiude prima il pannello, poi la scheda.
2. Aprire Marta Bellini del 1988. Verificare allergia, appuntamento delle 10:45 e indicazione dalla visita del 10 settembre. Espandere le 12 visite. Toccare l’identità fissata in alto per risalire. Aprire Appuntamenti per rivedere anche l’annullamento.
3. Provare gli allegati, filtrare i sette documenti fra 28 immagini e modificare una didascalia. I disegni sono segnaposto illustrativi. Mostra presenta soltanto nome, andamento, misure e prossima prenotazione. Uscire prima di riprendere la consultazione privata.
4. In poltrona consente di consultare la nota precedente, scegliere esplicitamente l’appuntamento di oggi o lavorare senza appuntamento e registrare la visita nella simulazione. La conclusione con prenotazione la segna come fatta. Senza associazione rimane prevista.
5. Con Luca Conti osservare la differenza tra dati non registrati, assenza di visite e assenza di prenotazioni. Verificare il nome esteso di Bianca Maria Alessandra De Santis Bernardi. Provare Nuovo con una terza Marta Bellini per vedere la conferma di possibile duplicato.

## Confronto con Alba

| Momento | Alba | Proposta e motivazione |
| --- | --- | --- |
| Identificazione | Elenco e dettaglio successivi. Il nome lungo viene troncato su telefono. | Nessun paziente aperto all’ingresso ordinario. Data completa e studio in entrambe le viste. Il nome va a capo. La ricerca rimane locale alla pagina, fuori dall’indirizzo. |
| Prima lettura | Recapiti e strumenti di esportazione precedono lo storico. | Il margine delle date riprende Agenda. Un solo prossimo appuntamento con indicazione datata e ultima nota sono leggibili a 390 px. Le altre prenotazioni richiedono un tocco su Appuntamenti. |
| Consultazione | Sul desktop lista e scheda occupano a turno una colonna centrale. | Desktop e tablet orizzontale mantengono rubrica, storico e riferimenti affiancati. In verticale il tablet libera la rubrica e conserva storico e indici affiancati. Il telefono separa elenco e cartella. Recapiti e indici richiedono più scorrimento sul telefono. |
| Azione | In poltrona è raggiungibile da altri percorsi. La scheda mostra fino a tre appuntamenti futuri. | Accesso diretto alla seduta, elenco anche dei passati, filtro immagini, avviso di omonimia in elenco e accesso agli archiviati sono proposte da validare. |
| Riservatezza | Mostra è già dedicata al paziente. L’esportazione AI è in primo piano. | Mostra occupa l’intero schermo. L’esportazione rimane tra le altre azioni con anteprima dimostrativa. La rubrica desktop espone altri nomi durante il lavoro professionale. Usare Mostra prima di girare lo schermo. |

### Revisione e limiti

Dopo la critica indipendente sono stati anticipati avvertenza e accesso agli allegati sul telefono, eliminata la seconda identità nell’archivio, fissati identità e salvataggio in poltrona e separati i grafici con indicazione delle ultime sei misure. Una prova con omonimi ha portato a conservare la posizione relativa delle schede anche dopo la modifica.

Il prototipo conserva i percorsi principali di anagrafica, ricerca, studi, archiviazione, appuntamenti, visite, indici, allegati e presentazione. Il controllo duplicati è semplificato. Il sondaggio mostra un confronto dimostrativo di sei denti. La scheda consenso è uno stato di esempio. Nessun caricamento reale, telefonata, firma, PDF, invio AI, condivisione, dettatura, autosalvataggio o verifica disponibilità. Il richiamo visualizzato usa il mese esplicito. Oggi e Agenda aprono esempi separati. Recap e Altro sono anteprime. La parità funzionale resta da verificare prima della migrazione, inclusi tutti i casi descritti nell’inventario.

## Verifica riproducibile

Avviare `npm run design:dev` dalla radice e in un secondo terminale eseguire `node design/visual/patients.mjs`. Su macOS viene usato Chrome. Per la versione compilata, servire la build del laboratorio sulla porta 5185 e impostare `LAB_URL=http://127.0.0.1:5185`. Il controllo consente solo richieste GET all’origine locale prevista, con service worker bloccati. Gli scatti candidati restano in `design-artifacts/patients`. I confronti richiedono i quattro PNG Alba nella sottocartella alba, inclusi nello ZIP.

Chrome, 390 × 844, 820 × 1180, 1180 × 820, 1440 × 960, chiaro e scuro. In ogni directory mobile, portrait, landscape e desktop si trovano i file light-* e dark-*.

| Scatto | Osservazione |
| --- | --- |
| list, card | La scelta mantiene data e studio. L’avvertenza precede i comandi su telefono. |
| long, incomplete | Nome completo su più righe e dati mancanti espliciti. |
| appointments, visit | Prenotazioni distinte dalle visite. L’identità rimane nel titolo della modifica. |
| files | Due colonne su telefono, tre nel pannello ampio. |
| chair | Chiusura e salvataggio restano distinti. Si può scorrere fino ai campi finali. |
| show | Nessuna rubrica, nota interna o allergia nella presentazione esaminata. |

Superati compilazione, controllo statico dei nuovi moduli e prove Playwright nelle otto combinazioni. Verificati cambio omonimo, ritorno da tastiera, filtro studio, conferma duplicato, archivio, variazione orario, confronto sondaggio, didascalia, visita con indice zero e conclusione. Nessun errore di pagina o debordamento orizzontale dei contenitori controllati. Contrasto minimo campionato su avvertenza, azione primaria, metadati, nome e comandi di testata di 5,72:1 in chiaro e 8,06:1 in scuro. Restano da verificare dispositivi fisici, tastiera virtuale, lettore di schermo, ingrandimento, altri browser e uso con professionisti. Nessuna baseline approvata.
