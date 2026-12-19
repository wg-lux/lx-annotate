import { defineConfig } from 'vite'
import type { Plugin } from 'postcss'
import vue from '@vitejs/plugin-vue'
import vueJsx from '@vitejs/plugin-vue-jsx'
import vueDevTools from 'vite-plugin-vue-devtools'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { rustWasm } from './vite.config.wasm'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

// Shade CSS paints only. A filter on the app would also change clinical media.
const nightPalette: Plugin = {
  postcssPlugin: 'lx-night-palette',
  OnceExit(root) {
    const colors = new Map<string, string>()
    const literal = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?)\([\d.,% /]+\)|(?<![\w-])white(?![\w-])/gi
    const paint = /^(?:--|background|border|color|outline|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|scrollbar-color|text-decoration)/
    root.walkDecls((decl) => {
      if (!paint.test(decl.prop)) return
      if (/url\(|['"]/.test(decl.value)) return
      decl.value = decl.value.replace(literal, (color) => {
        const name = '--lx-night-' + Buffer.from(color).toString('hex')
        colors.set(name, color)
        return `var(${name}, ${color})`
      })
    })
    if (!colors.size) return
    const channels = ['r', 'g', 'b'].map((c) => `calc(${c} * var(--lx-brightness))`).join(' ')
    const palette = Array.from(colors, ([name, color]) => `${name}:rgb(from ${color} ${channels});`)
    // Vue scopes style blocks after PostCSS. The palette belongs to the document.
    const selector = ':root[data-night-mode]'
    const scoped = root.source?.input.file?.includes('&scoped=')
    root.append(`@media screen { @supports (color: rgb(from red r g b)) {
      ${scoped ? `:global(${selector})` : selector} { ${palette.join('')} }
    } }`)
  }
}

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
    postcss: { plugins: [nightPalette] },
    preprocessorOptions: {
      scss: {
        additionalData: `@import "@/public/assets/scss/material-dashboard/_variables.scss";`
      }
    }
  }
}))
