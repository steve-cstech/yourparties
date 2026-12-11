export interface Report {
  area: string
  message: string
  throttle?: string
}

// '@/lib/monitoring' with reportError recording into `reports` instead of logging:
//   vi.mock('@/lib/monitoring', async (orig) => (await import('../helpers/monitoring')).capturing(h.reports, orig))
export async function capturing(
  reports: Report[],
  importOriginal: () => Promise<typeof import('@/lib/monitoring')>,
): Promise<typeof import('@/lib/monitoring')> {
  const mod = await importOriginal()
  return {
    ...mod,
    reportError: (area: string, message: string, opts?: { throttle?: string }) =>
      void reports.push({ area, message, throttle: opts?.throttle }),
  }
}
