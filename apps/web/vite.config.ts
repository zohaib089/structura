import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

const base = process.env.VITE_BASE ?? '/'

// https://vite.dev/config/
export default defineConfig({
  base,
  plugins: [vue()],
  optimizeDeps: {
    // The scan worker is not reachable from index.html. Listing it lets Vite prebundle the engine's dependencies
    // at start-up instead of finding them mid-scan, which would reload the page and drop a running scan.
    entries: ['index.html', 'src/browser-scan/scan.worker.ts']
  },
  server: {
    host: '0.0.0.0',
    fs: { allow: [fileURLToPath(new URL('../..', import.meta.url))] },
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:4100',
        changeOrigin: true
      },
      '/health': {
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:4100',
        changeOrigin: true
      }
    }
  }
})
