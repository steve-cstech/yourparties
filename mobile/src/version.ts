// Is `current` (this build, from app.json) older than `min` (the server's
// minAppVersion)? Plain x.y.z only, compared number by number — 1.10.0 is newer
// than 1.9.0. Anything that won't parse is "not older": the update gate must fail
// open, or one bad deploy would lock every host out.
const VERSION = /^(\d+)\.(\d+)\.(\d+)$/

export function isOlderVersion(current: string | undefined, min: string | undefined): boolean {
  const a = VERSION.exec(current ?? '')
  const b = VERSION.exec(min ?? '')
  if (!a || !b) return false
  for (let i = 1; i <= 3; i++) {
    const x = Number(a[i])
    const y = Number(b[i])
    if (x !== y) return x < y
  }
  return false
}

// The line at the foot of Account: the store version, plus the update it is running
// when that isn't the one built into the app (an over-the-air update), so support
// and testing can tell which code a phone has. Only the update id's first 8
// characters: enough to match it against `eas update:list`.
export function versionLabel(version: string | undefined, updateId: string | null, isEmbeddedLaunch: boolean): string {
  const base = `YourParties ${version ?? ''}`.trim()
  return !isEmbeddedLaunch && updateId ? `${base} · update ${updateId.slice(0, 8)}` : base
}
