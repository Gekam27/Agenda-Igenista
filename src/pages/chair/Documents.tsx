import { useState } from 'react'
import type { Visit } from '../../data/types'
import type { ChairComposer } from '../../domain/chair/organize/composer'
import { SECTION_TITLES, type TextOutput } from '../../domain/chair/organize/types'
import { useQuery } from '../../ui/hooks'
import { Icon } from '../../ui/Icon'
import { testModeOn } from '../../ui/testMode'
import { fieldLabel, fieldText } from './review'
import { Transfer } from './Transfer'

const TABS = ['Studio', 'Personale', 'Paziente', 'Richiamo'] as const
type Tab = (typeof TABS)[number]

const TITLE: Record<Tab, string> = {
  Studio: 'Nota clinica per lo studio',
  Personale: 'Promemoria personale',
  Paziente: 'Riepilogo per il paziente',
  Richiamo: 'Proposta di richiamo',
}
const ABOUT: Record<Tab, string> = {
  Studio: 'È la nota approvata, la stessa che trovi in cartella.',
  Personale: 'Solo per te, su questo dispositivo. Non si copia e non si condivide.',
  Paziente: 'Solo indicazioni domiciliari e richiamo, con il testo che hai approvato.',
  Richiamo: 'Solo indicazioni esplicite. Nessuna prenotazione automatica.',
}

/** Documenti della nota approvata. I testi arrivano già separati dal motore (`outputs`): qui si mostrano e basta. */
export function Documents({ composer, visit, back, finish }: { composer: ChairComposer; visit: Visit; back: () => void; finish: () => void }) {
  const [tab, setTab] = useState<Tab>('Studio')
  const [copied, setCopied] = useState('')
  const [show, setShow] = useState(false)
  const [sending, setSending] = useState(false)
  const { data: out, error } = useQuery(() => composer.outputs({ visitId: visit.id, patientId: visit.patientId }), [composer, visit.id, visit.patientId])
  const note = visit.approvedNote
  if (!out || !note) {
    return (
      <div className="sc-review">
        <p role="status">{error ? 'I documenti non sono disponibili. Torna alla bozza e riprova.' : 'Un momento…'}</p>
        <button type="button" onClick={back}><Icon name="back" /> Bozza</button>
      </div>
    )
  }
  const recall: TextOutput = {
    sections: [
      ...out.notaStudio.sections.filter((s) => s.section === 'richiamo'),
      ...out.daMonitorare.sections,
    ],
    text: '',
  }
  const text: Record<Tab, TextOutput> = { Studio: out.notaStudio, Personale: out.promemoriaPersonali, Paziente: out.riepilogoPaziente, Richiamo: recall }
  const now = text[tab]
  const originals = note.originals ?? []
  const fields = out.campiStrutturati.filter((f) => tab === 'Studio' || (tab === 'Richiamo' && (f.field === 'nextRecall' || f.field === 'nextTime')))

  // Trasferimento al PC (Fase 4): solo in modalità di test finché non è provato sui dispositivi e la 0015 non è
  // applicata (decisione di Mario, 2026-12-23).
  if (sending) {
    return <Transfer visit={visit} status={() => composer.approvalStatus({ visitId: visit.id, patientId: visit.patientId })} close={() => setSending(false)} />
  }
  if (show) {
    return (
      <section className="sc-show" aria-label={TITLE.Paziente}>
        <button type="button" onClick={() => setShow(false)}>Chiudi anteprima</button>
        <h2>{TITLE.Paziente}</h2>
        {out.riepilogoPaziente.sections.map((s) => (
          <div key={s.section}>
            <h3>{s.title}</h3>
            {s.lines.map((l, i) => <p key={i}>{l}</p>)}
          </div>
        ))}
      </section>
    )
  }
  return (
    <div className="sc-review">
      <div className="sc-heading">
        <button type="button" onClick={back}><Icon name="back" /> Bozza</button>
        <h2>Documentazione</h2>
        <button type="button" onClick={finish}>Fine</button>
      </div>
      <div className="sc-tabs">
        {TABS.map((t) => (
          <button
            type="button"
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              setTab(t)
              setCopied('')
            }}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="sc-doc">
        <h2>{TITLE[tab]}</h2>
        <p>{ABOUT[tab]}</p>
        {out.notesDivergent && tab === 'Studio' && (
          <p className="sc-warn">Il testo in cartella è stato cambiato dopo l’approvazione. Qui sotto c’è la nota approvata.</p>
        )}
        {now.sections.map((s) => (
          <section key={s.section}>
            <h3>{s.title}</h3>
            {s.lines.map((l, i) => {
              const said = tab === 'Studio' ? originals.find((o) => o.section === s.section && o.line === l)?.original : undefined
              return (
                <p key={i}>
                  {l}
                  {said && said !== l && <small>Originale · {said}</small>}
                </p>
              )
            })}
          </section>
        ))}
        {!now.sections.length && <p>Nessuna voce adatta a questa destinazione.</p>}
        {fields.length > 0 && (
          <section>
            <h3>Campi aggiornati in cartella</h3>
            {fields.map((f) => <p key={f.field}>{fieldLabel(f.field)} · {fieldText(f.field, f.value)}</p>)}
          </section>
        )}
        {tab === 'Studio' && (
          <button
            type="button"
            className="sc-main"
            onClick={() =>
              void Promise.resolve()
                .then(() => navigator.clipboard.writeText(out.notaStudio.text))
                .then(
                  () => setCopied('Nota copiata. Gli appunti del dispositivo possono conservarla.'),
                  () => setCopied('Copia non riuscita. Seleziona il testo e copialo a mano.'),
                )
            }
          >
            Copia la nota
          </button>
        )}
        {tab === 'Studio' && testModeOn() && (
          <button type="button" onClick={() => setSending(true)}>
            Trasferisci al PC
          </button>
        )}
        {tab === 'Paziente' && now.sections.length > 0 && <button type="button" className="sc-main" onClick={() => setShow(true)}>Mostra al paziente</button>}
        <p role="status">{copied}</p>
        <small className="sc-ok">Nota approvata · {SECTION_TITLES.personali.toLowerCase()} esclusi</small>
      </div>
    </div>
  )
}
