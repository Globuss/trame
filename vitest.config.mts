import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'
export default defineConfig({
  resolve: {
    alias: {
      '@': resolve('apps/web/src'),
      '@trame/domain': resolve('libs/domain/src/index.ts'),
      '@trame/kernels': resolve('libs/kernels/src/index.ts'),
    },
  },
  test: { include: ['apps/web/**/*.test.ts', 'libs/**/*.test.ts'] },
})
