# Decisioni

Scelte già prese, con il motivo. **Non si riaprono senza Mario.** Se una cambia, si aggiunge la nuova e si segna la vecchia
come superata, senza cancellarla. Decisioni ancora da prendere: [BACKLOG.md](BACKLOG.md), sezione 1.

## Regole di lavoro

| Data | Decisione | Motivo o conseguenza |
| --- | --- | --- |
| 14/12/2026 | Un thread specializzato per argomento, commit e push frequenti | il lavoro non si perde se si interrompe |
| 19/12/2026 | Dalla PR 39 ogni merge richiede l'approvazione esplicita di Mario | unire pubblica in produzione |
| 19/12/2026 | Solo servizi gratuiti per ora | i costi arrivano quando il progetto è chiaro |
| 19/12/2026 | Codex è responsabile del design, Claude di dati, sicurezza e correttezza | CSS, token e layout non si toccano senza accordo |
| 23/12/2026 | Niente dati clinici veri nelle prove; password e token mai in chat | repository e registri sono pubblici |
| 23/12/2026 | Database di produzione modificato solo con approvazione, e in futuro solo dalla pipeline (PR 63) | fine del copia e incolla nel SQL Editor |
| 24/12/2026 | Prima si consolida; il progetto finanziario non parte. Società, abbonamenti, legale, marchio, beta e vendita restano nel backlog | |

## Prodotto

| Data | Decisione | Motivo o conseguenza |
| --- | --- | --- |
| 14/12/2026 | App web installabile (PWA), non negli store | un solo codice, aggiornamenti immediati |
| 14/12/2026 | Frase segreta di almeno 8 caratteri; blocco all'apertura facoltativo e spento all'inizio | uso rapido durante il lavoro |
| 14/12/2026 | Nessuna AI dentro l'app: si collega la propria (MCP), sempre con pazienti anonimi | nessun costo e nessun nome all'esterno |
| 14/12/2026 | Link della scheda cifrato, con scadenza, numero di aperture e PIN | |
| 19/12/2026 | L'app diventerà un prodotto per igieniste, poi per dentisti | vedi BACKLOG, sezione 5 |
| 23/12/2026 | Nordic Clinical è il design dell'app | sostituisce "Alba" (14/12/2026, superata) |

## Dati e sincronizzazione

| Data | Decisione | Motivo o conseguenza |
| --- | --- | --- |
| 14/12/2026 | Tutto cifrato sul dispositivo; il server vede solo testo cifrato. Supabase a Francoforte, secondo fattore obbligatorio | |
| 19/12/2026 | Cifratura mista per la futura versione pubblica | [MODELLO-CIFRATURA](sicurezza/MODELLO-CIFRATURA.md); non attiva oggi |
| 19/12/2026 | P1-P5: conflitti conservati, paziente cancellato con dati nuovi, file immutabili, ripristino annullabile, protocollo minimo | [CONSOLIDAMENTO-DATI](CONSOLIDAMENTO-DATI.md). Nessun testo clinico viene fuso da solo |
| 19/12/2026 | Niente orologio logico ibrido (HLC) | con i conflitti conservati aggiunge complessità senza beneficio |
| 19/12/2026 | S14 resta un fallimento atteso | la lapide nel cloud non può contenere dati del paziente cancellato (GDPR); la perdita viene dichiarata |
| 19/12/2026 | `min_protocol` resta 1 e `LEGACY_BLOB_WRITE` attivo finché tutti i dispositivi non sono aggiornati | dispositivi vecchi non bloccati |
| 23/12/2026 | Eliminare un paziente conserva compensi e storico economico, separati dai dati clinici e identificativi | [LAVORO-COMPENSI](LAVORO-COMPENSI.md); i report passati non cambiano |

Regole di codice che ne derivano:

- Ogni scrittura cifrata controlla la cassaforte **nella propria transazione** (`writeGuard`).
- I moduli salvano con `savePatientEdit` e `saveVisitEdit`, passando l'`updatedAt` caricato: mai `save({...form})`.
- Un paziente si elimina dall'interfaccia solo con `deletePatient` (`src/share/deletePatient.ts`), che prima revoca i link.
- Con le regole RLS un aggiornamento non permesso tocca zero righe **senza errore**: usare `.select()` e controllare.
- Le nuove migrazioni dichiarano i permessi in modo esplicito e si possono rieseguire.
- Le tabelle cifrate nuove non richiedono più SQL (dalla 0009).

## Consensi

| Data | Decisione | Motivo o conseguenza |
| --- | --- | --- |
| 23/12/2026 | La condivisione è bloccata se il consenso per quella finalità è negato o revocato; le finalità restano separate | la revoca chiude anche i link già mandati |
| 23/12/2026 | Consenso assente è distinto da negato: si condivide solo con una dichiarazione esplicita, registrata | lettura di Claude della decisione di Mario |
| 23/12/2026 | Una revoca è una riga nuova, mai una modifica di quella firmata | due revoche in parallelo restano entrambe |

## In poltrona

| Data | Decisione | Motivo o conseguenza |
| --- | --- | --- |
| 14/12/2026 | Nessun audio salvato; per Safari la dettatura chiede un consenso esplicito | Safari può usare i server di Apple |
| 22/12/2026 | Gli appunti "Solo personale" non escono mai: né nota, PDF, AI, MCP, link, trasferimento | la regola vive nel dominio, non nell'interfaccia |
| 22/12/2026 | Regole locali, nessun modello generativo o servizio esterno | nessuna informazione clinica inventata |
| 22/12/2026 | Si normalizzano solo i numeri inequivocabili ("diciotto per cento" diventa 18%), conservando l'originale e segnalando i dubbi | |
| 22/12/2026 | In cartella entra solo la nota approvata con "Approvo la nota" | |
| 22/12/2026 | Trasferimento al PC con QR monouso, senza accesso all'account dal PC | PR 52 |
| 23/12/2026 | La 0015 non va in produzione e la PR 52 resta aperta fino alle prove su dispositivi veri | |
| 23/12/2026 | Bozze non approvate solo locali: accettato **temporaneamente** | soluzione nella PR 68, da approvare: copia cifrata separata dalle note definitive |
