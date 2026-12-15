import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueJsx from '@vitejs/plugin-vue-jsx'
import vueDevTools from 'vite-plugin-vue-devtools'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { rustWasm } from './vite.config.wasm'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

export default defineConfig(({ mode }) => ({
  define: {
    'import.meta.env.DEBUG': JSON.stringify(process.env.DEBUG ?? '')
  },
  base: '/static/', //needs to be here for correct nginx serving!
  plugins: [rustWasm(), vue(), vueJsx(), ...(mode === 'development' ? [vueDevTools()] : [])],

  build: {
    manifest: true,
    outDir: resolve(__dirname, '../staticfiles'),
    // Keep non-Vite static assets (e.g. Django/admin/docs) intact.
    emptyOutDir: false,
    target: 'esnext',
    commonjsOptions: {
      transformMixedEsModules: true
    },
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'src/main.ts')
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: '[name].js',
        assetFileNames: '[name].[ext]',
        format: 'es'
      },
      external: ['fsevents']
    }
  },

  esbuild: {
    target: 'esnext',
    // Clinical data must never be emitted through browser diagnostics.
    drop: mode === 'production' ? ['console', 'debugger'] : []
  },

  server: {
    cors: true,
    host: '127.0.0.1',
    port: 5173,
    hmr: { host: '127.0.0.1' },
    proxy: {
      '/analytics/': {
        target: 'http://localhost:8000',
        ws: true
      },
      '/endoreg-api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        secure: false
      },
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        secure: false
      },
      '/dtypes-api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        secure: false
      },
      '/static': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        secure: false
      },
      '/admin': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        secure: false
      }
    }
  },

  resolve: {
    alias: {
      '@': resolve(__dirname, 'src')
    }
  },

  css: {
    preprocessorOptions: {
      scss: {
        additionalData: `@import "@/public/assets/scss/material-dashboard/_variables.scss";`
      }
    }
  }
}))
