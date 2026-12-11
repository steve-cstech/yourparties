'use client'

import { useId, useRef, useState, useTransition, type FormEvent } from 'react'
import { addSong, deleteSong } from '@/actions/songs'
import { orOffline } from '@/lib/offline'
import { describedBy, fieldErrorProps } from '@/lib/field-a11y'
import type { SongView } from '@/lib/types'
import { LiveError } from './LiveError'
import { nearestIn, useFocusKeeper } from './use-focus-keeper'

export type SongOptAction = { type: 'add'; title: string; artist: string; name: string }

// Optimistic append so the tab's "Playlist · n" count moves on Add, before the
// revalidated server data lands.
export function applySongsOpt(cur: SongView[], action: SongOptAction): SongView[] {
  return [...cur, {
    id: 'optimistic',
    title: action.title,
    artist: action.artist || null,
    added_by_name: action.name,
    mine: true,
  }]
}

export function Playlist({
  slug,
  songs,
  addOpt,
  name,
  onDone,
}: {
  slug: string
  songs: SongView[]
  addOpt: (a: SongOptAction) => void
  name: string
  onDone: () => void
}) {
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [error, setError] = useState<string | null>(null)
  // True while `error` is about the empty title field (not a server refusal).
  const [titleError, setTitleError] = useState(false)
  // Bumped on each refused Add, so the same message is announced again.
  const [attempt, setAttempt] = useState(0)
  const [pending, start] = useTransition()
  const hasName = name.trim().length > 0
  const errorId = useId()
  const nameHintId = useId()
  const titleRef = useRef<HTMLInputElement>(null)
  const keeper = useFocusKeeper()

  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!hasName || pending) return
    if (!title.trim()) {
      setError('Add a song title.')
      setTitleError(true)
      setAttempt((n) => n + 1)
      return
    }
    setError(null)
    setTitleError(false)
    start(async () => {
      addOpt({ type: 'add', title: title.trim(), artist: artist.trim(), name })
      const fd = new FormData()
      fd.set('slug', slug)
      fd.set('title', title.trim())
      fd.set('artist', artist.trim())
      fd.set('guest_name', name)
      const res = await orOffline(addSong(fd))
      if (!res.ok) setError(res.error)
      else {
        setTitle('')
        setArtist('')
        onDone()
      }
    })
  }

  // The row (and its focused button) goes once the page revalidates: focus moves
  // to the nearest remaining remove button, else the title field.
  const remove = (songId: string, origin: HTMLElement) => {
    if (pending) return
    setError(null)
    setTitleError(false)
    keeper.keep(origin, nearestIn(origin.closest('li'), '.songs__remove'), () => titleRef.current)
    start(async () => {
      const fd = new FormData()
      fd.set('slug', slug)
      fd.set('song_id', songId)
      const res = await orOffline(deleteSong(fd))
      if (!res.ok) {
        keeper.cancel()
        setError(res.error)
      }
    })
  }

  return (
    <div>
      <form className="song-add" onSubmit={add}>
        <input
          ref={titleRef}
          className="input song-add__title"
          placeholder="Song title"
          aria-label="Song title"
          value={title}
          maxLength={200}
          enterKeyHint="send"
          {...fieldErrorProps(titleError, errorId)}
          onChange={(e) => {
            setTitle(e.target.value)
            if (titleError) {
              setTitleError(false)
              setError(null)
            }
          }}
        />
        <input
          className="input"
          placeholder="Artist (optional)"
          aria-label="Artist (optional)"
          value={artist}
          maxLength={200}
          enterKeyHint="send"
          onChange={(e) => setArtist(e.target.value)}
        />
        {/* Not disabled for an empty title: Add then says what's missing. Only a
            missing name disables it, and the hint below says why. While a save
            is in flight it is aria-disabled (it keeps focus; add() checks). */}
        <button
          type="submit"
          className="btn btn-primary"
          disabled={!hasName}
          aria-disabled={pending || undefined}
          aria-describedby={describedBy(!hasName && nameHintId)}
        >
          Add
        </button>
      </form>
      {/* Right under the form, not after the songs: on a long playlist the
          message would otherwise be screens away from the field it's about. */}
      <LiveError error={error} id={errorId} announceKey={attempt} />
      {!hasName && (
        <p className="hint" id={nameHintId}>
          Add your name first to suggest a song.
        </p>
      )}
      {songs.length === 0 ? (
        <div className="songs--empty">
          {hasName ? 'No songs yet — yours goes first.' : 'No songs yet. Add the first one once you\u2019ve put your name in.'}
        </div>
      ) : (
        <ul className="songs">
          {songs.map((s) => (
            <li key={s.id} className="songs__row">
              <span className="song-tile" aria-hidden>
                ♪
              </span>
              <span className="songs__title">
                <strong>{s.title}</strong>
                {s.artist && <span className="muted"> · {s.artist}</span>}
              </span>
              <span className="songs__meta">
                {s.added_by_name}
                {s.mine && s.id !== 'optimistic' && (
                  <button
                    type="button"
                    className="link-btn songs__remove"
                    onClick={(e) => remove(s.id, e.currentTarget)}
                    aria-disabled={pending || undefined}
                    aria-label={`Remove ${s.title}`}
                  >
                    remove
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
