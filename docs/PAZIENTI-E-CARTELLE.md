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

## Consenso e condivisione

Regole in `src/domain/informativa.ts`, chiusura dei link in `src/share/consentLinks.ts` e `consentGuard.ts`.

| Consenso alla condivisione | PDF e link nuovi | Link già mandati |
|---|---|---|
| dato | sì, a dentista e ortodontista | restano aperti |
| assente (nessuna firma), oppure destinatario «altro» | solo se l'igienista dichiara di averlo raccolto in altro modo; resta scritto nel registro | restano aperti |
| negato o revocato | bloccati | si chiudono sul server |

- Ogni finalità è separata e si revoca da sola. Il no alle foto toglie foto e radiografie dall'invio (non i documenti)
  e chiude i link che ne contengono. Il no ai promemoria non tocca la condivisione.
- Una revoca è una riga a parte in `consents` (`revokes`), mai una modifica della firma: due revoche fatte senza rete
  su due dispositivi restano entrambe. `follows` dice cosa si sapeva firmando, così l'orologio sbagliato non conta.
- Un link risulta chiuso solo se il server conferma. Se non si riesce, la scheda lo dice e si riprova dopo ogni sincronizzazione.
- Un nuovo sì non riapre i link di prima. L'invio si annota prima di aprire il foglio di condivisione.
- Le versioni vecchie dell'app leggono una revoca come un nuovo consenso con quel no: avvisano, ma non bloccano.

Limiti: un PDF già mandato non si può ritirare. Un link creato con un altro account cloud si revoca solo da quello.
Ripristinare un backup vecchio scegliendo «vince il backup» riporta anche i consensi a quella data.
Aggiungere foto alla scheda e mandare i messaggi di richiamo non controllano ancora i rispettivi consensi.

## Da provare su dispositivi veri

- iPhone: mandare un link da WhatsApp, revocare la condivisione in modalità aereo, tornare in rete e riaprire il link.

- iPhone: scrivere una visita, ricevere una chiamata o cambiare app per più di un minuto con il blocco attivo, riaprire.
- iPhone: allegare una foto HEIC dalla libreria e una scattata al momento; verificare orientamento e leggibilità di una radiografia.
- Molte foto insieme (10 o più) su un telefono con poco spazio.
- Due dispositivi collegati: stessa scheda aperta su entrambi, modifiche a campi diversi e allo stesso campo.
- Cancellare un paziente con un link attivo, poi aprire il link.
