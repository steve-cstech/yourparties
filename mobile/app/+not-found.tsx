import { UnknownLink } from '../src/UnknownLink'

// Any address no screen matches: a host link with extra text on the end, say.
// expo-router's own screen prints the whole address, and a host link's address IS
// its secret, so this one never reads the path (no usePathname, no params), and
// nothing here logs it.
export default function NotFound() {
  return <UnknownLink />
}
