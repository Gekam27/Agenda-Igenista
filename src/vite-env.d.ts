/// <reference types="vite/client" />
declare const __APP_VERSION__: string

interface ImportMetaEnv {
  /** URL del progetto Supabase (regione UE). Vuoto = sincronizzazione non disponibile. */
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  /** Chiave pubblica VAPID per la notifica del mattino ad app chiusa (Web Push). */
  readonly VITE_VAPID_PUBLIC_KEY?: string
}
