import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { store } from '../../data'
import { normalize } from '../../data/util'
import { fullName } from '../../domain/patients'
import { useQuery } from '../../ui/hooks'
import { StudioBadge } from '../../ui/studio'
import { Icon } from '../../ui/Icon'
import { Avatar } from '../../ui/Avatar'

export function Directory({ selected }: { selected?: string }) {
  const [params] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const [studioId, setStudio] = useState(params.get('studio') ?? '')
  const [archived, setArchived] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const { data: studios } = useQuery(() => store.studios.list({ includeArchived: true }), [])
  const { data: all } = useQuery(() => store.patients.list({ includeArchived: true }), [])
  const { data, error } = useQuery(async () => {
    const options = { studioId: studioId || undefined }
    if (!archived)
      return {
        q,
        studioId,
        archived,
        results: await (q.trim() ? store.patients.search(q, options) : store.patients.list(options)),
      }
    // La ricerca dello store restituisce solo pazienti attivi.
    const rows = await store.patients.list({ ...options, includeArchived: true })
    const tokens = normalize(q).split(' ')
    return {
      q,
      studioId,
      archived,
      results: rows.filter(
        (p) =>
          p.archived &&
          tokens.every((t) =>
            normalize([fullName(p), p.taxCode, p.phone, p.birthDate].join(' ')).includes(t),
          ),
      ),
    }
  }, [q, studioId, archived])
  const results =
    data && data.q === q && data.archived === archived && data.studioId === studioId
      ? data.results
      : undefined
  const counts = new Map<string, number>()
  for (const p of all ?? []) {
    const key = normalize(fullName(p))
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const byId = new Map(studios?.map((s) => [s.id, s]))
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (document.querySelector('[role=dialog],dialog[open]')) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && search.current?.offsetWidth) {
        e.preventDefault()
        search.current.select()
      }
      if (e.key === 'Escape' && selected && !(e.target instanceof HTMLInputElement)) navigate('/pazienti')
    }
    document.addEventListener('keydown', handle)
    return () => document.removeEventListener('keydown', handle)
  }, [selected, navigate])
  useEffect(() => {
    const current = list.current?.querySelector<HTMLElement>('[aria-current]')
    current?.scrollIntoView({ block: 'nearest' })
  }, [selected, results])
  return (
    <section
      className="np-directory"
      aria-label="Rubrica"
      onKeyDown={(e) => {
        if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return
        const links = Array.from(list.current?.querySelectorAll('a') ?? [])
        const i = links.indexOf(e.target as HTMLAnchorElement)
        if (i < 0 && e.target !== search.current) return
        if (e.key === 'Enter') {
          if (i === -1) links[0]?.click()
          return
        }
        e.preventDefault()
        if (i === 0 && e.key === 'ArrowUp') search.current?.focus()
        else links[i + (e.key === 'ArrowUp' ? -1 : 1)]?.focus()
      }}
    >
      <div className="np-controls">
        <div className="row-between">
          <h1>Pazienti</h1>
          <Link className="np-link" to="/pazienti/nuovo">
            <Icon name="plus" size={18} /> Nuovo
          </Link>
        </div>
        <div className="np-search">
          <Icon name="cerca" size={20} />
          <input
            ref={search}
            className="input"
            type="search"
            autoComplete="off"
            placeholder="Nome, anno, telefono o CF"
            aria-label="Cerca paziente"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="row-between">
          <select aria-label="Filtra per studio" value={studioId} onChange={(e) => setStudio(e.target.value)}>
            <option value="">Tutti gli studi</option>
            {studios?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.archived ? ' · archiviato' : ''}
              </option>
            ))}
          </select>
          <button className="np-link" aria-pressed={archived} onClick={() => setArchived(!archived)}>
            Archiviati
          </button>
        </div>
        <p role="status">
          {error
            ? 'Lettura non riuscita'
            : results && results.length + ' ' + (results.length === 1 ? 'paziente' : 'pazienti')}
        </p>
      </div>
      <div ref={list} className="np-results">
        {!error &&
          results?.map((p) => (
            <Link
              className="np-result"
              key={p.id}
              aria-current={p.id === selected ? 'page' : undefined}
              to={'/pazienti/' + p.id}
            >
              {p.profilePhotoId && <Avatar patient={p} size={38} />}
              <div className="grow">
                <div className="row-between">
                  <b>
                    {p.lastName} {p.firstName}
                  </b>
                  {(counts.get(normalize(fullName(p))) ?? 0) > 1 && <small>Omonimo</small>}
                </div>
                <div className="np-meta">
                  {p.birthDate?.split('-').reverse().join('/') || 'Nascita non registrata'}
                  {p.studioIds
                    .map((id) => byId.get(id))
                    .map(
                      (s) =>
                        s && (
                          <span key={s.id}>
                            <StudioBadge studio={s} size={17} />
                            {s.name}
                          </span>
                        ),
                    )}
                </div>
              </div>
            </Link>
          ))}
        {results?.length === 0 && (
          <p className="muted">
            {q || studioId
              ? 'Nessun paziente trovato.'
              : archived
                ? 'Nessun paziente archiviato.'
                : 'Ancora nessun paziente.'}
          </p>
        )}
      </div>
    </section>
  )
}
