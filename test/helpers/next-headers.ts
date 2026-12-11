
// A per-test cookie jar and client IP for `next/headers`: inputs to the code under
// test, nothing it decides. Used from a vi.mock factory:
//   vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))
// where `h` is vi.hoisted and holds the jar (and optionally the ip).
export function nextHeaders(h: { jar: Map<string, string>; ip?: string }) {
  return {
    headers: async () => new Headers(h.ip ? { 'x-forwarded-for': h.ip } : {}),
    cookies: async () => ({
      get: (n: string) => (h.jar.has(n) ? { value: h.jar.get(n) as string } : undefined),
      getAll: () => [...h.jar].map(([name, value]) => ({ name, value })),
      has: (n: string) => h.jar.has(n),
      set: (n: string, v: string) => void h.jar.set(n, v),
      delete: (n: string) => void h.jar.delete(n),
    }),
  }
}

