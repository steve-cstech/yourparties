// Accessible-name and error-wiring helpers for the guest and host forms.
// Deliberately client-safe/pure (no imports): the browser and the tests share it.

type MaybeId = string | false | null | undefined

/** Joins the ids that are set into one `aria-describedby` value, or undefined when none are. */
export function describedBy(...ids: MaybeId[]): string | undefined {
  const set = ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
  return set.length > 0 ? set.join(' ') : undefined
}

/**
 * The attributes a field carries for its own error: `aria-invalid` and the error's id
 * in `aria-describedby` only while `invalid`, after any always-present hints. When
 * it isn't invalid, neither attribute claims an error that isn't on the page.
 */
export function fieldErrorProps(
  invalid: boolean,
  errorId: string,
  ...hintIds: MaybeId[]
): { 'aria-invalid'?: true; 'aria-describedby'?: string } {
  const describedby = describedBy(...hintIds, invalid && errorId)
  return {
    ...(invalid ? { 'aria-invalid': true as const } : {}),
    ...(describedby ? { 'aria-describedby': describedby } : {}),
  }
}

/**
 * A distinct name for a photo's remove/report control, so a screen reader's list of
 * buttons doesn't read "Remove photo" twelve times. `index` is zero-based and always
 * included: one guest's own photos (the only ones they can remove) share a name.
 */
export function photoActionLabel(verb: 'Remove' | 'Report', addedBy: string | null, index: number): string {
  const name = addedBy?.trim()
  return name ? `${verb} photo ${index + 1} by ${name}` : `${verb} photo ${index + 1}`
}
