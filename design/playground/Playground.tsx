import './playground.css'
import { useEffect, useState, type CSSProperties } from 'react'
import { colorGroups, families, palette, sample, weights } from './specimens'

const sections = { type: 'Tipografia', color: 'Colori', space: 'Spazi e superfici', components: 'Componenti' }
const devices = { mobile: 'Mobile', tablet: 'Tablet', desktop: 'Desktop' }
const themes = { light: 'Chiaro', dark: 'Scuro' }
const glyphs = {
  mobile: <><rect x="6" y="2" width="12" height="20" rx="2" /><path d="M11 19h2" /></>,
  tablet: <><rect x="4" y="2" width="16" height="20" rx="2" /><path d="M11 19h2" /></>,
  desktop: <><rect x="2" y="3" width="20" height="14" rx="2" /><path d="M12 17v4M8 21h8" /></>,
  light: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></>,
  dark: <path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z" />,
}

type Section = keyof typeof sections
type Device = keyof typeof devices
type Theme = keyof typeof themes
const query = new URLSearchParams(location.search)

function read<T extends string>(key: string, options: Record<T, string>, fallback: T): T {
  const value = query.get(key)
  return value && Object.hasOwn(options, value) ? value as T : fallback
}

function Selector<T extends string>({ label, options, value, onChange, icons = false }: {
  label: string
  options: Record<T, string>
  value: T
  onChange: (choice: T) => void
  icons?: boolean
}) {
  return (
    <div role="group" aria-label={label} className={icons ? 'selector icons' : 'selector'}>
      {(Object.keys(options) as T[]).map(key => (
        <button type="button" key={key} aria-pressed={key === value} onClick={() => onChange(key)}
          aria-label={options[key]} title={icons ? options[key] : undefined}>
          {icons ? <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            {glyphs[key as keyof typeof glyphs]}
          </svg> : options[key]}
        </button>
      ))}
    </div>
  )
}

function Typography() {
  const [size, setSize] = useState('16')
  return (
    <>
      <div className="intro">
        <div>
          <h1>Confronto tipografico</h1>
          <p>Quattro famiglie in valutazione, a parità di corpo, peso e interlinea.</p>
        </div>
        <div className="size-picker">
          <span>Testo</span>
          <Selector label="Corpo del testo" options={{'14': '14 px', '16': '16 px', '18': '18 px'}} value={size} onChange={setSize} />
        </div>
      </div>
      <section className="comparison" aria-label="Famiglie a confronto">
        {families.map((font, i) => <article key={font}>
          <div className="font-heading"><span>0{i + 1}</span><h2>{font}</h2></div>
          <div className="typeface" style={{ fontFamily: '"' + font + '", sans-serif' }}>
            <div className="glyphs" data-font={font}>Ag<i>à</i></div>
            <div className="characters">à è é ì ò ù · 0 1 2 3 4 5 6 7 8 9</div>
            <div className="appointment">
              <div><strong>{sample.start}</strong><small>{sample.duration}</small></div>
              <div><strong>{sample.name}</strong><small>{sample.treatment}</small></div>
            </div>
            <p className="note" style={{ fontSize: size + 'px' }}>{sample.note}</p>
            <div className="amount"><span>{sample.date}</span><strong>{sample.amount}</strong></div>
          </div>
        </article>)}
      </section>
      <p className="footnote">
        <span>Nomi e orari 18/24 · 600</span>
        <span>Testo {size}/{Number(size) * 1.5} · 400</span>
        <span>Importi 20/26 · 600</span>
        <span>Cifre tabulari</span>
      </p>
    </>
  )
}

function Colors({ theme }: { theme: Theme }) {
  return (
    <>
      <div className="intro"><div>
        <h1>Colori</h1>
        <p>Il petrolio guida le azioni. La salvia indica la selezione. Gli avvisi hanno sempre un testo esplicito.</p>
      </div></div>
      {Object.entries(colorGroups).map(([heading, keys]) => <section key={heading} className="swatch-group">
        <h2>{heading}</h2>
        <div className="swatches">
          {keys.map(key => <div key={key}>
            <div className="swatch" style={{ backgroundColor: 'var(--' + key + ')' }} />
            <strong>{palette[key][2]}</strong>
            <span>{palette[key][theme === 'light' ? 0 : 1]}</span>
          </div>)}
        </div>
      </section>)}
    </>
  )
}

function Spacing() {
  return (
    <>
      <div className="intro"><div>
        <h1>Spazi e superfici</h1>
        <p>Misure in pixel CSS. I campioni di spazio e i raggi sono in scala reale.</p>
      </div></div>
      <div className="columns">
        <section>
          <h2>Spaziatura</h2>
          <div className="measures">{[4, 8, 12, 16, 20, 24, 32, 48, 64].map(space =>
            <div key={space}><span>{space} px</span><i style={{ width: space }} /></div>
          )}</div>
        </section>
        <section>
          <h2>Raggi</h2>
          <div className="measures">{[6, 8, 10, 14, 16].map((radius, i) =>
            <div key={radius}><span>{radius} px</span><i className="radius" style={{ borderRadius: radius }} />
              {['Controlli', 'Pulsanti', 'Pannelli', 'Dialoghi', 'Fogli'][i]}</div>
          )}</div>
        </section>
        <section>
          <h2>Superfici</h2>
          <div className="planes">
            <div>Fondo</div>
            <div>Piano di lavoro</div>
            <div>Piano secondario</div>
          </div>
        </section>
      </div>
    </>
  )
}

