# Paziente cancellato con dati nuovi altrove (P2)

Stato: implementato sul ramo `claude/paziente-cancellato`, che si appoggia a P1
(`claude/conflitti-clinici`, PR 41). Nessuna migrazione SQL e nessuna nuova versione Dexie.

## Il problema

A cancella un paziente. B, offline o nello stesso momento, gli registra una seduta nuova (o
corregge una seduta che A conosceva). Prima: la seduta restava nel database ma il paziente no,
quindi l'app non la mostrava più. Un dato clinico spariva alla vista senza che nessuno l'avesse
deciso.

## Invariante

Un dato clinico creato o modificato senza aver visto la cancellazione del suo paziente non viene
mai cancellato né nascosto automaticamente. Una cancellazione confermata dall'utente dopo aver
visto quei dati vale ovunque e non torna indietro.

## Come funziona

1. **La lapide del paziente dice cosa si conosceva.** `patients.remove` cancella paziente, dati e
   conflitti, e mette nella lapide (cifrato) l'elenco dei dati cancellati: `tabella:id:versione|
   precedenti` (la versione attuale e le 16 precedenti più recenti).
2. **I pazienti si inviano per ultimi.** Chi riceve la cancellazione del paziente ha già ricevuto
   quelle dei suoi dati e dei loro conflitti.
3. **Chi riceve la cancellazione** cerca i dati del paziente che ha ancora:
   - un dato non nell'elenco, o in una versione che l'elenco non conosce, è **nuovo**;
   - una modifica di un dato conosciuto che ha perso contro la sua cancellazione (conflitto P1
     aperto) è **nuova** anche lei;
   - un dato in una versione più vecchia di quella cancellata (telefono rimasto indietro) **non** è
     nuovo.
4. **Se c'è qualcosa di nuovo**, il paziente non si cancella: torna, con una versione che discende
   dalla cancellazione, e un conflitto P1 "cancellato altrove" chiede all'utente di confermare.
   - La versione è deterministica (stessa su ogni telefono che fa la stessa cosa): niente conflitti
     doppi.
   - I dati che chi ha cancellato conosceva restano cancellati: torna solo ciò che è nuovo.
5. **L'utente sceglie:**
   - "Conferma la cancellazione" (`apply-lost`): nuova cancellazione con un elenco che ora
     comprende i dati nuovi. Sparisce tutto ovunque, compresi i conflitti del paziente e dei suoi dati
     (anche quelli di dati già cancellati, grazie a `patientId` sul conflitto). Nessun ciclo: torna
     solo se nel frattempo nasce un altro dato davvero nuovo.
   - "Tieni" (`keep-current`): il paziente resta con i dati nuovi.

## Compatibilità

- Lapidi senza elenco (app senza P2, ripristino "il backup vince"): si cancella come prima, senza
  resurrezione. Per escludere le app vecchie si alza `min_protocol` (P5) quando tutti i telefoni
  sono aggiornati.
- Il server non cambia: le lapidi avevano già un payload cifrato (P1).

## GDPR

- Una resurrezione riporta i dati anagrafici del paziente anche sul telefono che li aveva
  cancellati, finché l'utente non conferma. È voluto: i dati clinici nuovi non devono sparire senza
  una decisione. Se la cancellazione era una richiesta di cancellazione dell'interessato, l'utente
  la conferma dal conflitto e tutto sparisce.
- Dopo una cancellazione confermata restano solo: le lapidi nel cloud (id e, cifrato, l'elenco
  degli id cancellati) e, sui telefoni, la discendenza delle lapidi per 365 giorni (`graves`, solo
  id e versioni, nessun dato). Nessun dato clinico o anagrafico.
- **Decisione per Mario (non urgente):** serve un'opzione "cancellazione definitiva per richiesta
  dell'interessato" che non preveda resurrezione? Oggi la conferma esplicita copre il caso.

## Rischi residui

- La resurrezione la fa solo un telefono che ha sia il paziente sia il dato nuovo. Se quel
  telefono non si sincronizza più, il dato nuovo resta solo lì (dove il paziente è comunque vivo).
- Con app vecchie (senza P2) nel giro, l'esito dipende dall'ordine di arrivo: un'app vecchia
  cancella il paziente e rende invisibili i propri dati nuovi.
- Un telefono rimasto indietro di più di 16 versioni di un dato vede quel dato come nuovo: il
  paziente torna con un conflitto da confermare (falso positivo sicuro, nessuna perdita).
- Due utenti che scelgono insieme "tieni" e "conferma" su due telefoni: vince la cancellazione;
  può restare una riga di conflitto risolto senza dati.

## Test

`src/sync/patient-delete.test.ts` (7 scenari), `src/sync/patient-delete-edge.test.ts` (6 casi della
revisione indipendente), `consolidation.test.ts` (il vecchio `it.fails` ora è un test normale).

## Per l'interfaccia (Codex)

Stesso contratto di P1 (`docs/CONFLITTI-CLINICI.md`). Per un conflitto `tbl: 'patients'`,
`kind: 'deleted-elsewhere'`: testo "Questo paziente è stato cancellato su un altro dispositivo, ma
qui ci sono dati nuovi", con l'elenco dei dati del paziente (sono quelli nuovi) e due azioni:
"Conferma la cancellazione" (`apply-lost`, conferma esplicita: cancella tutto ovunque) e "Tieni il
paziente" (`keep-current`, spiegare che tornano solo i dati nuovi).
