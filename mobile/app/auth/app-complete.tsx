import { router } from 'expo-router'
import { useEffect } from 'react'
import { goHome } from '../../src/ui'

// https://www.yourparties.com/auth/app-complete is where the OAuth callback hands the
// sign-in sheet its result (a verified universal link / App Link). openAuthSessionAsync
// reads the URL itself, but on Android the link also reaches the router and pushes
// this route on top of the sign-in screen, which is where the sheet's result (and
// any error message) lands. So this screen renders nothing and gets out of the way:
// back to the screen underneath, or home (goHome) when there is nothing underneath. Never replace('/signin') — a fresh sign-in screen would lose the error the result set.
// A successful sign-in's own goHome() lands on / either way.
export default function AuthComplete() {
  useEffect(() => {
    if (router.canGoBack()) router.back()
    else goHome()
  }, [])
  return null
}
