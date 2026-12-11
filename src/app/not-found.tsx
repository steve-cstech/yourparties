import Link from 'next/link'

export default function NotFound() {
  return (
    <main className="shell">
      <div className="success" style={{ paddingTop: 64 }}>
        <h1 style={{ fontSize: '2.2rem' }}>That party&rsquo;s not here</h1>
        <p className="muted" style={{ margin: '12px 0 24px' }}>
          This link doesn&rsquo;t exist (or the party was removed). Why not throw one of your own?
        </p>
        <Link href="/" className="btn btn-primary btn-lg">
          Go home
        </Link>
      </div>
    </main>
  )
}
