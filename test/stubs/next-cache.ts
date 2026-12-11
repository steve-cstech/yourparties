// Test stub for next/cache (aliased in vitest.config.ts). revalidatePath requires a
// Next request scope, which the test runner doesn't have. Isolation plumbing only —
// no test asserts on it; behavior is tested against real code / real Supabase.
export const revalidatePath = (..._a: unknown[]) => {}
export const revalidateTag = (..._a: unknown[]) => {}
