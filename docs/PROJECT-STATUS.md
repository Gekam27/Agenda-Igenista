# Stato del progetto

**Aggiornato: 24/12/2026, main `9380bc6` (PR 61 unita).** Punto di partenza per chi arriva, persona o agente (Claude, Codex).
Dopo questo: [DECISIONS.md](DECISIONS.md) (regole da non riaprire), [BACKLOG.md](BACKLOG.md) (cosa resta),
[TECHNICAL-DEBT.md](TECHNICAL-DEBT.md) (limiti noti), [ARCHITETTURA.md](ARCHITETTURA.md) (codice).

Questo file dice *a che punto siamo*. Se contraddice GitHub, ha ragione GitHub: correggere qui.

## In breve

Agenda personale dell'igienista dentale che lavora in più studi. PWA per iPhone, Android e computer, dati cifrati sul
dispositivo, sincronizzazione cifrata facoltativa. Online: https://gekam27.github.io/Agenda-Igenista/

- Ogni push su `main` pubblica l'app: **unire una PR significa andare in produzione**.
- Il repository è **pubblico**: niente dati personali, password, chiavi o dati clinici veri, neanche nei test.
- Il database Supabase di produzione esiste (Francoforte, piano gratuito) ed è usato dall'app.
- La fase attuale è di consolidamento. Nessun macro progetto nuovo finché non è chiusa.

## Funzioni e stato

| Area | Stato | Dettagli |
| --- | --- | --- |
| Giornale di oggi, agenda, richiami | online | [AGENDA-RICHIAMI.md](AGENDA-RICHIAMI.md) |
| Pazienti, visite, foto, documenti, consensi | online | [PAZIENTI-E-CARTELLE.md](PAZIENTI-E-CARTELLE.md) |
| In poltrona: diario, nota rivista e approvata, sondaggio | online (PR 45, 46, 50, 51, 61) | [in-poltrona/INTERFACCIA-NORDIC.md](in-poltrona/INTERFACCIA-NORDIC.md), progetto [IN-POLTRONA-ARCHITETTURA.md](IN-POLTRONA-ARCHITETTURA.md) |
| In poltrona: trasferimento telefono-PC con QR | PR 52, non unita | richiede la migrazione 0015 |
| Studi, compensi, ECM, scadenze | online; correzioni in PR 59 | |
| Backup, esportazione, ripristino annullabile | online | [BACKUP-ED-ESPORTAZIONE.md](BACKUP-ED-ESPORTAZIONE.md), [RIPRISTINO-SICURO.md](RIPRISTINO-SICURO.md) |
| Sincronizzazione cifrata | online | [INTEGRAZIONE-SYNC.md](INTEGRAZIONE-SYNC.md), [PROTOCOLLO-SYNC.md](PROTOCOLLO-SYNC.md) |
| Scelta tra versioni in conflitto ("Da rivedere") | PR 62, approvata | [CONFLITTI-CLINICI.md](CONFLITTI-CLINICI.md) |
| Accessi, Face ID, link della scheda con PIN e revoca | online | [sicurezza/VERIFICA-ACCESSI.md](sicurezza/VERIFICA-ACCESSI.md) |
| Collegamento alla propria AI (MCP) | online, mai provato su Claude Desktop vero | [../mcp/LEGGIMI.md](../mcp/LEGGIMI.md) |
| Design Nordic Clinical | online | mancano disegni propri per alcune schermate, vedi BACKLOG |
| Notifica del mattino ad app chiusa | **scollegata**: codice pronto, mancano le chiavi sul server | BACKLOG |
| Organizzazioni, abbonamenti, Stripe | solo schema e funzioni, **nessuna schermata, non attivi** | [PIATTAFORMA.md](PIATTAFORMA.md) |

## PR aperte

| PR | Contenuto | Stato e dipendenze |
| --- | --- | --- |
| 62 | Schermata "Da rivedere" | approvata, in corso di unione |
| 59 | Compensi corretti e conservati se si elimina un paziente | approvata, ultima della sequenza. Porta Dexie alla v9, **senza ritorno**: backup prima |
| 65 | Ripristino "vince il cloud" senza appuntamenti rimasti senza paziente | attende l'approvazione di Mario; dopo la 62 |
| 63 | Migrazioni Supabase automatiche | attende l'approvazione di Mario e le sue credenziali. Unirla non tocca il database |
| 52 | Trasferimento con QR | attende le prove su dispositivi veri; la 0015 non va in produzione prima |
| 64 | Prova d'insieme | **mai da unire**; si chiude dopo i merge |

Unite: tutte le altre fino alla 61. Nessuna issue e nessun commento di PR senza risposta (verificato il 24/12/2026).

## Numeri condivisi

