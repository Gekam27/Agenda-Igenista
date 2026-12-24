# Debito tecnico e limiti noti

Difetti e limiti conosciuti, non corretti. Aggiornato: 24/12/2026. Il lavoro pianificato è in [BACKLOG.md](BACKLOG.md).
Gravità: **alta** = possibile perdita di dati o rischio di sicurezza; **media** = disagio reale; **bassa** = raro o solo manutenzione.

## Dati e sincronizzazione

| Gravità | Limite | Che cosa fare oggi | Fonte |
| --- | --- | --- | --- |
| Alta | Due dispositivi senza rete cambiano uno la frase segreta e l'altro la chiave di recupero: un cambio si perde | sincronizzare subito dopo ogni cambio | [VERIFICA-ACCESSI](sicurezza/VERIFICA-ACCESSI.md) |
| Alta | Le bozze In poltrona non approvate vivono solo sul dispositivo: né cloud né backup | approvare la nota a fine seduta. Risolto dalla PR 68, da approvare | [INTERFACCIA-NORDIC](in-poltrona/INTERFACCIA-NORDIC.md) |
| Media | S14: un telefono modifica un paziente e lo cancella prima di sincronizzare; se un altro lo fa tornare con dati nuovi, quella modifica non c'è più. Il conflitto lo dichiara | scelta voluta, vedi DECISIONS | [PAZIENTE-CANCELLATO](PAZIENTE-CANCELLATO.md) |
| Media | Un salvataggio che parte dopo il blocco automatico fallisce | sbloccare e salvare di nuovo | [INTEGRAZIONE-SYNC](INTEGRAZIONE-SYNC.md) |
| Media | Stesso pagamento registrato su due telefoni senza rete: resta doppio | controllare l'elenco dei pagamenti | [LAVORO-COMPENSI](LAVORO-COMPENSI.md) |
| Media | Documenti di Lavoro: se lo stesso documento cambia su un altro dispositivo mentre lo si modifica, nessun avviso | non modificarlo su due dispositivi insieme | revisione finale |
| Bassa | Dopo "vince il cloud" può restare, cifrata e nascosta, la seduta In poltrona di un paziente che non c'è più | | revisione finale |
| Bassa | Dopo un ricollegamento, riscrivere dal PC il riepilogo AI crea un falso conflitto | scegliere una delle due versioni | revisione finale |
| Bassa | Due moduli sullo stesso record nella stessa scheda: vince l'ultimo | | |
| Bassa | Record oltre 1 milione di caratteri rifiutato dal cloud, segnalato, gli altri passano | | [INTEGRAZIONE-SYNC](INTEGRAZIONE-SYNC.md) |
| Bassa | File di caricamenti interrotti mai tolti del tutto dal cloud | | [FILE-IMMUTABILI](FILE-IMMUTABILI.md) |
| Bassa | Il controllo del protocollo minimo non copre il deposito dei file | | [PROTOCOLLO-SYNC](PROTOCOLLO-SYNC.md) |
| Bassa | Pazienti eliminati prima della PR 59: i loro compensi non si recuperano | | [LAVORO-COMPENSI](LAVORO-COMPENSI.md) |
| Bassa | Un'app non aggiornata che elimina un paziente o fa vincere un suo backup perde le righe dei compensi | aggiornare tutti i dispositivi | idem |
| Media | Ripristino "vince il cloud" subito dopo un'eliminazione altrui: può restare un appuntamento senza paziente | risolto dalla PR 65, da approvare; dopo resta solo il caso senza più copie di recupero | [PAZIENTE-CANCELLATO](PAZIENTE-CANCELLATO.md) |
| Bassa | `patients.remove` e `visits.remove` non passano da `writeGuard` | lapide isolata, nessun dato perso. Risolto dalla PR 67, da approvare | PR 67 |

## Sicurezza

