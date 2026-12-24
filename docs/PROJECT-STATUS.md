# Stato del progetto

**Aggiornato: 24/12/2026, main `d906278` (PR 59 unita).** Punto di partenza per chi arriva, persona o agente (Claude, Codex).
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
| Studi, compensi, ECM, scadenze | online; i compensi restano se si elimina un paziente | [LAVORO-COMPENSI.md](LAVORO-COMPENSI.md) |
| Backup, esportazione, ripristino annullabile | online | [BACKUP-ED-ESPORTAZIONE.md](BACKUP-ED-ESPORTAZIONE.md), [RIPRISTINO-SICURO.md](RIPRISTINO-SICURO.md) |
| Sincronizzazione cifrata | online | [INTEGRAZIONE-SYNC.md](INTEGRAZIONE-SYNC.md), [PROTOCOLLO-SYNC.md](PROTOCOLLO-SYNC.md) |
| Scelta tra versioni in conflitto ("Da rivedere") | online | [CONFLITTI-CLINICI.md](CONFLITTI-CLINICI.md) |
| Accessi, Face ID, link della scheda con PIN e revoca | online | [sicurezza/VERIFICA-ACCESSI.md](sicurezza/VERIFICA-ACCESSI.md) |
| Collegamento alla propria AI (MCP) | online, mai provato su Claude Desktop vero | [../mcp/LEGGIMI.md](../mcp/LEGGIMI.md) |
| Design Nordic Clinical | online | mancano disegni propri per alcune schermate, vedi BACKLOG |
| Notifica del mattino ad app chiusa | **scollegata**: codice pronto, mancano le chiavi sul server | BACKLOG |
| Organizzazioni, abbonamenti, Stripe | solo schema e funzioni, **nessuna schermata, non attivi** | [PIATTAFORMA.md](PIATTAFORMA.md) |

## PR aperte

Tutte attendono l'approvazione di Mario. Ordine consigliato: 69, 65, 67, 68, 66, 63
(con `MIGRAZIONI_AUTOMATICHE` non impostata) e per ultima la 52.

| PR | Contenuto | Dipendenze e avvertenze |
| --- | --- | --- |
| 69 | Difetti di `main` trovati dalla revisione indipendente: ripristino, compensi, link, In poltrona, collegamento AI | prima delle altre |
| 65 | Ripristino "vince il cloud" senza appuntamenti rimasti senza paziente | dopo la 69 |
| 67 | Manutenzioni: informativa e copie di recupero scadute, dipendenze, cancellazioni protette | dopo la 65: toccano entrambe `dexieStore.ts` |
| 68 | Appunti di In poltrona non approvati protetti in backup e sincronizzazione | corretta dopo la revisione, da riallineare dopo la 69. Dexie v10: backup prima e tutti i dispositivi aggiornati. Un'app più vecchia riapre comunque il database e ignora la tabella nuova (provato con v8 e v9) |
| 66 | Questi documenti | da aggiornare dopo ogni merge |
| 63 | Migrazioni Supabase automatiche | servono le credenziali di Mario. Unirla non tocca il database finché la variabile `MIGRAZIONI_AUTOMATICHE` non vale `attive` |
| 52 | Trasferimento con QR | prove su dispositivi veri. **Con `MIGRAZIONI_AUTOMATICHE` attiva, unirla applica la 0015 in produzione** |

