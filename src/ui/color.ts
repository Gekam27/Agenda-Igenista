/**
 * Colori liberi per gli studi.
 *
 * Da un solo colore scelto dall'utente ricaviamo le quattro varianti del design
 * system (segno pieno, fondo tenue, testo, badge), separatamente per tema chiaro
 * e scuro, controllando il contrasto WCAG: qualunque tinta si scelga, il nome
 * dello studio e il numero nel badge restano leggibili.
 */

export type RGB = [number, number, number]
type OKLCH = [number, number, number]

/** Fondi del design system (tokens.css) su cui misurare il contrasto. */
export const SURFACES = {
  light: { paper: '#F5F3EE', surface: '#FFFFFF', ink: '#1B1F27' },
  dark: { paper: '#121417', surface: '#1B1E22', ink: '#EDEBE6' },
} as const

export function isHex(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
}

export function hexToRgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function rgbToHex([r, g, b]: RGB): string {
  return '#' + [r, g, b].map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0')).join('').toUpperCase()
}

const toLin = (c: number) => {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const fromLin = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055)

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(toLin)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

function toOklab(hex: string): RGB {
  const [r, g, b] = hexToRgb(hex).map(toLin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

function fromOklab([L, a, b]: RGB): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return rgbToHex([
    fromLin(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLin(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLin(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ])
}

export function toOklch(hex: string): OKLCH {
  const [L, a, b] = toOklab(hex)
  return [L, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360]
}

/** Da OKLCH a hex, riducendo il croma finché il colore entra nello sRGB. */
export function fromOklch([L, C, H]: OKLCH): string {
  const h = (H * Math.PI) / 180
  for (let c = C; c >= 0; c -= 0.005) {
    const [a, b] = [c * Math.cos(h), c * Math.sin(h)]
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
    const lin = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ]
    if (lin.every((v) => v >= -0.0005 && v <= 1.0005)) return fromOklab([L, a, b])
  }
  return fromOklab([L, 0, 0])
}

/** Distanza percettiva (OKLab ×100): sotto ~10 due studi si confondono. */
export function distance(a: string, b: string): number {
  const [x, y] = [toOklab(a), toOklab(b)]
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) * 100
}

/** Schiarisce o scurisce (solo la luminosità, tinta e croma restano) finché il contrasto con `bg` raggiunge `min`. */
export function ensureContrast(hex: string, bg: string, min: number): string {
  if (contrast(hex, bg) >= min) return hex
  const [L, C, H] = toOklch(hex)
  const darker = luminance(bg) > 0.18
  for (let i = 1; i <= 100; i++) {
    const nl = darker ? L - i * 0.01 : L + i * 0.01
    if (nl <= 0 || nl >= 1) break
    const out = fromOklch([nl, C, H])
    if (contrast(out, bg) >= min) return out
  }
  return darker ? '#000000' : '#FFFFFF'
}

/** Mescola due colori in OKLab: t = quota di `a`. */
export function mix(a: string, b: string, t: number): string {
  const [x, y] = [toOklab(a), toOklab(b)]
  return fromOklab([0, 1, 2].map((i) => x[i] * t + y[i] * (1 - t)) as RGB)
}

export type StudioTone = { main: string; soft: string; ink: string; badge: string; badgeText: string }

/**
 * Le varianti di un colore studio per un tema.
 * - main: il colore com'è (in scuro un filo più luminoso se si perde sul fondo),
 *   almeno 1,8:1 sul fondo per barre e righe;
 * - soft: fondo tenue delle card;
 * - ink: testo sul fondo tenue, ≥ 4,5:1;
 * - badge + badgeText: cerchio col numero, ≥ 4,5:1 tra loro.
 */
export function studioTone(hex: string, theme: 'light' | 'dark'): StudioTone {
  const s = SURFACES[theme]
  const main = ensureContrast(hex, s.paper, 1.8)
  const soft = theme === 'light' ? mix(hex, s.surface, 0.14) : mix(hex, s.surface, 0.2)
  const ink = ensureContrast(hex, soft, 4.5)
  const white = '#FFFFFF'
  const dark = SURFACES.light.ink
  let badge: string
  let badgeText: string
  if (contrast(main, white) >= 4.5) [badge, badgeText] = [main, white]
  else if (contrast(main, dark) >= 4.5 && theme === 'dark') [badge, badgeText] = [main, dark]
  else [badge, badgeText] = [ensureContrast(main, white, 4.5), white]
  return { main, soft, ink, badge, badgeText }
}

/**
 * Tavolozza proposta: 16 tinte ben distinte, ordinate per tonalità. Le prime tre
 * sono quelle storiche del design system (blu, arancio, verde acqua).
 */
export const STUDIO_PALETTE: { hex: string; name: string }[] = [
  { hex: '#257DE0', name: 'Blu' },
  { hex: '#F47230', name: 'Arancio' },
  { hex: '#00B894', name: 'Verde acqua' },
  { hex: '#8E5BD9', name: 'Viola' },
  { hex: '#D6336C', name: 'Lampone' },
  { hex: '#E0A800', name: 'Senape' },
  { hex: '#2F9E44', name: 'Verde' },
  { hex: '#0FA3B1', name: 'Turchese' },
  { hex: '#3B5BDB', name: 'Indaco' },
  { hex: '#C2255C', name: 'Ciliegia' },
  { hex: '#E8590C', name: 'Ruggine' },
  { hex: '#7A8B2A', name: 'Oliva' },
  { hex: '#A0522D', name: 'Terracotta' },
  { hex: '#E64980', name: 'Rosa' },
  { hex: '#5C7CFA', name: 'Pervinca' },
  { hex: '#6B7280', name: 'Ardesia' },
]
