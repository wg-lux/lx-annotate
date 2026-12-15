/// <reference types="vite/client" />

declare module 'virtual:*-wasm' {
  const encodedWasm: string
  export default encodedWasm
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, unknown>, unknown, unknown>
  export default component
}

interface ImportMetaEnv {
  readonly DEBUG?: string
  readonly VITE_API_BASE_URL: string
  readonly VITE_API_PREFIX?: string
  readonly VITE_ENDOREG_API_PREFIX?: string
  readonly VITE_DTYPES_API_PREFIX?: string
  readonly VITE_ENABLE_DEBUG?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
