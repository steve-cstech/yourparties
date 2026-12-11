import { File } from 'expo-file-system'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import { IMAGE_MAX_EDGE, UPLOAD_MAX_BYTES } from '../../src/lib/limits'
import type { CoverFile } from './api'

// Pick a photo and shrink it under the server's 4 MB cap before upload (Vercel
// refuses bigger bodies with a raw 413). The server still re-encodes it; this step
// is only about size. Steps mirror the web's shrinkForUpload.
const QUALITY_STEPS = [0.9, 0.8, 0.7, 0.6, 0.5]

export interface CoverDeps {
  pick: typeof ImagePicker.launchImageLibraryAsync
  manipulate: typeof ImageManipulator.manipulate
  sizeOf: (uri: string) => number
  readBytes: (uri: string) => Promise<Uint8Array>
}

const defaults: CoverDeps = {
  pick: ImagePicker.launchImageLibraryAsync,
  manipulate: ImageManipulator.manipulate,
  sizeOf: (uri) => new File(uri).size,
  readBytes: (uri) => new File(uri).bytes(),
}

export async function pickAndShrinkCover(
  deps: CoverDeps = defaults,
): Promise<CoverFile | null> {
  const picked = await deps.pick({ mediaTypes: ['images'], allowsEditing: false, quality: 1 })
  if (picked.canceled || !picked.assets?.[0]) return null
  const asset = picked.assets[0]

  let { width, height } = asset
  let ref: Awaited<ReturnType<ReturnType<typeof deps.manipulate>['renderAsync']>> | null = null
  // The picker can report 0 x 0; then render once unresized to learn the real size.
  if (!width || !height) {
    ref = await deps.manipulate(asset.uri).renderAsync()
    width = ref.width
    height = ref.height
  }
  if (Math.max(width, height) > IMAGE_MAX_EDGE) {
    const resize = width >= height ? { width: IMAGE_MAX_EDGE } : { height: IMAGE_MAX_EDGE }
    ref = await deps.manipulate(asset.uri).resize(resize).renderAsync()
  } else if (!ref) {
    ref = await deps.manipulate(asset.uri).renderAsync()
  }

  for (const compress of QUALITY_STEPS) {
    const result = await ref.saveAsync({ format: SaveFormat.JPEG, compress })
    if (deps.sizeOf(result.uri) < UPLOAD_MAX_BYTES) {
      const uri = result.uri
      return { uri, name: 'cover.jpg', type: 'image/jpeg', bytes: () => deps.readBytes(uri) }
    }
  }
  throw new Error('That photo is too large even after shrinking.')
}
