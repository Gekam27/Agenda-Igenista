import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { configDefaults, defineConfig } from 'vitest/config'
import { VitePWA } from 'vite-plugin-pwa'
import pkg from './package.json' with { type: 'json' }

// Sincronizzazione cifrata: l'unico server esterno ammesso è il progetto Supabase (UE).
// L'indirizzo arriva da .env.production (pubblico: la chiave "anon" non è un segreto).
function supabaseOrigin(mode: string): string {
  const url = loadEnv(mode, process.cwd(), 'VITE_').VITE_SUPABASE_URL
  try {
    return url ? new URL(url).origin : ''
  } catch {
    return ''
  }
}

/**
 * Ambienti: "production" (l'app vera, .env.production) e "prova" (staging:
 * secondo progetto Supabase con dati finti, .env.prova). La build di prova non deve
 * MAI puntare al database vero: se succede, si ferma.
 */
function checkEnvironment(mode: string): void {
  if (mode !== 'prova') return
  const prova = supabaseOrigin('prova')
  const prod = supabaseOrigin('production')
  if (prova && prova === prod) {
    throw new Error("La build di prova punta al Supabase di produzione: correggi .env.prova")
  }
}
const appName = (mode: string) => (mode === 'prova' ? 'PROVA · Agenda Igienista' : 'Agenda Igienista')

// base relativo: l'app funziona sia alla radice di un dominio sia in una sottocartella
// (es. GitHub Pages /agenda-igienista/).
const csp = (supabase: string) => [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  `connect-src 'self'${supabase ? ' ' + supabase : ''}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

/**
 * Intestazioni HTTP per l'indirizzo dedicato (Cloudflare Pages legge dist/_headers;
 * GitHub Pages lo ignora). Stessa CSP del <meta>, più ciò che solo
 * un'intestazione può fare (frame-ancestors). Vedi docs/INDIRIZZO-DEDICATO.md.
 */
const headers = (policy: string) => `/*
  Content-Security-Policy: ${policy}; frame-ancestors 'none'
  Strict-Transport-Security: max-age=31536000
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: geolocation=(), payment=(), usb=()
  Cross-Origin-Opener-Policy: same-origin

/
  Cache-Control: no-cache
/index.html
  Cache-Control: no-cache
/sw.js
  Cache-Control: no-cache
/manifest.webmanifest
  Cache-Control: no-cache

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/pc.html
  Cache-Control: no-store
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
/pc
  Cache-Control: no-store
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
`

export default defineConfig(({ mode }) => (checkEnvironment(mode), {
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  // Secondo ingresso: pagina PC per ricevere la nota (In poltrona, Fase 4). Fuori dal service worker.
  build: { rollupOptions: { input: { main: 'index.html', pc: 'pc.html' } } },
  plugins: [
    react(),
    {
      // CSP solo nella build: in sviluppo Vite inietta script inline per l'HMR.
      name: 'agenda-csp',
      apply: 'build',
      transformIndexHtml: (html: string) =>
        html
          .replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp(supabaseOrigin(mode))}" />`)
          .replace(/<title>[^<]*<\/title>/, (t) => (mode === 'prova' ? t.replace('<title>', '<title>PROVA · ') : t)),
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: '_headers', source: headers(csp(supabaseOrigin(mode))) })
      },
    },
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/sw',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: false,
      // pc.html e i suoi file non vanno nella cache del service worker (pagina senza stato, sempre dalla rete).
      injectManifest: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'], globIgnores: ['pc.html', 'assets/pc-*'] },
      manifest: {
        name: appName(mode),
        short_name: mode === 'prova' ? 'Agenda PROVA' : 'Agenda',
        description: "L'agenda personale dell'igienista dentale che lavora in più studi",
        lang: 'it',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#F7F6F0',
        theme_color: '#105653',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      devOptions: { enabled: false },
    }),
    {
      // Pagina PC (In poltrona, Fase 4): niente manifest (VitePWA lo aggiunge a ogni pagina HTML). Dopo VitePWA.
      name: 'agenda-pc-isolata',
      apply: 'build',
      enforce: 'post',
      transformIndexHtml: {
        order: 'post',
        handler: (html: string, ctx: { filename: string }) =>
          /(^|[\\/])pc\.html$/.test(ctx.filename) ? html.replace(/\s*<link rel="manifest"[^>]*>/g, '') : html,
      },
    },
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // mcp/ ha i suoi test e le sue dipendenze (cd mcp && npm test).
    exclude: [...configDefaults.exclude, 'mcp/**', 'e2e/**'],
  },
}))
