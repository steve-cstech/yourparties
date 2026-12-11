import type { CSSProperties } from 'react'
import { signOut } from '@/actions/account'

// The sign-out control: a plain form posting to the signOut server action — no
// client JS needed, so this stays a Server Component. Shared by /parties (empty
// state + list state) and the signed-in /signin card.
//
// variant 'link' renders an inline text button for the "{email} · sign out" line.
// then="signin" lands on /signin afterwards (the re-sign-in before deleting an account).
export function SignOutButton({
  block = false,
  variant = 'button',
  then,
  style,
  children,
}: {
  block?: boolean
  variant?: 'button' | 'link'
  then?: 'signin'
  style?: CSSProperties
  children?: React.ReactNode
}) {
  const thenField = then && <input type="hidden" name="then" value={then} />
  if (variant === 'link') {
    return (
      <form action={signOut} style={{ display: 'inline', ...style }}>
        {thenField}
        <button className="link-btn" type="submit">
          {children ?? 'sign out'}
        </button>
      </form>
    )
  }
  return (
    <form action={signOut} style={style}>
      {thenField}
      <button className={block ? 'btn btn-ghost btn-block' : 'btn btn-ghost'} type="submit">
        {children ?? 'Sign out'}
      </button>
    </form>
  )
}
