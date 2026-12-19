const paths = {
  today:
    'M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
  calendar:
    'M7 2v4m10-4v4M3 9h18M5 4h14q2 0 2 2v13q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M7.5 13h.1m4.4 0h.1m4.4 0h.1m-9.1 4h.1m4.4 0h.1',
  people:
    'M15 21v-2a6 5 0 0 0-12 0v2m19 0v-2q0-4-5-5M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M17 3.5a3.7 3.7 0 0 1 0 7.1',
  chart: 'M4 20v-6m5 6V7m5 13V11m5 9V3',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  plus: 'M12 4v16M4 12h16',
  left: 'M14.5 5 7.5 12l7 7',
  right: 'M9.5 5l7 7-7 7',
  down: 'm5 9 7 7 7-7',
  close: 'M6 6l12 12M6 18 18 6',
  arrow: 'M3 12h17m-7-7 7 7-7 7',
  audio: 'M3 16v-5a9 9 0 0 1 18 0v5M5 12h2v8H5q-2 0-2-2v-4q0-2 2-2m14 0h-2v8h2q2 0 2-2v-4q0-2-2-2',
  prep: 'M8 5H5q-1 0-1 2v12q0 2 2 2h12q2 0 2-2V7q0-2-1-2h-3M8 3h8v4H8zM8 14l3 3 5-6',
  alert: 'M10.4 4a1.8 1.8 0 0 1 3.2 0l8 14q1 2-1.5 2H3.9q-2.5 0-1.5-2zM12 9v4m0 3.5v.1',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2',
  edit: 'M4 16 16 4q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM14 6l4 4',
  check: 'm4 12 5 5L20 6',
  coffee: 'M3 9h14v5q0 6-7 6t-7-6zM17 10h2a3 3 0 1 1-2 5M6 3l1 3m4-3 1 3',
  bag: 'M3 7h18v13H3zM9 7V4h6v3m-12 5q9 3 18 0M12 12v3',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
}
export function Icon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'more' ? 3.5 : 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}

export function Wordmark() {
  return (
    <div className="wordmark">
      <svg
        width="35"
        height="35"
        viewBox="0 0 36 36"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.7"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M3 6q9 0 15 5 6-5 15-5v22q-9 0-15 4-6-4-15-4zM18 11v21M9 13l4 2m-4 4 4 2m10-6 4-2" />
      </svg>
      Agenda Igienista
    </div>
  )
}

// Segno di stampa del frontespizio, costruito con tre rametti e foglie a due toni.
export function Twig() {
  return (
    <svg className="twig" viewBox="0 0 240 130" aria-hidden="true" fill="none">
      <g stroke="currentColor" strokeWidth="1.25" strokeLinecap="round">
        <path d="M18 127Q55 77 163 47T225 24M72 85Q84 54 130 23M114 64Q152 70 203 59M40 104Q54 66 66 54" />
      </g>
      {[
        [42, 102, -68],
        [57, 93, 4],
        [76, 77, -75],
        [90, 69, -43],
        [110, 42, -61],
        [122, 31, -25],
        [110, 66, 21],
        [127, 59, -48],
        [148, 51, -37],
        [162, 48, -11],
        [152, 66, 9],
        [185, 63, -7],
        [193, 37, -28],
        [57, 71, -48],
        [77, 84, 22],
      ].map(([x, y, a], i) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${a}) scale(${i % 3 === 0 ? 1.07 : 0.86})`}>
          <path d="M0 0Q15-16 45-6Q22 8 0 0" fill="currentColor" opacity={0.45 + (i % 4) * 0.11} />
          <path d="M0 0Q16 -3 45-6Q19 8 0 0" fill="currentColor" opacity=".3" />
        </g>
      ))}
    </svg>
  )
}
