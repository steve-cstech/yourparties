// Test stub for next/headers (aliased in vitest.config.ts). Importable so modules
// that reference it can load; never asserted on. Calling cookies()/headers() for
// real requires a request scope, which unit tests don't exercise.
export const headers = async () => new Headers()
export const cookies = async () => ({
  get: (_n: string) => undefined as { value: string } | undefined,
  getAll: () => [] as { name: string; value: string }[],
  has: (_n: string) => false,
  set: (..._a: unknown[]) => {},
  delete: (..._a: unknown[]) => {},
})
