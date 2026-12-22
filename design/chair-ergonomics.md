# In poltrona · ergonomia e interruzioni

Il diario rimane la superficie di lavoro. Si può annotare senza selezionare un dente, un indice o una destinazione. Ogni registrazione è simulata con frasi predisposte. Nessun dispositivo connesso, accesso al microfono, audio persistente o modalità di ascolto continuo.

## Gesto e contesto

| Prova | Possibile beneficio | Costo e limite |
| --- | --- | --- |
| Detta → Ferma | Due tocchi, stessa posizione. La mano resta libera fra i due. Resta la modalità iniziale. | Dimenticare l’arresto. In laboratorio lo stato è esplicito, dopo 15 secondi si entra in pausa e al cambio di scheda la voce non si riavvia da sola. |
| Opzioni → Tieni premuto per dettare | Su supporto, un contatto intenzionale e rilascio, senza dover ricordare il secondo tocco. Soglia esplorativa di 350 ms. | Occupa una mano, sfavorevole per dita affaticate, guanti o supporti instabili. Tocco breve ignorato. Rilasciare fuori dall’area sospende. Ferma e Scarta restano disponibili. Testare con touchscreen reali. |
| Tastiera | Alt/Option + D avvia e arresta. N apre la scrittura, R le misure e U la correzione rapida, sempre con Alt/Option. In quest’ultima Ctrl/Cmd + Invio salva. | Il focus deve essere nella seduta. Combinazioni da verificare su layout italiani, tecnologie assistive e browser diversi. Ripetizione del tasto e digitazione nei campi escluse. |
| Pedale esterno o pulsante Bluetooth | Ipotesi da provare con un accessorio configurabile come tastiera e comando intenzionale equivalente ad Alt+D. Prima verifica con una frase priva di dati personali. | Associazione, focus, accessorio scarico o disconnessione tra pressione e rilascio. Evitare di catturare comandi degli strumenti dello studio. Nessuna integrazione hardware nel prototipo. |
| Mani libere future | Esperimento prioritario con pedale dedicato e feedback visibile, eventualmente segnale breve dopo l’avvio volontario. | Rumore, attivazioni accidentali e fatica. Valutare comandi solo in finestre brevi aperte su richiesta. Nessun comando vocale può confermare una nota o inviarla al PC. |

La prova usa [Pointer Events](https://developer.mozilla.org/en-US/docs/Web/API/Pointer_events) e cattura del puntatore per gestire l’uscita dall’area. L’alternativa a due tocchi e l’annullamento sono particolarmente importanti per chi non controlla il rilascio con precisione, come descritto in [WCAG 2.2 Pointer Cancellation](https://www.w3.org/WAI/WCAG22/Understanding/pointer-cancellation.html). Per un pulsante futuro è preferibile provare prima un dispositivo già associato al sistema come tastiera, considerando i limiti di compatibilità di [Web Bluetooth](https://developer.mozilla.org/en-US/docs/Web/API/Web_Bluetooth_API).

## Ultimo appunto

Il comando Ultimo è fisso anche quando si legge la prima riga della seduta. Apre in un tocco un foglio corto con ora, identità e testo modificabile. Salva mantiene la posizione di lettura. Una seconda correzione rende consultabile il primo originale. L’editor ordinario conserva categoria ed eliminazione. Il costo è un’azione aggiuntiva nella testata. Su telefono l’annullamento adiacente occupa una posizione distinta con icona e nome accessibile. Verificare che non venga confuso con la correzione.

## Prova di giornata

Eseguire `node design/visual/chair-day.mjs` con il laboratorio in esecuzione. Chrome, 390 × 844, poi 1440 × 960 per le scorciatoie. Il test esegue 15 ingressi consecutivi in contesti separati, su 13 profili e due ulteriori sedute senza prenotazione. Mantiene appositamente le bozze aperte per mettere sotto pressione il recupero. Non rappresenta 15 cicli di approvazione e invio.

- A 390 px, 25 appunti, otto segnalazioni di cui due misurazioni discordanti. Nel primo test il diario occupava 2.643 px in una finestra di 458 px. Dall’estremo opposto si evitano 2.185 px di spostamento per consultare l’ultimo appunto. Per correggerlo servono due attivazioni oltre alla digitazione.
- Due correzioni successive, cinque pause e riprese, chiusura accidentale simulata, ritorno dalla conferma di scarto, pressione breve ignorata, pressione mantenuta e rilascio esterno. Le due omonime riaprono le rispettive bozze con data di nascita e note distinte.
- Verificati Alt+U e Alt+D in Chrome. Nessuna prova clinica con guanti, dispositivi odontoiatrici, tastiera virtuale, pedale o rumore. Prima della prova sul campo concordare col personale dello studio collocazione, igiene e protezione dei dispositivi. Misurare tocchi e tempo per nota, incidenti di attivazione, correzioni e tempo per ritrovare il contesto.

## Limiti rispetto al contratto di Claude

La sezione 9 suggerisce bozze locali associate a visita e paziente. Nel laboratorio una mappa in memoria distingue persona, appuntamento, nascita, data, ora e studio. Opzioni → Simula chiusura accidentale ricrea la seduta e offre ripresa o scarto con conferma. La ricarica reale elimina tutto. Nessuna persistenza, cifratura, scadenza, sincronizzazione o recupero tra dispositivi. La versione finale assegna un progressivo temporaneo a ogni nuova seduta libera avviata esplicitamente, anche a parità di paziente e studio. Prima della produzione è necessario assegnare il vero identificativo al primo appunto. Le conferme restano azioni esplicite.

Per la versione reale, distinguere dispositivi e sorgenti secondo il documento di Claude. Su telefono il microfono della tastiera di sistema potrebbe non consentire controllo diretto di pressione e rilascio, stato o coda degli ultimi risultati. Provare questa interazione solo con un motore che esponga tali eventi e attendere la conclusione effettiva prima della transizione. In mancanza di queste garanzie lasciare la tastiera disponibile. La dicitura Voce online è una sorgente di esempio, non una conferma di disponibilità del servizio o di consenso.
