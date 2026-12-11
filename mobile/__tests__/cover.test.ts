jest.mock('expo-file-system', () => ({ File: class {} }))
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }))
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: { manipulate: jest.fn() }, SaveFormat: { JPEG: 'jpeg' } }))

import { pickAndShrinkCover, type CoverDeps } from '../src/cover'

function setup(opts: { w?: number; h?: number; sizes?: number[]; cancel?: boolean; refSize?: [number, number] } = {}) {
  const { w = 1000, h = 800, sizes = [1], cancel = false, refSize = [w, h] } = opts
  const saves: number[] = []
  const resizes: unknown[] = []
  let n = 0
  const renders = { count: 0 }
  const ref = {
    width: refSize[0],
    height: refSize[1],
    saveAsync: async (o: { compress: number }) => {
      saves.push(o.compress)
      return { uri: `file:///out-${saves.length}.jpg` }
    },
  }
  const ctx = {
    resize(r: unknown) {
      resizes.push(r)
      return ctx
    },
    renderAsync: async () => {
      renders.count++
      return ref
    },
  }
  const deps = {
    pick: async () => (cancel ? { canceled: true, assets: null } : { canceled: false, assets: [{ uri: 'file:///in.jpg', width: w, height: h }] }),
    manipulate: () => ctx,
    sizeOf: () => sizes[Math.min(n++, sizes.length - 1)],
    readBytes: async (uri: string) => new TextEncoder().encode(`bytes of ${uri}`),
  } as unknown as CoverDeps
  return { deps, saves, resizes, renders }
}
const MB = 1024 * 1024

test('returns null when the picker is cancelled', async () => {
  expect(await pickAndShrinkCover(setup({ cancel: true }).deps)).toBeNull()
})

test('resizes only past 2400px, by the longer edge', async () => {
  const small = setup({ w: 2400, h: 1800 })
  await pickAndShrinkCover(small.deps)
  expect(small.resizes).toEqual([])
  const wide = setup({ w: 4000, h: 3000 })
  await pickAndShrinkCover(wide.deps)
  expect(wide.resizes).toEqual([{ width: 2400 }])
  const tall = setup({ w: 3000, h: 4000 })
  await pickAndShrinkCover(tall.deps)
  expect(tall.resizes).toEqual([{ height: 2400 }])
  const unknown = setup({ w: 0, h: 0, refSize: [3000, 4000] })
  await pickAndShrinkCover(unknown.deps)
  expect(unknown.resizes).toEqual([{ height: 2400 }])
})

test('steps compression down until the file is under 4 MB', async () => {
  const t = setup({ sizes: [5 * MB, 4.5 * MB, 3 * MB] })
  const out = await pickAndShrinkCover(t.deps)
  expect(t.saves).toEqual([0.9, 0.8, 0.7])
  expect(out).toMatchObject({ uri: 'file:///out-3.jpg', name: 'cover.jpg', type: 'image/jpeg' })
})

test('gives up with a readable error after the last step', async () => {
  const t = setup({ sizes: [9 * MB] })
  await expect(pickAndShrinkCover(t.deps)).rejects.toThrow('That photo is too large even after shrinking.')
  expect(t.saves).toEqual([0.9, 0.8, 0.7, 0.6, 0.5])
})

test('known dimensions render once; a 0x0 report renders twice when it must resize', async () => {
  const known = setup({ w: 4000, h: 3000 })
  await pickAndShrinkCover(known.deps)
  expect(known.renders.count).toBe(1)
  const small = setup({ w: 1000, h: 800 })
  await pickAndShrinkCover(small.deps)
  expect(small.renders.count).toBe(1)
  const unknown = setup({ w: 0, h: 0, refSize: [3000, 4000] })
  await pickAndShrinkCover(unknown.deps)
  expect(unknown.renders.count).toBe(2)
})

// expo/fetch (the app's fetch) can only send a file part that has bytes(); the
// uri stays for React Native's own fetch. The bytes are the shrunk file's.
test('the result carries the shrunk file as bytes, with its uri, name and type', async () => {
  const t = setup({ sizes: [5 * MB, 3 * MB] })
  const file = await pickAndShrinkCover(t.deps)
  expect(file).toMatchObject({ uri: 'file:///out-2.jpg', name: 'cover.jpg', type: 'image/jpeg' })
  expect(new TextDecoder().decode(await file!.bytes())).toBe('bytes of file:///out-2.jpg')
})
