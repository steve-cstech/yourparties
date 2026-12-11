'use client'

import { useRef, useState, useTransition } from 'react'
import { addPhoto, deletePhoto } from '@/actions/photos'
import { orOffline } from '@/lib/offline'
import { photoActionLabel } from '@/lib/field-a11y'
import { shrinkForUpload } from '@/lib/shrink-image'
import { photoImgProps } from '@/lib/image-variants'
import type { PhotoView } from '@/lib/types'
import { LiveError } from './LiveError'
import { nearestIn, useFocusKeeper } from './use-focus-keeper'

// Guest photo wall on the recap. Photos are the reason people re-open the link —
// and every re-open is another CTA impression. Upload reuses the cover pattern
// (FormData → Server Action); each owner can remove their own.
//
// Two pieces so the recap can put the uploader in the invite card and the grid in
// the board column: PhotoUpload (hidden file input + button) and PhotoGrid.

export function PhotoUpload({ slug, name, label = 'Upload photos' }: { slug: string; name: string; label?: string }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (pending) return
    const file = e.target.files?.[0]
    if (!file) return
    setError(null)
    start(async () => {
      const shrunk = await shrinkForUpload(file)
      if (!shrunk.ok) {
        setError(shrunk.error)
      } else {
        const fd = new FormData()
        fd.set('slug', slug)
        fd.set('photo', shrunk.file)
        if (name.trim()) fd.set('guest_name', name.trim())
        const res = await orOffline(addPhoto(fd))
        if (!res.ok) setError(res.error)
      }
      if (inputRef.current) inputRef.current.value = '' // allow re-picking the same file
    })
  }

  return (
    <div className="photo-add">
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={onPick}
        disabled={pending}
        tabIndex={-1}
        aria-hidden
        style={{ display: 'none' }}
      />
      {/* aria-disabled while uploading, not disabled: it keeps focus. */}
      <button
        className="btn btn-primary btn-block"
        type="button"
        onClick={() => {
          if (!pending) inputRef.current?.click()
        }}
        aria-disabled={pending || undefined}
      >
        {pending ? 'Uploading…' : label}
      </button>
      <LiveError error={error} />
    </div>
  )
}

// Saves every photo. Each anchor is created and clicked synchronously inside the
// click handler, so the whole batch stays within the user gesture (an awaited fetch
// before each click would leave every download after the first outside it, and
// browsers block those). Storage is a Supabase public bucket: `?download=<name>`
// makes it answer with Content-Disposition: attachment, which is what lets a
// cross-origin anchor save rather than navigate. Chrome asks once to allow
// multiple downloads from the site; nothing else to handle.
function downloadAll(photos: PhotoView[]) {
  photos.forEach((p, i) => {
    const name = `party-photo-${i + 1}.jpg`
    const a = document.createElement('a')
    a.href = `${p.image_url}${p.image_url.includes('?') ? '&' : '?'}download=${name}`
    a.download = name
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
  })
}

export function PhotoGrid({ slug, photos }: { slug: string; photos: PhotoView[] }) {
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const keeper = useFocusKeeper()

  // The tile (and its focused ×) goes once the page revalidates: focus moves to
  // the nearest remaining remove button, else the section heading.
  const remove = (photoId: string, origin: HTMLElement) => {
    if (pending) return
    setError(null)
    keeper.keep(origin, nearestIn(origin.closest('figure'), 'button.photo-grid__del'), () => titleRef.current)
    start(async () => {
      const fd = new FormData()
      fd.set('slug', slug)
      fd.set('photo_id', photoId)
      const res = await orOffline(deletePhoto(fd))
      if (!res.ok) {
        keeper.cancel()
        setError(res.error)
      }
    })
  }

  return (
    <section className="card" aria-labelledby="photos-title">
      <div className="card__head">
        <h2 className="card__title" id="photos-title" ref={titleRef} tabIndex={-1}>
          Photos
        </h2>
        {photos.length > 0 && (
          <button type="button" className="link-btn" onClick={() => downloadAll(photos)}>
            Download all
          </button>
        )}
      </div>

      {photos.length > 0 ? (
        <div className="photo-grid photo-grid--recap">
          {photos.map((p, i) => (
            <figure key={p.id} className="photo-grid__item">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                {...photoImgProps(p.image_url, i === 0 ? 'wallFirst' : 'wall')}
                alt={p.added_by_name ? `Photo by ${p.added_by_name}` : 'Party photo'}
                loading="lazy"
                decoding="async"
              />
              {p.added_by_name && <figcaption>{p.added_by_name}</figcaption>}
              {p.mine && (
                <button
                  className="photo-grid__del"
                  type="button"
                  onClick={(e) => remove(p.id, e.currentTarget)}
                  aria-disabled={pending || undefined}
                  aria-label={photoActionLabel('Remove', p.added_by_name, i)}
                >
                  ×
                </button>
              )}
              {!p.mine && (
                // Plain link to the report page — no client state. The photo id is
                // re-verified against the party server-side before it's stored.
                <a
                  className="photo-grid__del photo-grid__report"
                  href={`/p/${slug}/report?photo=${p.id}`}
                  aria-label={photoActionLabel('Report', p.added_by_name, i)}
                  title="Report this photo"
                >
                  ⚑
                </a>
              )}
            </figure>
          ))}
        </div>
      ) : (
        <p className="muted" style={{ marginTop: 0 }}>
          Photos from the night will show here.
        </p>
      )}
      <LiveError error={error} />
    </section>
  )
}
