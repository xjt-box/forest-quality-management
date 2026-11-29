import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const proxyTarget =
    env.VITE_BACKEND_PROXY_TARGET || 'http://127.0.0.1:8080'

  return {
    base: '/forest-quality/',
    plugins: [react()],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, 'src'),
      },
    },
    server: {
      // Bind IPv4+IPv6 so both http://127.0.0.1:5175 and http://localhost:5175 work.
      // macOS Vite default can listen only on ::1 → 127.0.0.1 shows blank/connection refused.
      host: true,
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': {
          target: proxyTarget,
          changeOrigin: true,
        },
      },
    },
    preview: {
      host: true,
      port: 5173,
    },
  }
})
