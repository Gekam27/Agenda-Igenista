import { fileURLToPath } from 'node:url'
import { resolve, sep } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const root = fileURLToPath(new URL('./design/playground', import.meta.url))
const modules = resolve(root, '../../node_modules')
const local = { host: '127.0.0.1', strictPort: true }
const policy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "font-src 'self'", "img-src 'self' data:", "connect-src 'self'",
  "frame-src 'self'", "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'",
].join('; ')

// Punto di ingresso e cartella di uscita separati. Nessun plugin, asset o .env della PWA.
export default defineConfig({
  root,
  envDir: false,
  envPrefix: 'NORDIC_LAB_PUBLIC_',
  publicDir: false,
  plugins: [
    react(),
    {
      name: 'solo-laboratorio',
      enforce: 'pre',
      load(id) {
        const path = id.split('?')[0]
        if (path.startsWith('/') && ![root, modules].some(dir => path.startsWith(dir + sep))) {
          this.error(`Import esterno al laboratorio: ${path}`)
        }
      },
    },
  ],
  server: { ...local, port: 5184, fs: { strict: true, allow: [root, modules] } },
  preview: { ...local, port: 5185, headers: { 'Content-Security-Policy': policy } },
  build: {
    outDir: resolve(root, '../../dist-playground'),
    emptyOutDir: true,
    assetsInlineLimit: 0,
  },
})
