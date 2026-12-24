// @vitest-environment node
/**
 * La copia di sicurezza degli appunti non approvati: unione di due copie scritte senza vedersi (copy.ts).
 * Prove casuali con seme fisso, testi inventati.
 */
import { describe, expect, it } from 'vitest'
import { continueCopy, joinCopies, noteCopy, parseNoteCopy, sameCopy, type DraftCopy, type NoteCopy } from './copy'
import { addItem, composeDraft, confirmItem, editItem, moveItem, removeItem, segmentsForOrganize } from './organize/draft'
import type { ChairDraft } from './organize/types'
import {
  activeSegments,
  addSegment,
  closeSession,
  createSession,
  editSegment,
  forThirdParties,
  pauseSession,
  removeSegment,
  reorderSegments,
  restoreSegment,
  setSegmentVisibility,
  undo,
  type ChairSession,
} from './session'

const ref = { visitId: 'v', patientId: 'p' }

function rng(seed: number) {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let x = Math.imul(s ^ (s >>> 15), 1 | s)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

interface Dev {
  s: ChairSession
  drafts: ChairDraft[]
  /** Id di bozza già superati, anche ricevuti. */
  old: string[]
  /** La copia da cui questo dispositivo è partito l'ultima volta che ha unito. */
  base?: NoteCopy
}
const draftCopy = (d: ChairDraft): DraftCopy => ({ id: d.id, version: d.version, ...(d.parentId ? { parentId: d.parentId } : {}), status: d.status, createdAt: d.createdAt, data: d })
const copyOf = (d: Dev): NoteCopy => {
  const head = d.drafts.at(-1)
  const now = parseNoteCopy(JSON.parse(JSON.stringify(noteCopy(d.s, head && draftCopy(head), [...d.drafts.map((x) => x.id), ...d.old]))), 'v', 'p')
  return d.base ? continueCopy(now, d.base) : now
}
const adopt = (c: NoteCopy): Dev => ({ s: c.session, drafts: c.draft ? [c.draft.data as ChairDraft] : [], old: c.oldDrafts, base: c })

/** Testi scelti apposta perché il motore produca voci di sezioni diverse. */
const TEXTS = ['Placca abbondante', 'Riferisce sensibilità al freddo', 'Consigliato scovolino', 'Richiamo tra 6 mesi', 'Sanguinamento al sondaggio', 'Lucidatura']

/** Una sequenza casuale di comandi; `tag` rende unici testi e id, `clock` decide se le ore dei due si confondono. */
function work(start: Dev, r: () => number, tag: string, clock: { t: number }, steps: number, ever: Map<string, string>): Dev {
  let { s, drafts } = start
  const attempt = (fn: () => ChairSession) => {
    try {
      s = fn()
    } catch {
      // comando non valido in questo stato
    }
  }
  for (let k = 0; k < steps; k++) {
    if (r() < 0.6) clock.t += 1
    const now = clock.t
    const live = activeSegments(s)
    const pick = live[Math.floor(r() * live.length)]
    const text = `${TEXTS[Math.floor(r() * TEXTS.length)]} ${tag}${k}`
    const roll = r()
    if (roll < 0.35 || !pick) {
      attempt(() => addSegment(s, ref, { id: `${tag}-${k}`, text, source: 'tastiera', visibility: r() < 0.25 ? 'personale' : 'clinico' }, now))
      ever.set(`${tag}-${k}`, text)
    } else if (roll < 0.5) attempt(() => editSegment(s, ref, pick.id, { text }, now))
    else if (roll < 0.57) attempt(() => setSegmentVisibility(s, ref, pick.id, pick.visibility === 'clinico' ? 'personale' : 'clinico', now))
    else if (roll < 0.64) attempt(() => removeSegment(s, ref, pick.id, now))
    else if (roll < 0.68) {
      const gone = s.segments.find((x) => x.deleted)
      if (gone) attempt(() => restoreSegment(s, ref, gone.id, now))
    } else if (roll < 0.72) attempt(() => undo(s, ref, now))
    else if (roll < 0.76) attempt(() => reorderSegments(s, ref, live.map((x) => x.id).reverse(), now))
    else if (roll < 0.79) attempt(() => pauseSession(s, ref, now))
    else if (roll < 0.81) attempt(() => closeSession(s, ref, now))
    else {
      const segs = segmentsForOrganize(s)
      const head = drafts.at(-1)
      const ctx = { id: `d${tag}-${k}`, now }
      const item = head?.items[Math.floor(r() * head.items.length)]
      try {
        const next =
          !head || r() < 0.35 || !item
            ? composeDraft(s, segs, head, ctx)
            : r() < 0.3
              ? addItem(head, { section: 'osservazioni', text: `A mano ${tag}${k}`, id: `i${tag}-${k}` }, ctx, segs)
              : r() < 0.4
                ? editItem(head, item.id, `Corretta ${tag}${k}`, ctx, segs)
                : r() < 0.5
                  ? moveItem(head, item.id, 'monitorare', ctx, segs)
                  : r() < 0.5
                    ? removeItem(head, item.id, ctx, segs)
                    : confirmItem(head, item.id, ctx, segs)
        drafts = [...drafts, JSON.parse(JSON.stringify(next)) as ChairDraft]
      } catch {
        // voce non modificabile
      }
    }
  }
  return { ...start, s, drafts }
}

const SEEDS = 400
const texts = (c: NoteCopy) => new Set(c.session.segments.flatMap((x) => [x.text, ...x.versions.map((v) => v.text)]))

describe('unione di due copie scritte senza vedersi', () => {
  it(`${SEEDS} coppie casuali: stesso risultato da entrambi i lati, nessun giro infinito, nessun testo perso`, () => {
    let parallel = 0
    let bothDrafts = 0
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = rng(seed)
      const clock = { t: 1000 }
      const ever = new Map<string, string>()
      const base = work({ s: createSession('v', 'p', clock.t), drafts: [], old: [] }, r, 'z', clock, 6, ever)
      const start = adopt(copyOf(base))
      const ca = { ...clock }
      const cb = { ...clock }
      const a = copyOf(work(start, r, 'a', ca, 8, ever))
      const b = copyOf(work(start, r, 'b', cb, 8, ever))
      if (a.draft && b.draft && a.draft.id !== b.draft.id) bothDrafts++
      const ab = joinCopies(a, b)
      if (!sameCopy(ab, a) && !sameCopy(ab, b)) parallel++
      expect(sameCopy(ab, joinCopies(b, a)), `seme ${seed}: commutativa`).toBe(true)
      expect(sameCopy(joinCopies(a, ab), ab), `seme ${seed}: assorbe a`).toBe(true)
      expect(sameCopy(joinCopies(ab, b), ab), `seme ${seed}: assorbe b`).toBe(true)
      expect(sameCopy(joinCopies(a, a), a), `seme ${seed}: idempotente`).toBe(true)
      // È una copia valida, leggibile da un altro dispositivo.
      expect(sameCopy(parseNoteCopy(JSON.parse(JSON.stringify(ab)), 'v', 'p'), ab), `seme ${seed}: valida`).toBe(true)
      // Nessun testo, nemmeno precedente, sparisce.
      const all = texts(ab)
      for (const t of [...texts(a), ...texts(b)]) expect(all.has(t), `seme ${seed}: perso "${t}"`).toBe(true)
      // Un testo visibile da una parte resta visibile, se l'altra non lo ha tolto o corretto conoscendolo.
      const visible = new Set(activeSegments(ab.session).map((x) => x.text))
      const known = texts(copyOf(start))
      for (const [mine, other] of [[a, b], [b, a]] as const)
        for (const x of activeSegments(mine.session)) if (!known.has(x.text) || activeSegments(other.session).some((y) => y.text === x.text)) expect(visible.has(x.text), `seme ${seed}: non più visibile "${x.text}"`).toBe(true)
      // Mai verso terzi un appunto che uno dei due ha segnato "Solo personale" e l'altro non ha toccato.
      const out = new Set(forThirdParties(ab.session).segments.map((x) => x.text))
      for (const c of [a, b]) for (const x of c.session.segments) if (x.visibility === 'personale' && out.has(x.text)) {
        const reclassified = [a, b].some((o) => o.session.segments.some((y) => y.id === x.id && y.visibility === 'clinico' && y.versions.length > x.versions.length))
        expect(reclassified, `seme ${seed}: personale diventato clinico "${x.text}"`).toBe(true)
      }
      // Le voci scritte a mano nelle bozze ci sono ancora.
      const items = (c: NoteCopy) => ((c.draft?.data as ChairDraft | undefined)?.items ?? []).filter((i) => i.origin === 'utente' && !i.excluded && i.text.startsWith('A mano'))
      for (const [mine, other] of [[a, b], [b, a]] as const) {
        const baseItems = new Set(items(copyOf(start)).map((i) => i.id))
        const superseded = mine.draft && other.oldDrafts.includes(mine.draft.id)
        if (!superseded) for (const i of items(mine)) if (!baseItems.has(i.id)) expect(items(ab).some((j) => j.text === i.text && j.section === i.section), `seme ${seed}: voce persa ${i.text}`).toBe(true)
      }
    }
    // La prova prova davvero il caso difficile.
    expect(parallel).toBeGreaterThan(SEEDS / 2)
    expect(bothDrafts).toBeGreaterThan(SEEDS / 5)
  }, 60_000)

  it('tre dispositivi che si scambiano le copie in ordine casuale finiscono uguali, senza perdere testo', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(5000 + seed)
      const clock = { t: 1000 }
      const ever = new Map<string, string>()
      const start = adopt(copyOf(work({ s: createSession('v', 'p', 1000), drafts: [], old: [] }, r, 'z', clock, 4, ever)))
      const devs = ['a', 'b', 'c'].map((t) => copyOf(work(start, r, t, { ...clock }, 6, ever)))
      const written = devs.flatMap((d) => [...texts(d)])
      // Una sola copia nel cloud, come la sincronizzazione vera.
      let cloud = devs[0]
      for (let k = 0; k < 30; k++) {
        const i = k < 24 ? Math.floor(r() * 3) : k % 3
        cloud = joinCopies(devs[i], cloud)
        devs[i] = cloud
      }
      for (const d of devs) expect(sameCopy(d, cloud), `seme ${seed}`).toBe(true)
      for (const t of written) expect(texts(cloud).has(t), `seme ${seed}: perso "${t}"`).toBe(true)
    }
  }, 60_000)
})

