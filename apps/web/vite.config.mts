import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
const root = import.meta.dirname
export default defineConfig({
  root,
  plugins: [react(), tailwindcss()],
  // Ces modules chargent leur binaire relativement à import.meta.url, même en développement.
  optimizeDeps: { exclude: ['@scalar/rust-fmt', '@wasm-fmt/ruff_fmt', 'brotli-dec-wasm'] },
  resolve: {
    alias: {
      '@': resolve(root, 'src'),
      '@trame/execution-contract': resolve(root, '../../libs/execution-contract/src/index.ts'),
      '@trame/domain': resolve(root, '../../libs/domain/src/index.ts'),
      '@trame/kernels': resolve(root, '../../libs/kernels/src/index.ts'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: { allow: [resolve(root, '../..')] },
    proxy: { '/api': { target: 'http://127.0.0.1:3333', changeOrigin: false } },
    headers: {
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; connect-src 'self' ws://127.0.0.1:5173; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    },
  },
  worker: { format: 'es' },
  build: {
    assetsInlineLimit: 0,
    outDir: resolve(root, '../../dist/apps/web'),
    emptyOutDir: true,
    target: 'es2022',
  },
})
