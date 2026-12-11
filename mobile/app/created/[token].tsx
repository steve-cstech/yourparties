import { useLocalSearchParams } from 'expo-router'
import { api } from '../../src/api'
import { captureHostLink, TOKEN_RE } from '../../src/links'
import { LinkCapture, NOT_A_LINK } from '../../src/LinkCapture'
import { saveHostLink } from '../../src/secure'

// The "your party is ready" page: https://www.yourparties.com/created/<token>. The
// token is the host link's secret; the party it opens is looked up by it.
export default function Created() {
  const { token } = useLocalSearchParams<{ token?: string }>()
  return (
    <LinkCapture
      linkKey={String(token)}
      refused="That link has expired or isn't a host link"
      resolve={async () => {
        if (typeof token !== 'string' || !TOKEN_RE.test(token)) return { error: NOT_A_LINK }
        const party = await api.partyByLink(token)
        const link = captureHostLink({ slug: party.slug, token })
        if (!link) return { error: NOT_A_LINK }
        await saveHostLink(link)
        return { to: { pathname: '/party/[slug]/created', params: { slug: link.slug } } }
      }}
    />
  )
}
