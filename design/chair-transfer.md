# Trasferire solo la nota approvata

**Studio di fattibilità, senza integrazioni.** Due superfici nella stessa scheda del laboratorio rappresentano telefono e computer. Il QR è un disegno senza contenuto utile. Nessuna fotocamera, clipboard, connessione tra dispositivi, richiesta a Supabase o postazione reale. In produzione, la schermata PC dovrebbe essere una pagina autonoma e non ricevere l’elenco, gli identificativi della cartella personale o la cronologia.

## Percorso che vale la pena testare

Aprire sul PC una pagina riconoscibile dello studio. Mostrare un codice temporaneo monouso, senza nomi né credenziali nell’indirizzo. Sul telefono verificare nome della postazione e corrispondenza del codice. Il numero di quattro cifre dell’esempio è un riscontro visivo, insufficiente per autorizzare l’accesso. Mostrare la nota già approvata e ricontrollarla se si escludono righe. Sul PC verificare **la cartella aperta nel gestionale** prima di incollare. Un collegamento corretto con la stanza sbagliata, o una cartella precedentemente aperta, restano rischi distinti.

- **Rapido.** Codice e visualizzazione hanno ciascuno una finestra di 60 secondi nella simulazione. Dopo la consegna si può terminare subito. Misurare il tempo dalla pagina già pronta alla nota disponibile, separando copia e incolla. Il traguardo di dieci secondi è un’ipotesi.
- **Turno.** Associazione dimostrativa fino a otto ore o ricaricamento. Ogni paziente richiede una nuova approvazione e un nuovo invio. Dopo 60 secondi il pannello si blocca. Cambia paziente oscura la nota e riporta alla conferma di chiusura della seduta. Alla seduta successiva servono sblocco dal telefono e conferma. La sola associazione può sopravvivere al cambio. Revoca dalla simulazione o dalle opzioni. Uscire con Torna alla nota termina anche l’associazione. Chiudere la pagina elimina il contesto in memoria.
- **Eccezioni.** QR scaduto, postazione errata o sessione interrotta richiedono un nuovo codice. Con rete interrotta o invio fallito non ripetere autonomamente il trasferimento. Verificare la ricezione prima di riprovare. Se la copia è indisponibile, la nota resta visibile fino alla chiusura o al blocco. In modalità offline il trasferimento è disabilitato. La bozza resta solo in memoria.
- **Rischio residuo.** [Windows supporta cronologia e sincronizzazione degli appunti](https://support.microsoft.com/en-us/windows/apps/using-the-clipboard). Rimuovere la nota dalla pagina non cancella copie nel sistema, nel gestionale, nelle estensioni, negli strumenti di accessibilità o nelle schermate catturate. Non promettere cancellazione remota. Valutare dispositivi gestiti e un percorso alternativo quando la clipboard è vietata.

## Possibili architetture future

| Percorso | Vantaggio da verificare | Limiti e costi |
| --- | --- | --- |
| [WebRTC DataChannel](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Using_data_channels) | Testo fra browser con trasporto cifrato. Nessun bisogno di trasmettere audio. | Serve comunque un servizio di [segnalazione e negoziazione ICE](https://webrtc.org/getting-started/peer-connections). Reti aziendali e NAT possono richiedere un relay TURN. Pagare relay, segnalazione e gestione operativa. Esempio di listino, [Cloudflare TURN](https://developers.cloudflare.com/realtime/turn/faq/) indica 1.000 GB gratuiti e 0,05 USD/GB oltre soglia. Nessun fornitore selezionato. |
| [Supabase Realtime privato](https://supabase.com/docs/guides/realtime/authorization) | Usarlo per il solo abbinamento o sperimentare Broadcast con autorizzazioni per singola sessione e destinatario. | Un canale privato richiede regole d’accesso verificate. Non equivale alla cifratura del contenuto da dispositivo a dispositivo. [Listino Realtime](https://supabase.com/docs/guides/realtime/pricing) consultato con 2 milioni di messaggi e 200 connessioni di picco sul piano Free, 5 milioni e 500 su Pro. Extra Pro di 2,50 USD per milione e 10 USD per mille connessioni di picco oltre quota. Aggiungere piano, infrastruttura e traffico applicabili. |
| Pagina temporanea con relay HTTPS o WebSocket dedicato | Possibile soluzione più semplice da diagnosticare su reti restrittive. | Il server diventa un ulteriore punto di trattamento. Progettare autorizzazione, cifratura, TTL, revoca e politiche dei log. Costi di hosting, assistenza e monitoraggio da stimare. |
| Consegna su carta o integrazione ufficiale con il gestionale | Alternativa in studi senza accesso web oppure con importazione nativa. | Carta e code di stampa richiedono gestione locale. Integrazioni diverse per fornitore, eventuali canoni e verifica dell’identità della cartella. |

I prezzi sono riferimenti pubblici indicativi in dollari. Verificare nuovamente listini, regioni, configurazione, requisiti contrattuali e trattamento dei dati prima di scegliere. Nessun costo attivato.

## Criteri prima di una sperimentazione con dati reali

1. Definire con studio e professionista scopi, autorizzazioni, durata di conservazione e responsabilità. Verificare dispositivi condivisi, condizioni dei fornitori e necessità di una valutazione privacy e sicurezza.
2. Provare con soli testi sintetici una pagina ricevente senza account personale. Credenziali temporanee limitate a una destinazione, revoca verificata dal servizio, protezione contro riutilizzo e conferma di ricezione senza contenuto nei log. Nessun dato clinico in URL, analytics, cache o notifiche.
3. Provare sospensione del browser, riapertura di una scheda, interruzione subito dopo l’invio, postazioni multiple, codice scaduto e cambio turno. Un timer locale può essere sospeso. Un PC offline potrebbe non ricevere la revoca. Richiedere limiti locali prudenti e nuove autorizzazioni al ritorno.
4. Confrontare tempi mediani e casi lenti su reti dello studio. Interrompere il test se una nota è visibile al destinatario errato. Misurare anche errori, ripetizioni, frammenti persi e tempo complessivo fino alla cartella aggiornata.
