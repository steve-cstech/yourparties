// Types for publish-app-update-core.mjs (plain JS so `node` runs it directly).

export const PRODUCTION_SITE_URL: string
export const PLATFORMS: string[]

export type PublishArgs =
  | { mode: 'publish'; message: string; dryRun: boolean }
  | { mode: 'verify'; dir: string; forbid: string[] }
  | { mode: 'rehearse'; dir: string; expectLeftovers: number | null }
  | { mode: 'fingerprint' }

export function parseArgs(argv: string[], opts?: { npmDryRun?: boolean }): PublishArgs

export function siteUrlIn(text: string): string | null

export interface StraySiteUrl {
  where: string
  value: string
}

export function straySiteUrls(input: {
  shell: string | undefined
  files: { name: string; text: string }[]
}): StraySiteUrl[]

export function bundleEnv(env: Record<string, string | undefined>): Record<string, string | undefined>

export function exportArgs(dir: string): string[]

export function easUpdateArgs(message: string, dir: string): string[]

export function rehearsalDirProblem(inside: string): string | null

export function fingerprintProblems(expected: Record<string, unknown>, actual: Record<string, string | null>): string[]

export function gitProblems(input: { status: string; head: string; originMain: string }): string[]

export function bundleProblems(bundles: { name: string; bytes: Buffer }[], forbid: string[]): string[]
