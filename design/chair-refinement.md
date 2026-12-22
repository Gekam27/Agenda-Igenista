# In poltrona · verifica della giornata di lavoro

La direzione del [diario](chair.md) è approvata. Questa iterazione resta in valutazione. Solo dati sintetici e stato temporaneo. Per provare, avviare `npm run design:dev` e aprire la [seduta intensa](http://127.0.0.1:5184/?poltrona=p0&intensa) oppure il [tema scuro](http://127.0.0.1:5184/?poltrona=p0&intensa&theme=dark). Ricaricare ricrea l’esempio e perde le modifiche.

## Prova guidata

1. Nel diario, tornare all’inizio e toccare **Ultimo**. Correggere e salvare senza perdere la posizione. Da Opzioni provare la pressione prolungata, la chiusura accidentale e la ripresa. Su computer provare Alt+D e Alt+U. Tutte le frasi vocali sono predisposte.
2. Scegliere **Rivedi** e **Riordina con AI simulata**. Resta disponibile il percorso manuale. Leggere il documento completo, toccare una frase per la fonte e usare la matita per correggere. Le frecce permettono di passare oltre senza accettare. Le modifiche manuali si conservano nella sessione. Una fonte modificata richiede nuovo controllo.
3. Per riprodurre le misure attribuire il n. 3 al paziente ed escludere il 5 incerto. Confrontare 8 e 15 e tenere solo 8, poi fra 11 e 23 tenere solo 23. Escludere 16 e 19. Il valore 18% è una scelta del copione. Il sistema non conosce il valore corretto. In caso di dubbio ritornare alla fonte.
4. Confermare le cinque proposte singolarmente oppure scegliere **Solo testo**. Approvare la bozza. Confrontare Strutturato e Discorsivo, modificare e cambiare formato. Tornando alla stessa composizione si ritrova il testo manuale. Riapprovare il testo prima di ogni consegna dopo un cambiamento. Restano le destinazioni Studio, Personale, Paziente, Richiamo e Stampa.
5. Da Studio scegliere **Trasferisci al PC**. Alternare Computer e Telefono. Verificare paziente, nascita, studio, nome della postazione e sei cifre. Confermare, controllare le sezioni, inviare. Sul computer controllare la cartella aperta prima di **Mostra nota**. Simulare la copia e chiudere. Provare anche revoca e cambio paziente in turno.

## Misure riproducibili

Chrome, tema chiaro e scuro, stesso scenario di 25 appunti iniettato nel laboratorio precedente al commit 6eb69a1 e nella nuova vista. La misura in pixel equivale alla differenza fra altezza totale e altezza visibile del documento alla prima apertura. Esclude salti automatici, ritorni, altri pannelli e tempi di lettura.

| Finestra | Scorrimento prima | Dopo | Altezza leggibile prima → dopo |
| --- | ---: | ---: | ---: |
| 390 × 844 | 5.328 | 1.739 | 660 → 378 |
| 820 × 1180 | 3.850 | 1.339 | 990 → 909 |
| 1180 × 820 | 4.187 | 1.471 | 630 → 549 |
| 1440 × 960 | 4.051 | 1.333 | 766 → 687 |

Dalla bozza aperta al testo Studio approvato si passa da 11 azioni a 13. Il primo tentativo ne richiedeva 15. Raggruppare le due coppie porta a sei scelte per otto segnalazioni, cinque conferme dei dati e due approvazioni. Contando anche apertura e metodo si arriva a 15, oppure 14 ricordando il metodo nella pagina. Conteggio di clic e cambi di selezione nel percorso prestabilito. Per la consegna dal simulatore aperto servono altre cinque azioni, quattro in turno già associato. Sono esclusi passaggi simulati fra dispositivi e incolla nel gestionale.

## Critica e limiti

- [Revisione e fonti](chair-review.md). La lettura guadagna continuità eliminando i campi sempre aperti, ma il pannello riduce lo spazio sul telefono. Le segnalazioni possono indurre a ignorare errori altrove. In una prova con professionisti misurare omissioni e tempo totale anche su appunti privi di avvisi.
- [Ergonomia](chair-ergonomics.md). Ultimo evita fino a 2.185 px di ritorno nel diario. Provati 15 ingressi, 5 interruzioni, due correzioni e omonimi. Mancano giornate complete con invii per ogni visita, guanti, supporto e accessori reali. Mantenere avvio e arresto come scelta iniziale. Nessun ascolto automatico.
- [Contratto di Claude e consegna](chair-contract.md). Il codice della postazione non verifica la cartella aperta nel gestionale. Associazione, revoca, copia, scadenze e recupero sono simulati in un browser. Servono ricevitore separato, validazione, persistenza protetta e identificativi reali. Il ritiro tecnico non dimostra l’apertura. La revoca non cancella copie esterne.
- Mantenere lo strutturato predefinito. Il discorsivo usa trasformazioni circoscritte al copione e resta da concordare con Claude. Occorrono provenienza per frase, versione esatta approvata e gestione delle due indicazioni verso il singolo campo nextTime. Nessuna scrittura in cartella.

## Verifica

Eseguire `npm run design:build`. Con il laboratorio attivo eseguire con Node i file in `design/visual/` denominati `chair.mjs`, `chair-flows.mjs`, `chair-access.mjs`, `chair-day.mjs`, `chair-refinement.mjs`, `chair-recovery.mjs` e `chair-transfer.mjs`. L’ultimo usa una porta temporanea dedicata. Le immagini sono candidate alla revisione manuale. Nessuna baseline aggiornata.
