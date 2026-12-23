# Pazienti, cartelle, visite e allegati: verifica del 23 dicembre 2026

## Cosa c'è davvero

| Funzione | Stato |
|---|---|
| Rubrica: ricerca, filtro per studio, archiviati, avviso omonimi | reale |
| Scheda paziente: anagrafica, allergie, anamnesi, riferimenti, foto profilo | reale |
| Visite: note, indici, sondaggio parodontale, promemoria, richiamo | reale |
| Allegati: foto, radiografie e documenti come immagini (JPEG, lato massimo 1600 px) | reale |
| Consenso firmato, storico, revoca, PDF | reale |
| Condivisione: PDF e link cifrato con scadenza e PIN | reale (il link richiede il cloud) |
| Vista per il paziente, cancellazione, schede oltre 10 anni | reale |
| Allegati PDF | non c'è: si possono allegare solo immagini |
| Collegare una foto a una visita (`Photo.visitId`) | campo previsto, nessuna schermata lo usa |
| Unire due schede doppie, spostare una visita a un altro paziente | non c'è |

## Modifiche concorrenti

I moduli di paziente e visita salvano con `src/data/rebase.ts`: confronto campo per campo tra versione aperta,
modulo e versione salvata adesso. Campi non toccati: resta il valore salvato. Stesso campo cambiato da due parti:
non si scrive niente, si mostra l'altra versione e si decide. Il testo di un campo non viene mai fuso.
Note, cronologia dei riordini e nota approvata si muovono insieme.

Se un modulo in attesa di decisione viene chiuso da un blocco o da una ricarica, il testo resta in
`sessionStorage` cifrato con la chiave dei dati (`src/ui/formDraft.ts`) e torna alla riapertura.

## Salvataggio automatico della visita

Dopo 20 secondi dall'ultima modifica e quando l'app va in background. Non segna fatto l'appuntamento.
La visita nuova finisce nell'indirizzo (`?visita=`), così una ricarica riapre la stessa.

## Da provare su dispositivi veri

- iPhone: scrivere una visita, ricevere una chiamata o cambiare app per più di un minuto con il blocco attivo, riaprire.
- iPhone: allegare una foto HEIC dalla libreria e una scattata al momento; verificare orientamento e leggibilità di una radiografia.
- Molte foto insieme (10 o più) su un telefono con poco spazio.
- Due dispositivi collegati: stessa scheda aperta su entrambi, modifiche a campi diversi e allo stesso campo.
- Cancellare un paziente con un link attivo, poi aprire il link.
