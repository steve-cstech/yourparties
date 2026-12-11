// A broken "Where new hosts came from" read reaches monitoring, not just /admin's
// "Could not load" (reportError writes the console line every report starts with).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getHostSources } from '@/lib/metrics'

afterEach(() => vi.restoreAllMocks())

describe('getHostSources', () => {
  it('reports a failed read and returns null', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = { rpc: async () => ({ data: null, error: { message: 'boom' } }) }
    expect(await getHostSources(failing as never)).toBeNull()
    expect(logged).toHaveBeenCalledWith('[%s] %s', 'admin', 'host sources failed', expect.anything(), '')
  })
})
