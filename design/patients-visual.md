# Pazienti · Composizione e interazioni

Proposta per il laboratorio. La base approvata è [Nordic Clinical](../DESIGN.md), verificata in [Oggi C](oggi.md) e [Agenda Refinement](agenda.md). Il riferimento funzionale per questa lettura è `origin/main` a `aadc274`, in particolare `src/pages/Patients.tsx`, `PatientCard.tsx` e `PatientView.tsx`.

## Quattro riferimenti, quattro decisioni

| Osservazione | Applicazione proposta |
| --- | --- |
| [Contatti su Mac](https://support.apple.com/it-it/guide/contacts/adrb003645bb/mac) conserva l’elenco a sinistra mentre apre i dettagli a destra. | Mantenere ricerca, filtro studio e posizione dell’elenco durante la consultazione. Mostrare data di nascita completa e studio in entrambe le colonne. A parità di nome, il confronto deve precedere l’apertura. |
| [Salute su iPhone](https://support.apple.com/en-euro/guide/iphone/iphe3d379c32/ios) permette di scegliere le categorie prioritarie e di approfondire l’andamento di una misura. | Riservare la prima lettura a identità, avvertenze, prossima seduta e ultima nota. Aprire il confronto dei sondaggi dalla loro sezione, con date e unità visibili. Evitare grafici di sintesi privi di misure confrontabili. |
| La dimostrazione di [Linear Peek](https://linear.app/changelog/2019-09-23-improved-peek) evidenzia come esaminare temporaneamente un elemento senza abbandonare il punto di partenza. | Aprire la singola visita o l’allegato su richiesta. Alla chiusura restituire il focus alla riga. Il passaggio del puntatore non rivela informazioni cliniche. |
| [Things 3, Today e Upcoming](https://culturedcode.com/things/support/articles/4001304/) separa gli impegni vicini dalle attività differibili e raggruppa per data. | Tenere il prossimo impegno sopra la cronologia. Lasciare lo storico in ordine decrescente nel corpo della cartella. Mantenere numero e accesso agli allegati anche a galleria chiusa. |

## Gerarchia per dispositivo

- **Telefono, 390 × 844.** Una pagina per la ricerca e una per la persona. Ritorno diretto ai risultati filtrati. Nome su più righe se necessario. Avvertenze in chiaro nella cartella. Un’azione primaria «In poltrona» e accesso diretto alle note. Riservare lo spazio della barra inferiore per rendere raggiungibile l’ultima voce.
- **Tablet verticale, 820 × 1180.** Dare precedenza alla cartella durante la lettura. Prevedere il ritorno all’elenco senza perdere il paziente aperto. Le note richiedono spazio continuo. Una foto ingrandita o la presentazione al paziente occupa l’intera superficie.
- **Tablet orizzontale, 1180 × 820.** Affiancare elenco e dettaglio, con controlli tattili da almeno 44 px. Chiudere prima l’elenco quando la tastiera o il pannello di scrittura riducono lo spazio utile.
- **Desktop, 1440 × 960.** Riprendere la navigazione di Agenda e riservare circa 320 px alla ricerca. Dare alla cartella la larghezza residua. Il margine di data organizza anni e sedute. Conservare il nome della persona nel contesto di ogni modifica.

## Dettagli da verificare

Usare Source Sans 3, numeri tabulari, testo normale per le note e peso medio per le date. Usare il contorno d’inchiostro della selezione di Agenda senza alterare il marcatore dello studio. Riservare rosso e simbolo di attenzione alle avvertenze con testo. Distinguere il dato mancante da un’assenza esplicitamente registrata. Durante la presentazione nascondere risultati di ricerca, altre persone, note interne e comandi di gestione.

Prove consigliate in entrambi i temi. Passare tra due omonimi senza trascinare informazioni del precedente, leggere una nota di più righe con data e anno, aprire un allegato lontano nel tempo e tornare alla stessa posizione, cambiare orientamento e verificare il contenuto mostrato al paziente.

## Critica indipendente della prima resa in Chrome

Immagini di prova in `design-artifacts/patients/`, nelle cartelle `alba`, `mobile`, `portrait`, `landscape` e `desktop`. Le osservazioni riguardano il primo ciclo di revisione.

A 390 × 844 Alba tronca il nome più lungo. Nordic Clinical lo mostra per intero e rende distinguibili le due Marta Bellini con data completa e nome dello studio. Nella cartella diventano leggibili sia la prossima seduta sia la nota dell’ultima visita. Il costo è una maggiore distanza dai riferimenti e dagli allegati. Su desktop la terza colonna li mantiene a vista. La presentazione osservata a 390 e 1180 px esclude la rubrica, le note interne e gli altri pazienti. Questo rilievo riguarda il contenuto visibile nelle schermate.

Priorità per il secondo passaggio.

1. Sul telefono collocare l’avvertenza subito sotto l’identità, prima dell’azione «In poltrona», e rendere raggiungibile l’archivio prima delle quattro visite.
2. In Foto e documenti eliminare la seconda ripetizione del nome e della data di nascita. Si recupera quasi una riga di metadati sopra le miniature.
3. In poltrona mantenere nome e nascita visibili mentre si scrive. Il comando di conclusione cade fuori dalla prima schermata anche a 1440 × 960. Riservargli una posizione stabile che non copra i campi.
4. Nella presentazione orizzontale separare i due grafici. Il punto finale della placca è quasi a contatto con il valore del sanguinamento. Indicare il numero di rilevazioni rappresentate perché la tabella copre un periodo più lungo.