function Components() {
  const [ready, setReady] = useState(false)
  const [saved, setSaved] = useState(false)
  const [studio, setStudio] = useState('one')
  return (
    <>
      <div className="intro"><div>
        <h1>Componenti</h1>
        <p>Prova i controlli con dati di fantasia. Le modifiche restano in memoria solo durante questa prova.</p>
      </div></div>
      <div className="columns component-grid">
        <section>
          <h2>Riga appuntamento</h2>
          <div className="appointment">
            <div><strong>{sample.start}</strong><small>{sample.duration}</small></div>
            <div><strong>{sample.name}</strong><small>{sample.treatment}</small></div>
          </div>
          <div className="choices" role="group" aria-label="Studio">
            {(['one', 'two', 'three'] as const).map((id, i) =>
              <button key={id} type="button" aria-pressed={studio === id}
                onClick={() => setStudio(id)}>
                <span aria-hidden="true">{i + 1}</span>Studio {i + 1}
              </button>)}
          </div>
        </section>
        <section>
          <h2>Campi e azioni</h2>
          <form onSubmit={event => {event.preventDefault(); setSaved(true)}}
            onChange={() => setSaved(false)} onReset={() => {setReady(false); setSaved(false)}}>
            <label>Promemoria<input defaultValue="Preparare lo studio" maxLength={70} /></label>
            <label className="check"><input type="checkbox" checked={ready}
              onChange={e => setReady(e.target.checked)} />Materiale pronto</label>
            <div className="actions">
              <button type="submit">Salva prova</button>
              <button type="reset">Ripristina</button>
            </div>
            <p role="status">{saved ? 'Prova salvata' : ''}</p>
          </form>
        </section>
        <section>
          <h2>Avvisi</h2>
          <p className="notice caution"><strong>Attenzione</strong>Orario da confermare.</p>
          <p className="notice critical"><strong>Avviso clinico</strong>Leggere l’avvertenza di esempio prima della seduta.</p>
        </section>
      </div>
    </>
  )
}

export function Playground() {
  const [section, setSection] = useState<Section>(() => read('section', sections, 'type'))
  const [theme, setTheme] = useState<Theme>(() => read('theme', themes, 'light'))
  const [device, setDevice] = useState<Device>(() => read('device', devices, 'desktop'))
  const [fontState, setFontState] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    const params = new URLSearchParams({section, theme, device})
    history.replaceState(null, '', '?' + params)
    document.documentElement.dataset.theme = theme
  }, [section, theme, device])

  useEffect(() => {
    async function ensureFonts() {
      const loaded = await Promise.all(families.flatMap(font =>
        weights.map(weight => document.fonts.load(weight + ' 16px "' + font + '"', 'Agà'))
      ))
      await document.fonts.ready
      setFontState(loaded.every(faces => faces.length > 0) ? 'ready' : 'error')
    }
    ensureFonts().catch(() => setFontState('error'))
  }, [])

  const tokens = Object.fromEntries(Object.entries(palette).map(([name, values]) =>
    ['--' + name, values[theme === 'dark' ? 1 : 0]]
  )) as CSSProperties

  return (
    <div className="lab" data-ready={fontState === 'ready'} data-theme={theme} style={tokens}>
      <header>
        <div className="bar">
          <div className="brand">
            <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true">
              <path d="M4 32V4l28 28V4M12 32V12m12 12V4" strokeWidth="3.5" />
            </svg>
            <div>Nordic Clinical<small>Agenda Igienista</small></div>
          </div>
          <nav aria-label="Campioni"><Selector label="Sezioni" options={sections} value={section} onChange={setSection} /></nav>
          <div className="tools">
            <Selector icons label="Larghezza massima" options={devices} value={device} onChange={setDevice} />
            <Selector icons label="Tema" options={themes} value={theme} onChange={setTheme} />
          </div>
        </div>
      </header>
      <main data-device={device}>
        <div className="sheet">
          {fontState === 'error' && <p className="critical notice" role="alert">Caricamento dei caratteri non riuscito. Controlla i file locali.</p>}
          {section === 'type' && <Typography />}
          {section === 'color' && <Colors theme={theme} />}
          {section === 'space' && <Spacing />}
          {section === 'components' && <Components />}
          <footer><a href="?pazienti">Pazienti →</a><a href="?agenda">Agenda →</a><a style={{color:"var(--petrol)"}} href="?oggi=compare">Confronta Oggi · A, B e C →</a><span>Dati di fantasia</span></footer>
        </div>
      </main>
    </div>
  )
}