| Cosa | Su main | Prenotati | Primo libero |
| --- | --- | --- | --- |
| Versione Dexie | 8 | 9 (PR 59), 10 (protezione bozze In poltrona) | 11 |
| Migrazione SQL | 0014 e 0016 | 0015 (PR 52), 0017 (protezione bozze) | 0018 |
| `SYNC_PROTOCOL` dell'app | 3 | | `min_protocol` sul server resta 1 |

Quali migrazioni siano davvero in produzione **non è verificato**: lo dirà l'operazione `stato` della PR 63. La 0016 non è applicata.

## Lavoro in corso

- Unione di 62 e 59, poi revisione indipendente dell'app completa.
- Protezione, recupero e sincronizzazione delle bozze In poltrona non ancora approvate, separate dalle note definitive.
- Allineamento della PR 52 a main.
- Manutenzioni: informativa sulle copie di recupero locali, dipendenze, cancellazioni dirette.

## Come si lavora

- Un ramo e una PR per argomento. **Nessun merge senza l'approvazione esplicita di Mario**, uno alla volta, con CI e pubblicazione controllate dopo ciascuno.
- Claude segue dati, sicurezza e correttezza. Codex segue design e aspetto: CSS, token e layout non si toccano senza accordo.
- Controlli: `npm ci`, `npm run lint`, `npx tsc -b`, `npm test`, `npm run build`, `npm run e2e`, `npm run db:test`. La CI li ripete.
- Test esclusi di proposito: S14 (`src/sync/review-sync-c.test.ts`, `it.fails`, vedi DECISIONS), la prova di memoria che richiede `--expose-gc`, due prove e2e fuori da Chromium.
- Documento nuovo solo se l'argomento non ne ha già uno. Lo stato va qui, i dettagli nel documento dell'area.

## Rami con lavoro non ancora su main

| Ramo | Contenuto | Cosa farne |
| --- | --- | --- |
| `codex/oggi-concepts` | laboratorio di design: DESIGN.md, prototipi, `design/chair-contract.md`, prove visive | **tenere**, è il riferimento di Codex |
| rami delle PR 52, 59, 62, 63, 65 | vedi sopra | tenere fino all'unione |
| `claude/in-poltrona-architettura` | progetto tecnico | portato su main con questa PR, poi eliminabile |
| `claude/in-poltrona-fase4` e `-a1`, `-a2`, `-a3` | pezzi confluiti nella PR 52 | eliminabili dopo la 52 |
| `claude/project-thread-afuqj9`, `feat/app-v1`, `feat/grafica-v0.1.1` | storia iniziale, già unita con le PR 8, 1, 2 | eliminabili solo con il sì di Mario |

Tutti gli altri rami sono già contenuti in `main`. La copia di lavoro di Codex sul Mac non ha modifiche a rischio:
i tre commit solo locali sono superati o hanno lo stesso contenuto di commit già pubblicati. Deve però ripartire da `main` aggiornato.

## Conversazioni di lavoro

Lette tutte e 42. Le decisioni sono in DECISIONS, il lavoro rimasto in BACKLOG.

**Aperte, lavoro in corso o attesa di Mario**: Proteggere le bozze di In poltrona; Provare insieme tutte le PR;
Progettare la nuova modalità In poltrona (PR 52); Automatizzare le migrazioni Supabase (PR 63); Verificare
sincronizzazione, conflitti e offline (PR 62, 65); Verificare studi, compensi e amministrazione (PR 59); Verificare pazienti,
cartelle e allegati (una decisione sui consensi); Consolidare inventario, stato e backlog.

**Archiviabili, lavoro online**: Verificare backup e ripristino; Verificare mobile, accessibilità e prestazioni;
Verificare accessi e isolamento dei dati; Pubblicare il design Nordic Clinical; Rivedere il frontend di Codex;
Collegare Nordic Clinical a In poltrona.

**Archiviabili, seguito nel backlog**: Rendere l'app multi-utente con abbonamenti; Progettare la sicurezza della versione
pubblica; Preparare l'apertura della società; Disegnare onboarding, prezzi e sito; Preparare documenti legali e privacy;
Preparare la beta con le igieniste; Pianificare le svolte dell'app.

**Argomenti trattati più volte** (vale l'ultima della riga):

| Argomento | Conversazioni, dalla più vecchia |
| --- | --- |
| Sincronizzazione | Sincronizzare i dati tra dispositivi; Rendere affidabili dati e sincronizzazione; Verificare sincronizzazione, conflitti e offline |
| Sicurezza | Proteggere i dati dei pazienti; Progettare la sicurezza della versione pubblica; Verificare accessi e isolamento dei dati |
| In poltrona | Aggiungere modalità poltrona e sondaggio; Riparare la dettatura; Riordinare da sole le note dettate; Progettare la nuova modalità In poltrona; Collegare Nordic Clinical a In poltrona |
| Design | Progettare la grafica ("Alba"); Pubblicare il design Nordic Clinical |
