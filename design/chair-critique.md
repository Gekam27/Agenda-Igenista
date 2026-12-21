# In poltrona · direzione visiva e critica indipendente

## Il punto di partenza

Due confronti distinti. Il modulo già disegnato per Pazienti è una prova di laboratorio. L’applicazione ha una modalità dedicata più ricca. Confondere i due punti di partenza farebbe sembrare nuove alcune funzioni già disponibili.

| Evidenza | Cosa preservare | Difficoltà da risolvere |
| --- | --- | --- |
| Pazienti, Chrome 390 × 844, chiaro | Nome, nascita e avvertenza leggibili in testa. | Il campo note inizia a circa 506 px dall’alto, dopo appuntamento, data, studio e prestazione. «Concludi e salva» è il comando più evidente prima ancora di cominciare. |
| Pazienti, Chrome 820 × 1180, chiaro | Indici vicini e chiaramente etichettati. | L’altezza aggiuntiva espone più campi. Per confrontare con l’ultima seduta occorre ancora aprire un dettaglio. |
| Pazienti, Chrome 1440 × 960, scuro | Buona separazione tra allergia e comandi. | In una colonna di circa 760 px di larghezza la nota e i riferimenti precedenti si contendono lo spazio verticale. |
| Alba, lettura di `src/pages/Chair.tsx` su `origin/main` | Dettatura, scrittura, frasi rapide modificabili, riordino, passi di cinque per gli indici, salvataggi in sequenza e distinzione tra uscita e fine seduta. | Rendere riconoscibili le singole fonti di una frase riordinata. Distinguere il testo della visita da ciò che si intende consegnare allo studio. |

Le immagini precedenti provengono da `design-artifacts/patients/{mobile,portrait,desktop}/{light,dark}-chair.png`, con Marta Bellini del 1988, studio Porta Venezia. Il confronto con Alba riguarda il codice. Nessuna deduzione sui tempi reali in studio.

## Il dettaglio che dà identità alla seduta

Usare il margine di Agenda per gli orari delle osservazioni. A fianco di ogni ora, una frase leggibile a distanza, con spazio sufficiente per correzioni e più righe. Durante la revisione lo stesso riferimento deve ricondurre al frammento di partenza. Se due note hanno lo stesso minuto, distinguere anche la loro posizione. Evitare di aggiungere un contenitore per ogni frase.

- **Telefono.** Riservare il punto più facile da raggiungere all’avvio e all’arresto dell’appunto. Tenere la scrittura vicina. L’azione di chiusura richiede un gesto distinto. Provare la tastiera alzata, inclusa la correzione di una sola cifra.
- **Tablet.** Affiancare riferimento e nota quando possibile. Datare le misurazioni passate e lasciare esplicitamente vuote quelle odierne. Testare la lettura a distanza con il supporto fisico previsto.
- **Desktop.** Spendere la larghezza nella revisione a confronto. Sul PC ricevente deve invece apparire soltanto la nota confermata con i controlli essenziali di copia e chiusura.

La combinazione di Source Sans 3, corpo 20/28 per l’appunto attivo e cifre tabulari riprende la gerarchia di [Nordic Clinical](../DESIGN.md). Mantenere il rosso di criticità riconoscibile anche durante la dettatura. Per quest’ultima bastano stato testuale, tempo che avanza e comando esplicito di arresto. Distinguere sempre la pausa dell’appunto dalla pausa dell’intera seduta.

## Prove che possono smentire la proposta

