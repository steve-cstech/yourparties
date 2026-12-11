import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Neutralize Next request-scope/import guards so server modules can be
      // loaded in the test runner. These are isolation plumbing only — no test
      // asserts on them; behavior is tested against real code / real Supabase.
      'server-only': fileURLToPath(new URL('./test/stubs/server-only.ts', import.meta.url)),
      'next/headers': fileURLToPath(new URL('./test/stubs/next-headers.ts', import.meta.url)),
      'next/cache': fileURLToPath(new URL('./test/stubs/next-cache.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    setupFiles: ['./test/setup-env.ts'],
    include: ['test/**/*.test.ts'],
  },
})
