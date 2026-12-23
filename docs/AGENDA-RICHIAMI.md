# Agenda, appuntamenti e richiami: verifica di dicembre 2026

Solo dati inventati. Test: `src/domain/agendaQa.test.ts`, `src/domain/recalls.test.ts`,
`e2e/agenda-piu-dispositivi.spec.ts`, `e2e/agenda.spec.ts`, `e2e/nordic-agenda.spec.ts`, `e2e/richiami.spec.ts`.

## Cosa c'è

| Funzione | Dove | Stato |
|---|---|---|
| Settimana, giorno, filtro per studio, avviso di sovrapposizione | `pages/Agenda.tsx` | funziona |
| Nuovo, sposta, stato, elimina | `pages/AppointmentForm.tsx`, `domain/appointments.ts` | funziona |
| Giornale del giorno, da preparare, pause | `pages/Oggi.tsx`, `domain/giornale.ts`, `domain/brief.ts` | funziona |
| Lista richiami, giorni proposti, WhatsApp, chiamata | `pages/Recalls.tsx`, `domain/recalls.ts`, `domain/recallDays.ts` | funziona; l'invio lo fa l'utente da WhatsApp |
| Notifiche con app aperta | `notifications/` | funziona nei test, da provare su telefono |

## Regole

- **Ultima seduta**: la visita più recente fino a oggi, oppure un appuntamento "fatto" più recente senza note.
  Un "prossimo richiamo" scritto prima vale ancora solo se è per un mese successivo a quella seduta.
- Lista richiami, Recap, esportazione per l'AI, collegamento MCP e scheda paziente usano la stessa regola (`lastSession`, `recallDue`).
- **Modifica di un appuntamento**: si salvano solo i campi cambiati, sulla versione attuale. Giorno, ora, durata e
  studio vanno insieme. Se lo stesso campo è cambiato altrove, il modulo avvisa e mostra l'altro valore; il
  secondo Salva conferma. Un appuntamento o un paziente eliminato non ricompare.
- Un appuntamento con una visita collegata non può passare a un altro paziente.
- **Da preparare**: la spunta è legata alla voce (id), non alla posizione.

## Limiti noti

- La sovrapposizione è un avviso, non un blocco. Due telefoni offline possono fissare la stessa ora: dopo la
  sincronizzazione l'agenda la segnala, ma non parte alcun avviso.
- I giorni proposti nei messaggi di richiamo non sono riservati: più pazienti possono ricevere lo stesso orario.
- "Prenotato altrove" resta valido finché non cambia la scadenza, cioè fino alla seduta successiva.
- Una sovrapposizione a cavallo della mezzanotte tra due giorni non viene cercata.

## Da provare su dispositivi veri

- WhatsApp e chiamata da iPhone e Android, compresi i numeri con prefisso separato.
- Notifiche di mattina, sera e domenica con l'app installata.
- La stessa modifica da telefono e computer con la sincronizzazione vera.

## Prestazioni

La lista richiami legge tutto lo storico solo nelle colonne in chiaro (`appointments.slots`, `visits.dates`) e decifra
la sola ultima visita di ogni paziente. Con 2.000 pazienti, 10.000 visite e 10.000 appuntamenti inventati, in Node,
la preparazione dei dati passa da circa 1,2 a 0,4 secondi.
