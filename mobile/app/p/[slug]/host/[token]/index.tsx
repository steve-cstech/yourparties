import { useLocalSearchParams } from 'expo-router'
import { api } from '../../../../../src/api'
import { captureHostLink } from '../../../../../src/links'
import { LinkCapture, NOT_A_LINK } from '../../../../../src/LinkCapture'
import { saveHostLink } from '../../../../../src/secure'

// A host link opened from a message or email: https://www.yourparties.com/p/<slug>/host/<token>.
// The server is asked which party the token opens first, and only a token that opens
// this very slug is kept on this device (Keychain / Keystore), so a wrong link can't
// replace a good one already held. Then the dashboard opens.
export default function HostLink() {
  const { slug, token } = useLocalSearchParams<{ slug?: string; token?: string }>()
  return (
    <LinkCapture
      linkKey={`${slug}/${token}`}
      refused={NOT_A_LINK}
      resolve={async () => {
        const link = captureHostLink({ slug, token })
        if (!link) return { error: NOT_A_LINK }
        const party = await api.partyByLink(link.hostToken)
        if (party.slug !== link.slug) return { error: NOT_A_LINK }
        await saveHostLink(link)
        return { to: { pathname: '/party/[slug]', params: { slug: link.slug } } }
      }}
    />
  )
}
