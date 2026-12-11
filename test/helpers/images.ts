import sharp from 'sharp'

/** A tiny valid PNG upload, as a File the actions and ops accept. */
export async function png(name = 'cover.png'): Promise<File> {
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#c0ffee' } }).png().toBuffer()
  return new File([new Uint8Array(bytes)], name, { type: 'image/png' })
}