| Gravità | Limite | Fonte |
| --- | --- | --- |
| Alta | Cambiare la frase segreta non cambia la chiave dei dati: vecchi backup e PC già collegati si aprono con la frase di prima | [VERIFICA-ACCESSI](sicurezza/VERIFICA-ACCESSI.md) |
| Alta | L'indirizzo `github.io` è condiviso con gli altri siti dello stesso account GitHub | [INDIRIZZO-DEDICATO](INDIRIZZO-DEDICATO.md) |
| Media | Indirizzo push libero: da limitare prima di aprire le registrazioni | [VERIFICA-ACCESSI](sicurezza/VERIFICA-ACCESSI.md) |
| Media | Piano gratuito Supabase: nessun backup automatico, sospensione dopo una settimana senza uso | [PIATTAFORMA](PIATTAFORMA.md) |
| Media | Il link di un paziente che non è nel backup ripristinato non si può più revocare fino alla scadenza | revisione finale; vedi PR 69 |
| Media | L'aggiunta di foto e i messaggi di richiamo non controllano il consenso negato | BACKLOG D8 |
| Media | `main` non protetto su GitHub | BACKLOG D10 |
| Media | Le copie di recupero scadute si tolgono solo aprendo le Impostazioni o al ripristino dopo: possono superare i 30 giorni. Risolto dalla PR 67, da approvare | [RIPRISTINO-SICURO](RIPRISTINO-SICURO.md) |
| Bassa | Il testo cifrato di un link scaduto resta sul server fino al link successivo; non si apre | [VERIFICA-ACCESSI](sicurezza/VERIFICA-ACCESSI.md) |
| Bassa | I 30 giorni massimi di un link si calcolano da un'ora scritta dal client | idem |
| Bassa | Quattro avvisi moderati di `npm audit`, solo strumenti di build. Risolti dalla PR 67, da approvare | PR 67 |

## Funzioni incomplete

| Limite | Fonte |
| --- | --- |
| Organizzazioni e abbonamenti solo nel database; `org_access` in sola lettura non fatto rispettare; registro degli accessi solo progettato | [PIATTAFORMA](PIATTAFORMA.md) |
| Notifica del mattino ad app chiusa scollegata (`VITE_VAPID_PUBLIC_KEY` assente, l'app la nasconde) | BACKLOG D12 |
| Sovrapposizioni solo segnalate, non a cavallo della mezzanotte; i giorni proposti per i richiami non si prenotano | [AGENDA-RICHIAMI](AGENDA-RICHIAMI.md) |
| Niente allegati PDF, unione di pazienti doppi, spostamento di una visita; `Photo.visitId` esiste ma nessuna schermata lo usa | [PAZIENTI-E-CARTELLE](PAZIENTI-E-CARTELLE.md) |
| In poltrona: stampa, forma discorsiva, allegati, cronometro | [INTERFACCIA-NORDIC](in-poltrona/INTERFACCIA-NORDIC.md) |

## Prestazioni (misurate con 2.000 pazienti)

- Richiami: circa 44.000 elementi nella pagina, 4-5 secondi.
- Privacy decifra tutte le visite, circa 2 secondi. Recap, circa 2 secondi.

Dettagli: [VERIFICA-MOBILE-ACCESSIBILITA.md](VERIFICA-MOBILE-ACCESSIBILITA.md).

## Codice

- `src/sync/engine.ts` (circa 1.600 righe) e `src/data/dexieStore.ts` (circa 1.900) concentrano troppa logica. Dividerli solo con i test di simulazione verdi e nessuna altra PR aperta su quei file.
- `date-fns` è tra le dipendenze ma non è mai importato (tolto dalla PR 67). `axe-core` e `workbox-core` sembrano inutilizzati ma servono.
- `src/ui/TreatmentChip.tsx` non è usato da nessuna schermata: verificare con Codex prima di toglierlo.
- 72 esportazioni usate solo nel proprio file: innocue.
- `npm run lint` termina senza errori, con pochi avvisi (`Studios.tsx`, alcuni test).

## Mai verificato dal vero

Blocco, Face ID e sincronizzazione non hanno prove automatiche su WebKit, il motore di Safari. Hanno solo prove automatiche: dettatura su iPhone e Android, Face ID su dispositivo, collegamento MCP su Claude Desktop,
Android fisico. Non si sa quali migrazioni siano presenti in produzione. L'elenco delle prove è nel BACKLOG, sezione 3.