| Interruzione da simulare | Criterio di revisione |
| --- | --- |
| Arriva una trascrizione dopo il cambio tra le due Marta Bellini | Il frammento appartiene solo alla seduta iniziale. La seconda non eredita nemmeno indici, allegati o destinatario già approvato. |
| «36» è incerto oppure due percentuali si contraddicono | Dare accesso a entrambe le fonti e chiedere una decisione sulla misura. Nessuna scelta automatica del valore più recente. |
| L’operatore corregge una negazione dopo il riordino | Ripetere la verifica del risultato interessato. Evitare che la versione precedente resti pronta all’invio. |
| Il paziente chiede il riepilogo mentre il telefono mostra una nota interna | Iniziare con una selezione vuota. Consentire la lettura isolata del solo contenuto selezionato. |
| L’operatore cambia studio dopo un’interruzione | Riconfermare il destinatario. Separare blocco della postazione, fine sessione e dati già copiati negli appunti del sistema. |

Questi sono criteri per la revisione e prove con professionisti. Non dimostrano sicurezza del trattamento, usabilità con guanti o affidabilità del riconoscimento vocale.

## Critica dei primi render

Osservazione delle acquisizioni Chrome in `design-artifacts/chair/`. È la valutazione del primo passaggio, prima delle correzioni del coordinatore. Nessun test clinico o di trasferimento reale.

| Render ispezionato | Valutazione |
| --- | --- |
| `mobile/light-start`, `mobile/light-diary`, `mobile/dark-voice` · 390 × 844 | «Detta» e «Ferma» occupano la stessa posizione. L’avvertenza rimane leggibile senza aprire un pannello. Miglioramento netto rispetto alla chiusura come azione dominante. Il diario richiede scorrimento alla quinta nota. Tenere l’annullamento vicino alla voce più recente ed esplicitarne l’ora. |
| `tablet/dark-diary` · 820 × 1180 | La composizione più convincente. Cinque frammenti, attribuzione da rivedere, contesto e indici precedenti sono consultabili insieme. Mantenere distinti i valori precedenti e quelli acquisiti ora anche se entrambi valgono 18%. |
| `landscape/light-voice` · 1180 × 820 | La frase provvisoria è vicina all’arresto. Il promemoria e la nota precedente si ripetono nel centro e a sinistra. Lasciare la ripetizione solo nel formato privo di colonna laterale. |
| `desktop/light-review` · 1440 × 960 | La coppia originale e bozza si confronta sulla stessa riga. L’indice di origine rimane utile dopo il riordino per argomento. Una spunta generica può far passare l’incertezza sull’autore senza averla risolta. Per quella specifica ambiguità preferisco scegliere la fonte o escludere la frase. |
| `mobile/light-review`, `mobile/light-note` | «Includi» si spezza a metà parola vicino al selettore. Riservare lo spazio alla spunta e correggere il singolare «1 voce». Nello scatto della nota l’azione finale tocca il bordo inferiore. Verificare che sia possibile scorrere fino a oltrepassarlo. |
| `mobile/dark-qr`, `mobile/light-pc` | Il confine tra i due dispositivi è leggibile e il PC mostra soltanto il testo previsto. La scansione è una simulazione. La nota anonima lascia all’operatore il confronto con la cartella aperta. Questo rischio resta anche quando il PC è quello giusto. |

### Lettura incrociata

- Il [percorso di ingresso](chair-workflow.md) riduce il reinserimento. Mantengo la verifica del paziente e la scelta tra due appuntamenti. Spostare un comando fisso in Oggi merita una prova separata dopo aver misurato quante volte il professionista vi arriva per scorrimento. Il costo di un tocco aggiuntivo va confrontato con gli errori di contesto.
- La [proposta vocale](chair-voice.md) posticipa la classificazione alla revisione, scelta sensata con le mani occupate. L’attribuzione ambigua porta però un costo differito. In una prova con molte note, misurare quanti frammenti richiedono rilettura e quanti vengono corretti male. Valutare il tempo totale fino alla consegna.
- Le quattro azioni del percorso rapido coprono l’interfaccia simulata. Un taglio delle righe sulla postazione ricevente può separare una negazione dal suo oggetto. Preferire unità di significato complete nella futura versione e chiedere la verifica finale sul telefono. Non eliminerei il controllo del destinatario per inseguire i dieci secondi.
