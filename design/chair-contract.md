# In poltrona · associazione e consegna

Riferimento esaminato in sola lettura, `origin/claude/in-poltrona-architettura`, commit `ebae510`, `docs/IN-POLTRONA-ARCHITETTURA.md`, in particolare §§5, 6 e 9. Questa esplorazione aggiorna il precedente simulatore descritto in [chair-transfer.md](chair-transfer.md).

## Due superfici

**Telefono.** Identità, ritratto illustrativo o segnaposto, data di nascita e studio restano in alto mentre si scorre la nota. Scelta fra Rapido e Turno, scansione simulata e confronto di nome, sei cifre e scadenza. Confermato il destinatario, il professionista può restringere la selezione delle sezioni e deve autorizzare l'invio. L’anteprima riguarda il testo approvato. Le sezioni sono riconosciute dal formato del laboratorio. Una prosa continua viene proposta in blocco per evitare tagli arbitrari.

**Computer.** Pagina larga con invito, istruzioni e QR locale illustrativo. La postazione attende il confronto delle cifre. Con la nota ricevuta appare solo l'invito a verificare la cartella e a premere **Mostra nota**. Il testo viene montato a quel clic, in un elemento non modificabile con controllo ortografico disattivato. Disponibili copia simulata della nota o delle singole sezioni e chiusura immediata. Non esiste un elenco di note già ricevute.

La barra Telefono / Computer serve a osservare i due lati dello stesso scenario da un unico browser. La pagina PC rimane una vista locale dello stesso processo. Non è isolata come una futura pagina statica separata e il selettore del laboratorio non deve esistere sul PC reale. Nessuna lettura della fotocamera, nessun accesso alla clipboard e nessun dato attraversa la rete.

## Contratto, scelte e limiti

| Requisito | Risposta del prototipo | Da chiarire con Claude |
| --- | --- | --- |
| §9.1 parseQr e pair | Invito fittizio di 2 minuti, numero di sei cifre identico nelle due viste, destinazione da confermare o rifiutare. | Il numero è un contatore locale dimostrativo. Non costituisce autenticazione. Identità e durata della postazione vanno confermate dal servizio. |
| §9.1 send e status | Invio esplicito, arrivo nascosto, visualizzazione deliberata e stato sul telefono. | Distinguere il ritiro tecnico dalla lettura umana. Lo stato «ritirata» da solo non prova che il testo sia stato mostrato. Senza conferma specifica evitare «Nota aperta sul PC» come stato reale. |
| §9.2 sezioni | Si può limitare il testo approvato e controllare il risultato. La nota inviata non include automaticamente il profilo. | Usare identificativi stabili di sezione e versione approvata. Il solo elenco di sezioni potrebbe non identificare formato discorsivo, correzioni o ordine personalizzato. Il validatore deve autorizzare l'esatta versione e garantire riferimenti, negazioni e unità. |
| §5 durata | Nota nascosta e rimossa dalla vista dopo cinque minuti dall'invio. In turno, ritorno al blocco. Attesa di conferma limitata a dieci minuti, turno locale di otto ore. | Soglie provvisorie. Il documento combina cinque minuti sul PC e dieci minuti d'inattività del turno. È stato privilegiato il limite più breve per il contenuto. Confermare l'istante di partenza e il rapporto con la scadenza del relay. |
| Revoca | Il telefono può revocare una consegna. In turno il comando Cambia paziente oscura la nota e riporta alla chiusura della seduta. La successiva richiede sblocco e nuova autorizzazione. Il ritorno alla nota termina l'associazione. | Un PC offline potrebbe non ricevere la revoca. Non si può garantire rimozione da clipboard, cronologia, estensioni o gestionale. Il cambio di studio revoca il turno in memoria. Va garantito anche sul ricevitore reale. |
| §9.3 | Nessun QR esterno, autenticazione reale, servizio di trasferimento o archivio persistente. | Il futuro PC richiede un ingresso autonomo senza accesso al profilo, storage, cache clinica o service worker. Nessuna integrazione nel laboratorio. |

Il telefono distingue QR invalido o scaduto, rete assente, sessione scaduta, autenticazione richiesta, configurazione cloud mancante, validazione fallita e altri errori dimostrativi. La correzione di configurazione, accesso o bozza avverrà a monte. Nel simulatore Nuovo codice reimposta solo lo scenario. Una ricezione incerta richiede verifica del PC prima di riprovare.

## Critica e verifiche

Dal simulatore già aperto, tre azioni sul telefono e due sul PC per la prima copia. Scansione, conferma postazione, invio, Mostra nota e copia. In turno associato, quattro azioni dalla postazione bloccata. Sono esclusi il cambio fra viste artificiali, il tempo di lettura, l'apertura della pagina, la selezione facoltativa, il controllo della cartella e l'incolla nel gestionale. Il clic aggiuntivo Mostra nota riduce la probabilità di esposizione immediata, senza dimostrare la riservatezza dell'ambiente fisico.

Il rischio principale rimane la destinazione clinica sbagliata anche con postazione corretta. Provare due cartelle di omonimi già aperte e far confrontare nome e nascita sul telefono prima della copia. Verificare anche la leggibilità del QR alla distanza reale. Per 25 frammenti, verificare se il professionista riesce a confrontare l'ultima sezione senza perdere la prima. La selezione delle sezioni è il momento in cui una negazione potrebbe venire separata dal contesto. Escludere questo rischio nel contratto dei dati prima della produzione.

Test del componente eseguito con `node design/visual/chair-transfer.mjs`, server Vite effimero sulla porta 5192. Chrome a 390 e 1180 px, due temi. Verificati corrispondenza delle sei cifre, scadenze con orologio simulato, esclusione di una sezione, assenza del testo prima del clic, destinazione non modificabile, blocco e riapertura, revoca e undici scenari di errore. Verifica visiva dei render. Nessuna prova fra dispositivi reali o con un relay.
