# Agenda Igienista

L'agenda personale dell'igienista dentale che lavora in più studi. È un'app web
installabile sul telefono (PWA): si apre dalla schermata Home, funziona anche
senza rete e tiene i dati **sul dispositivo, cifrati**. Se si vuole, li sincronizza
tra telefono e computer: il server vede solo testo cifrato.

**Per chi arriva ora**: [stato del progetto](docs/PROJECT-STATUS.md),
[cosa resta da fare](docs/BACKLOG.md), [decisioni prese](docs/DECISIONS.md),
[limiti noti](docs/TECHNICAL-DEBT.md).

## Cosa fa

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
- **In poltrona**: appunti brevi scritti o dettati, che l'app ordina in una nota da
  rivedere e approvare; sondaggio parodontale completo.
- **Richiami**: chi richiamare, con messaggio WhatsApp o chiamata.
- **Condivisione e consensi**: informativa e consenso firmati, scheda in PDF o con
  link cifrato a scadenza, revocabile.
- **Lavoro**: studi, compensi, crediti ECM e scadenze professionali.
- **Sincronizzazione cifrata** facoltativa, con secondo fattore obbligatorio.
- **Recap della settimana**: sedute fatte e confronto con la settimana prima,
  sedute per giorno e per studio, per tipo, nuovi pazienti, non presentati,
  richiami da fissare.
- **Notifiche**: il giornale di domani (sera), buongiorno (mattino), recap
  della domenica. Mai nomi di pazienti nel testo.
- **Sicurezza**: frase segreta + chiave di recupero, sblocco con Face ID o impronta, blocco automatico, dati
  cifrati con AES-256-GCM, backup cifrato `.agenda`, promemoria di backup.
- **Collegamento con la tua AI** (cartella `mcp/`): Claude Desktop (o ChatGPT e
  altri programmi MCP) legge l'agenda dal cloud o dall'ultimo backup, con i
  pazienti anonimi. Può solo aggiungere note suggerite. Istruzioni: [mcp/LEGGIMI.md](mcp/LEGGIMI.md).

## Sviluppo

```bash
npm install
npm run dev        # app in locale
npm test           # test (vitest)
npm run lint
npm run build      # build di produzione in dist/
npm run e2e        # prove nel browser (Playwright)
npm run db:test    # migrazioni e regole di accesso (serve PostgreSQL)
```

Requisiti: Node 22. Architettura e regole per chi lavora sul codice:
[docs/ARCHITETTURA.md](docs/ARCHITETTURA.md). Spostare l'app su un indirizzo
dedicato: [docs/INDIRIZZO-DEDICATO.md](docs/INDIRIZZO-DEDICATO.md).