Tutte le altre sono unite, tranne la 64 (prova d'insieme), chiusa senza unirla. Nessuna issue aperta.

## Numeri condivisi

| Cosa | Su main | Prenotati | Primo libero |
| --- | --- | --- | --- |
| Versione Dexie | 9 | 10 (PR 68) | 11 |
| Migrazione SQL | 0014 e 0016 | 0015 (PR 52) | 0017 |
| `SYNC_PROTOCOL` dell'app | 3 | | `min_protocol` sul server resta 1 |

Quali migrazioni siano davvero in produzione **non è verificato**: lo dirà l'operazione `stato` della PR 63. La 0016 non è applicata.

## Lavoro in corso

Nessuno sviluppo aperto: si attendono le approvazioni di Mario e le prove sui dispositivi ([BACKLOG.md](BACKLOG.md)).

## Revisione indipendente (24/12/2026)

**Esito: `main` non ha difetti che impediscano l'uso.** I difetti trovati su `main` sono corretti nella PR 69, quelli delle PR 68 e 52 nei loro rami.
I limiti rimasti sono in [TECHNICAL-DEBT.md](TECHNICAL-DEBT.md).

- `main` da solo: 4.398 test passati.
- `main` con 69, 65, 67, 68, 66, 63 e 52 insieme: 4.713 test passati, S14 fallito come previsto, 5 saltati; 68 prove nel browser su Chrome; migrazioni SQL provate con i due modelli di permessi; build e lint a posto.
- Nessuna parte simulata nei percorsi usati dall'app pubblicata.
- Conflitti attesi durante i merge: 65 con 68, 69 con 68, 67 e 68 con 52. Dopo ogni merge si riallinea la PR successiva.
- Non verificato: il sito pubblicato non è stato aperto davvero (solo il lavoro di pubblicazione è stato controllato). Il resto richiede dispositivi veri, BACKLOG sezione 3.

## Come si lavora

- Un ramo e una PR per argomento. **Nessun merge senza l'approvazione esplicita di Mario**, uno alla volta, con CI e pubblicazione controllate dopo ciascuno.
- Claude segue dati, sicurezza e correttezza. Codex segue design e aspetto: CSS, token e layout non si toccano senza accordo.
- Controlli: `npm ci`, `npm run lint`, `npx tsc -b`, `npm test`, `npm run build`, `npm run e2e`, `npm run db:test`. La CI li ripete.
- Test esclusi di proposito: S14 (`src/sync/review-sync-c.test.ts`, `it.fails`, vedi DECISIONS), la prova di memoria che richiede `--expose-gc`, due prove e2e fuori da Chromium.
- Mai eseguiti in CI: integrazione ed e2e della PR 52 contro lo stack Supabase locale (`npm run e2e:poltrona-stack`), da lanciare a mano.
- Documento nuovo solo se l'argomento non ne ha già uno. Lo stato va qui, i dettagli nel documento dell'area.

## Rami con lavoro non ancora su main

| Ramo | Contenuto | Cosa farne |
| --- | --- | --- |
| `codex/oggi-concepts` | laboratorio di design: DESIGN.md, prototipi, `design/chair-contract.md`, prove visive | **tenere**, è il riferimento di Codex |
| rami delle PR 52, 63, 65, 67, 68 | vedi sopra | tenere fino all'unione |
| `claude/in-poltrona-architettura` | progetto tecnico | portato su main dalla PR 66, poi eliminabile |
| `claude/in-poltrona-fase4` e `-a1`, `-a2`, `-a3` | pezzi confluiti nella PR 52 | eliminabili dopo la 52 |
| `claude/project-thread-afuqj9`, `feat/app-v1`, `feat/grafica-v0.1.1` | storia iniziale, già unita con le PR 8, 1, 2 | eliminabili solo con il sì di Mario |

Tutti gli altri rami sono già contenuti in `main`. La copia di lavoro di Codex sul Mac non ha modifiche a rischio:
i tre commit solo locali sono superati o hanno lo stesso contenuto di commit già pubblicati. Deve però ripartire da `main` aggiornato.

## Conversazioni di lavoro

Lette tutte. Le decisioni sono in DECISIONS, il lavoro rimasto in BACKLOG.

**Aperte, lavoro in corso o attesa di Mario**: Revisionare l'app integrata in modo indipendente (PR 69); Proteggere le bozze di
In poltrona (PR 68); Chiudere le manutenzioni tecniche rimaste (PR 67); Progettare la nuova modalità In poltrona (PR 52);
Automatizzare le migrazioni Supabase (PR 63); Verificare sincronizzazione, conflitti e offline (PR 65); Verificare pazienti,
cartelle e allegati (decisione D8 sui consensi); Consolidare inventario, stato e backlog (PR 66).

**Archiviabili, lavoro online**: Verificare backup e ripristino; Verificare mobile, accessibilità e prestazioni;
Verificare accessi e isolamento dei dati; Pubblicare il design Nordic Clinical; Rivedere il frontend di Codex;
Collegare Nordic Clinical a In poltrona; Verificare studi, compensi e amministrazione; Provare insieme tutte le PR.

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
