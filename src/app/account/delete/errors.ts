// The /account/delete error banners, keyed by the ?error= that deleteMyAccount
// redirects with. Pure, so the unit tests can cover the lookup.
const ERRORS: Record<string, string> = {
  confirm: 'Type DELETE in the box to confirm.',
  reauth: 'Please sign in again first. You signed in more than 10 minutes ago.',
  failed:
    'Something went wrong, so your account was not deleted, though some of its parties may already be gone. ' +
    'You have been signed out: sign in again and come back here to finish.',
}

/** The banner for a ?error= value, or undefined. Own keys only: `__proto__` is not an error. */
export function errorMessageFor(error: unknown): string | undefined {
  return typeof error === 'string' && Object.hasOwn(ERRORS, error) ? ERRORS[error] : undefined
}
