# Mobile, PWA, accessibilità e prestazioni

Verifica del 23 dicembre 2026 sul design Nordic Clinical (PR 47-49), con dati sintetici in Chromium simulato.

## Cosa è stato controllato

- 25 schermate in 7 formati: 320, 390 (chiaro e scuro), 844 orizzontale, 820, 1280 (chiaro e scuro).
  Nessuno sbordo orizzontale, nessun errore in console, nessun contrasto insufficiente secondo axe.
- Fogli modali da tastiera, annunci per lettori di schermo, titoli delle schermate.
- Aggiornamento della PWA con un modulo aperto: vedi PR 53.
- 2.000 pazienti e 10.000 appuntamenti, CPU rallentata 4 volte.

I controlli ripetibili sono in `e2e/accessibilita.spec.ts` e `src/ui/Feedback.test.tsx`.

## Regole da tenere

- Una finestra modale usa `Sheet` o `useModalFocus`: il fuoco entra, non esce con Tab e torna al pulsante.
- `role="alert"` solo per errori che seguono un gesto dell'utente, non per stati che si ripetono (sincronizzazione).
- Una schermata nuova ha il suo titolo in `src/ui/pageTitle.ts`, senza nomi di pazienti.
- `contain-intrinsic-size` è l'altezza del contenuto senza margini interni: se cambia la riga, va aggiornata.

## Ancora da provare su un telefono vero

- VoiceOver su iPhone: apertura e chiusura dei fogli, avvisi, cartella parodontale.
- Tastiera a schermo su iPhone con i pulsanti fissi in basso (nuovo appuntamento, note della seduta).
- App aggiunta alla schermata Home: margini della tacca, riapertura senza rete, aggiornamento.
- Scorrimento della rubrica con molti pazienti in Safari.
- Dettatura, fotocamera e notifiche.

## Limiti noti

- Richiami e Recap restano lenti con migliaia di pazienti: vedi `docs/AGENDA-RICHIAMI.md` (PR 54).
- La pagina Privacy decifra tutte le visite a ogni apertura (circa 2 secondi con questi dati).
