# Agenda Igienista

L'agenda personale dell'igienista dentale che lavora in più studi. È un'app web
installabile sul telefono (PWA): si apre dalla schermata Home, funziona anche
senza rete e tiene tutti i dati **sul telefono, cifrati**.

## Cosa fa (versione 0.1)

- **Oggi, il giornale del giorno**: studio, numero di pazienti, orari, cosa
  preparare (dal tipo di seduta e dalle note della volta scorsa), allergie e
  avvertenze, ultima visita di ogni paziente, pause, anteprima di domani.
- **Agenda** per settimana e per giorno, filtrabile per studio, con i giorni
  fissi di ogni studio. Nuovo appuntamento con avviso di sovrapposizione.
- **Pazienti**: ricerca (anche senza accenti), foto profilo, avviso omonimi
  (stesso nome, stessa data di nascita o stesso codice fiscale).
- **Scheda paziente**: avvertenze, riferimenti, prossimi appuntamenti, storico
  pluriennale delle visite (note, placca, sanguinamento, sondaggio, richiamo),
  foto intraorali, radiografie e documenti.
- **Note della seduta**: dalla card del giornale "Segna fatta" apre le note e
  segna l'appuntamento come fatto.
- **Recap della settimana**: sedute fatte e confronto con la settimana prima,
  sedute per giorno e per studio, per tipo, nuovi pazienti, non presentati,
  richiami da fissare.
- **Notifiche**: il giornale di domani (sera), buongiorno (mattino), recap
  della domenica. Mai nomi di pazienti nel testo.
- **Sicurezza**: frase segreta + chiave di recupero, sblocco con Face ID o impronta, blocco automatico, dati
  cifrati con AES-256-GCM, backup cifrato `.agenda`, promemoria di backup.
- **Collegamento con la tua AI** (cartella `mcp/`): Claude Desktop (o ChatGPT e
  altri programmi MCP) legge l'ultimo backup sul PC, in sola lettura e con i
  pazienti anonimi. Istruzioni: [mcp/LEGGIMI.md](mcp/LEGGIMI.md).

## Sviluppo

```bash
npm install
npm run dev        # app in locale
npm test           # test (vitest)
npm run lint
npm run build      # build di produzione in dist/
```

Requisiti: Node 22. Architettura e regole per chi lavora sul codice:
[docs/ARCHITETTURA.md](docs/ARCHITETTURA.md). Spostare l'app su un indirizzo
dedicato: [docs/INDIRIZZO-DEDICATO.md](docs/INDIRIZZO-DEDICATO.md).
