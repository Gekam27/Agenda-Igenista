import { useEffect, useState } from 'react'
import { Oggi } from './Oggi'
import './compare.css'

const params = new URLSearchParams(location.search)
const sizes = { mobile: [390, 844], tablet: [820, 1180], desktop: [1440, 960] } as const
const labels = { a: 'Nordic Editorial', b: 'Nordic Precision', c: 'Nordic Clinical' }
export function Explore() {
  const view = params.get('oggi')
  const [device, setDevice] = useState<keyof typeof sizes>('mobile')
  const [dark, setDark] = useState(params.get('theme') === 'dark')
  const [fit, setFit] = useState(true)
  const [space, setSpace] = useState(innerWidth)
  useEffect(() => {
    const update = () => setSpace(innerWidth)
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  if (view === 'a' || view === 'b' || view === 'c') return <Oggi variant={view} dark={dark} />
  const [width, height] = sizes[device]
  const scale = fit ? Math.min(1, (space - (space < 730 ? 32 : 96)) / (space < 730 ? 1 : 3) / width) : 1
  return (
    <div className="compare" data-theme={dark ? 'dark' : 'light'}>
      <div className="toolbar">
        <a href="?section=type">← Laboratorio</a>
        <div>
          {(Object.keys(sizes) as (keyof typeof sizes)[]).map((d) => (
            <button key={d} aria-pressed={device === d} onClick={() => setDevice(d)}>
              {d}
            </button>
          ))}
        </div>
        <div>
          <button onClick={() => setFit(!fit)}>{fit ? 'Scala 100%' : 'Adatta'}</button>
          <button onClick={() => setDark(!dark)}>{dark ? 'Tema chiaro' : 'Tema scuro'}</button>
        </div>
      </div>
      <div className="pair">
        {(['a', 'b', 'c'] as const).map((v) => {
          const url = '?legacyChair&oggi=' + v + '&theme=' + (dark ? 'dark' : 'light')
          return (
            <section key={v} style={{ width: width * scale }}>
              <a href={url} target="_blank" rel="noreferrer">
                {v.toUpperCase()} · {labels[v]} <span>{v !== 'b' ? 'Source Sans 3' : 'Geist'} ↗</span>
              </a>
              <div style={{ height: height * scale, overflow: 'hidden' }}>
                <iframe
                  title={labels[v]}
                  src={url}
                  width={width}
                  height={height}
                  style={{ transform: 'scale(' + scale + ')', transformOrigin: 'top left' }}
                />
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
