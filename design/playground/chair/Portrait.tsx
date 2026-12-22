import type { Context } from './context'

// Ritratti illustrativi locali. Nessuna immagine di persone reali.
export function Portrait({ patient }: { patient: Context }) {
  const second = patient.id === 'p1'
  const known = second || patient.id === 'p0'
  return (
    <svg
      width="48"
      height="48"
      role="img"
      aria-label={known ? 'Ritratto dimostrativo di ' + patient.name : 'Foto non disponibile'}
      viewBox="0 0 56 56"
      style={{ borderRadius: '50%', flexShrink: 0 }}
    >
      <rect width="56" height="56" fill={second ? '#dce4ec' : '#d7e0d6'} />
      {!known ? (
        <path fill="#647b76" d="M18 22a10 10 0 1 1 20 0a10 10 0 0 1-20 0M8 56c0-27 40-27 40 0" />
      ) : (
        <g>
          <path
            fill={second ? '#995932' : '#493631'}
            d={second ? 'M12 32Q8 5 29 5T44 36L31 48H17Z' : 'M8 47Q13 38 12 23C11 1 45-3 44 24Q43 40 50 46Z'}
          />
          <path fill={second ? '#596a8c' : '#2e635e'} d="M4 57Q6 40 28 40T52 57Z" />
          <path fill="#ce9273" d="M23 32L22 41Q28 50 34 41L33 32" />
          <path fill="#efb897" d="M16 20Q16 10 27 9Q41 10 40 23Q39 35 28 38Q16 35 16 20" />
          <path
            fill={second ? '#995932' : '#493631'}
            d={
              second
                ? 'M15 22Q14 5 30 7Q41 8 41 22L37 15L37 19L21 18L20 14L18 21Z'
                : 'M15 23Q10 10 25 6Q42 3 42 21Q34 17 31 11Q29 19 15 23'
            }
          />
          <path stroke="#493631" strokeLinecap="round" strokeWidth="1.8" d="M22 24h.6m10 0h.6" />
          <path fill="none" stroke="#984c42" strokeLinecap="round" d="M25 31q3 2 6 0" />
          {second && (
            <path
              stroke="#463527"
              strokeWidth="1.1"
              fill="none"
              d="M18 24a4 4 0 1 0 8 0a4 4 0 1 0-8 0m12 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0m-4 0h4"
            />
          )}
        </g>
      )}
    </svg>
  )
}