describe('casi scelti', () => {
  const s0 = () => addSegment(createSession('v', 'p', 1), ref, { id: 's1', text: 'Tasca 4 mm', source: 'tastiera' }, 2)
  const copy = (s: ChairSession) => noteCopy(s, undefined, [])

  it('lo stesso appunto corretto in due modi: restano entrambi i testi, il secondo da controllare', () => {
    const a = copy(editSegment(s0(), ref, 's1', { text: 'Tasca 5 mm' }, 10))
    const b = copy(editSegment(s0(), ref, 's1', { text: 'Tasca 6 mm' }, 11))
    const live = activeSegments(joinCopies(a, b).session)
    expect(live.map((x) => x.text).sort()).toEqual(['Tasca 5 mm', 'Tasca 6 mm'])
    expect(live.find((x) => x.text === 'Tasca 5 mm')).toMatchObject({ incomplete: true })
    expect(live.find((x) => x.text === 'Tasca 6 mm')?.incomplete).toBeFalsy()
  })

  it('cestinato da una parte e corretto dall’altra: la correzione resta', () => {
    const a = copy(removeSegment(s0(), ref, 's1', 20))
    const b = copy(editSegment(s0(), ref, 's1', { text: 'Tasca 6 mm' }, 11))
    expect(activeSegments(joinCopies(a, b).session).map((x) => x.text)).toEqual(['Tasca 6 mm'])
  })

  it('segnato "Solo personale" da una parte e corretto dall’altra: nel dubbio non esce verso terzi', () => {
    const a = copy(setSegmentVisibility(s0(), ref, 's1', 'personale', 10))
    const b = copy(editSegment(s0(), ref, 's1', { text: 'Tasca 6 mm' }, 11))
    const j = joinCopies(a, b).session
    expect(forThirdParties(j).segments).toEqual([])
    expect(activeSegments(j).map((x) => x.text)).toContain('Tasca 6 mm')
  })

  it('chiusa da chi non aveva visto tutti gli appunti: torna tra quelle da completare', () => {
    const a = copy(closeSession(s0(), ref, 20))
    const b = copy(addSegment(s0(), ref, { id: 's2', text: 'Nuovo', source: 'tastiera' }, 10))
    expect(joinCopies(a, b).session.status).toBe('in-pausa')
    expect(joinCopies(a, copy(s0())).session.status).toBe('chiusa')
  })

  it('una copia di un formato sconosciuto o di un’altra visita non si legge', () => {
    const c = copy(s0())
    expect(() => parseNoteCopy({ ...c, format: 2 }, 'v', 'p')).toThrow()
    expect(() => parseNoteCopy(c, 'altra', 'p')).toThrow()
    expect(() => parseNoteCopy(c, 'v', 'altro')).toThrow()
    expect(() => parseNoteCopy(undefined, 'v', 'p')).toThrow()
  })
})
