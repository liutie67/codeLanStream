import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRenderer, nextTick, ref, type SetupContext } from 'vue'
import type { MediaItem } from '../api/types'
import type { SwipeDirection } from '../composables/useSwipe'
import { readRoamingHistory, recordRoamingItem } from '../utils/roamingHistory'

const api = vi.hoisted(() => ({ feed: vi.fn(), random: vi.fn(), recheck: vi.fn(), favorite: vi.fn(), delete: vi.fn(), damage: vi.fn() }))
const swipe = vi.hoisted(() => vi.fn<(direction: SwipeDirection) => Promise<void>>())
vi.mock('../api/client', () => ({
  fetchRandom: api.random, fetchFeed: api.feed, recheckMedia: api.recheck,
  toggleFavorite: api.favorite, toggleDelete: api.delete, toggleDamaged: api.damage,
  getStreamUrl: (id: string) => `/stream/${id}`,
  getThumbnailUrl: (id: string) => `/thumbnail/${id}`,
  getPreviewUrl: (id: string) => `/preview/${id}`,
}))
const thumbMode = ref<'first-frame' | 'grid'>('first-frame')
vi.mock('../composables/useThumbnailMode', () => ({ useThumbnailMode: () => ({ thumbMode }) }))
vi.mock('../composables/useTheme', () => ({
  useTheme: () => ({ isDark: ref(true) }),
  useViewerTheme: () => ({ isDark: ref(true) }),
}))
vi.mock('../composables/useSwipe', () => ({
  useSwipe: (_target: unknown, { onSwipe }: { onSwipe: typeof swipe }) => {
    swipe.mockImplementation(onSwipe)
    return { attach: vi.fn(), detach: vi.fn() }
  },
}))
vi.mock('./VideoProgress.vue', () => ({
  default: { setup: (_props: unknown, { slots }: SetupContext) => () => slots.actions?.() },
}))
vi.mock('../utils/mediaResource', () => ({
  createPreloadImage: vi.fn(), createDetachedVideoPreloader: vi.fn(),
  releaseImageElement: vi.fn(), releaseMediaElement: vi.fn(), updateDetachedVideoPreload: vi.fn(),
}))
import RoamingView from './RoamingView.vue'

// Render the actual component and dispatch its events without a browser or
// extra DOM dependency. Host nodes retain props, keys and parent relationships.
class HostNode {
  children: HostNode[] = []
  parent: HostNode | null = null
  props: Record<string, any> = {}
  style: Record<string, string> = {}
  type: string
  text: string
  constructor(type: string, text = '') { this.type = type; this.text = text }
  getAttribute(name: string) { return this.props[name] ?? null }
}
class HostVideo extends HostNode {
  volume = 1
  muted = false
  paused = true
  playbackRate = 1
  play = vi.fn(async () => {
    this.paused = false
    this.props.onPlay()
  })
  pause() {
    this.paused = true
    this.props.onPause()
  }
}
function insert(node: HostNode, parent: HostNode, anchor: HostNode | null = null) {
  remove(node)
  const index = anchor ? parent.children.indexOf(anchor) : -1
  parent.children.splice(index < 0 ? parent.children.length : index, 0, node)
  node.parent = parent
}
function remove(node: HostNode) {
  if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
  node.parent = null
}
const renderer = createRenderer<HostNode, HostNode>({
  insert, remove, createElement: tag => tag === 'video' ? new HostVideo(tag) : new HostNode(tag),
  createText: text => new HostNode('text', text), createComment: text => new HostNode('comment', text),
  setText: (node, text) => { node.text = text },
  setElementText: (node, text) => { node.text = text; node.children = [] },
  patchProp: (node, key, _old, value) => {
    node.props[key] = value
    if (node instanceof HostVideo && key === 'src') node.paused = true
  },
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] || null,
  insertStaticContent: (content, parent, anchor) => {
    const node = new HostNode('static', content)
    insert(node, parent, anchor)
    return [node, node]
  },
})
function all(node: HostNode): HostNode[] { return [node, ...node.children.flatMap(all)] }
function photo(id: string): MediaItem {
  return { id, file_path: `/photos/${id}.jpg`, media_type: 'image', folder: '/photos',
    root_dir: '/photos', size_bytes: 5, duration: null, width: 100, height: 100,
    thumbnail_path: null, preview_path: null, is_favorited: false, is_deleted: false,
    is_damaged: false, availability: 'available', availability_checked_at: null,
    created_at: '' }
}
function clip(id: string): MediaItem {
  return { ...photo(id), file_path: `/photos/${id}.mp4`, media_type: 'video', duration: 3 }
}
let root: HostNode
let app: ReturnType<typeof renderer.createApp>
let listeners: Map<string, (event: any) => void>
let storage: Map<string, string>
async function flush() { for (let i = 0; i < 5; i++) await nextTick() }
function image(id: string) { return all(root).find(node => node.type === 'img' && node.props.src === `/stream/${id}`)! }
function retry() { return all(root).find(node => node.type === 'button' && node.text === '重试')! }
function player() { return all(root).find(node => node instanceof HostVideo) as HostVideo }
function control(label: string) { return all(root).find(node => node.type === 'button' && node.props['aria-label'] === label) }
async function key(code: string, eventType = 'keydown') {
  listeners.get(eventType)!({ code, key: code, preventDefault: vi.fn(), target: {}, repeat: false })
  await flush()
  await vi.advanceTimersByTimeAsync(210)
  await flush()
}
async function mountMedia(rows: MediaItem[], folder?: string) {
  api.random.mockReset().mockResolvedValue({ items: rows, total: rows.length })
  root = new HostNode('root')
  app = renderer.createApp(RoamingView, { folder })
  app.mount(root)
  await flush()
}
beforeEach(() => {
  vi.useFakeTimers()
  thumbMode.value = 'first-frame'
  api.recheck.mockReset().mockImplementation(async ([id]: string[]) => [photo(id)])
  api.favorite.mockReset().mockImplementation(async (id: string) => ({ ...photo(id), is_favorited: true }))
  api.delete.mockReset().mockImplementation(async (id: string) => ({ ...photo(id), is_deleted: true }))
  api.damage.mockReset().mockImplementation(async (id: string) => ({ ...photo(id), is_damaged: true }))
  storage = new Map()
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: storage.set.bind(storage) })
  listeners = new Map()
  vi.stubGlobal('window', { innerHeight: 800, innerWidth: 1200, setTimeout: vi.fn(),
    addEventListener: (type: string, listener: (event: any) => void) => listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type) })
  vi.stubGlobal('HTMLElement', HostNode)
  vi.stubGlobal('HTMLImageElement', HostNode)
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => callback())
})
afterEach(() => { app.unmount(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('roaming history', () => {
  it('records only the displayed item and moves revisited media to the front', async () => {
    await mountMedia([photo('a'), clip('b'), photo('c')])
    expect(readRoamingHistory()).toEqual(['a'])
    await key('KeyS')
    expect(readRoamingHistory()).toEqual(['b', 'a'])
    await key('KeyW')
    expect(readRoamingHistory()).toEqual(['a', 'b'])
  })

  it('keeps the newest 100 unique IDs across sessions', async () => {
    for (let i = 0; i < 100; i++) recordRoamingItem(String(i))
    await mountMedia([photo('new')])
    expect(readRoamingHistory()).toEqual(['new', ...Array.from({ length: 99 }, (_, i) => String(99 - i))])
  })
})

describe('folder roaming', () => {
  it('wraps before the starting folder and revisits skipped files until marked', async () => {
    api.feed.mockReset()
      .mockResolvedValueOnce({ items: [photo('b'), { ...photo('c'), folder: '/videos' }], has_next: false })
      .mockResolvedValueOnce({ items: [{ ...photo('a'), folder: '/archive' }], has_next: false })
    await mountMedia([], '/photos')
    const filename = () => all(root).find(node => node.type === 'p')?.text
    expect(filename()).toBe('b.jpg')
    await key('KeyS')
    expect(filename()).toBe('c.jpg')
    await swipe('right')
    expect(filename()).toBe('a.jpg')
    await swipe('left')
    expect(filename()).toBe('b.jpg')
    api.favorite.mockRejectedValueOnce(new Error('offline'))
    await swipe('right')
    expect(filename()).toBe('b.jpg')
    await swipe('right')
    await flush()
    expect(all(root).some(node => node.text === '已无待标记媒体')).toBe(true)
    expect(api.feed.mock.calls[0]?.[0]).toMatchObject({
      folder_from: '/photos', is_damaged: false, is_favorited: false, is_deleted: false,
    })
    expect(api.feed.mock.calls[1]?.[0]).toMatchObject({ folder_before: '/photos' })
    expect(api.feed).toHaveBeenCalledTimes(2)
  })
})

describe('roaming image failures', () => {
  beforeEach(() => mountMedia([photo('a'), photo('b'), photo('c')]))

  it('retries only the current image and retains the previous and next items', async () => {
    await key('KeyS')
    const failed = image('b')
    await failed.props.onError({ target: failed })
    await flush()
    expect(failed.style.visibility).toBeUndefined()
    expect(all(root).some(node => node.type === 'img' && node.props.src === '/stream/b')).toBe(false)
    retry().props.onClick()
    await flush()
    expect(api.random).toHaveBeenCalledTimes(1)
    expect(image('a')).toBeDefined()
    expect(image('c')).toBeDefined()
    const refreshed = all(root).find(node => node.props.src === '/stream/b?retry=1')!
    expect(refreshed).toBeDefined()
    expect(refreshed).not.toBe(failed)
    await key('KeyW')
    expect(image('a')).toBeDefined()
    expect(all(root).find(node => node.type === 'p' && node.text === 'a.jpg')).toBeDefined()
  })
  it('retains undo history when retrying after a classification action', async () => {
    await key('KeyF')
    await key('KeyF', 'keyup')
    const failed = image('b')
    await failed.props.onError({ target: failed })
    await flush()
    retry().props.onClick()
    await flush()
    await key('KeyW')
    expect(api.favorite.mock.calls.map(call => call[0])).toEqual(['a', 'a'])
    expect(api.random).toHaveBeenCalledTimes(1)
  })
  it('waits for fresh file metadata before mounting the retried image', async () => {
    const failed = image('a')
    await failed.props.onError({ target: failed })
    await flush()
    let finish!: (items: MediaItem[]) => void
    api.recheck.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const retrying = retry().props.onClick()
    await flush()
    expect(all(root).some(node => node.type === 'img' && String(node.props.src).includes('/stream/a'))).toBe(false)
    expect(all(root).find(node => node.text === '正在重试…')).toBeDefined()
    finish([photo('a')])
    await retrying
    await flush()
    expect(all(root).find(node => node.props.src === '/stream/a?retry=1')).toBeDefined()
    expect(api.random).toHaveBeenCalledTimes(1)
  })
  it('ignores an old failed recheck after the user has retried the image', async () => {
    let finish!: (items: MediaItem[]) => void
    api.recheck.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const failed = image('a')
    const checking = failed.props.onError({ target: failed })
    await flush()
    retry().props.onClick()
    await flush()
    finish([{ ...photo('a'), availability: 'missing' }])
    await checking
    await flush()
    expect(all(root).find(node => node.props.src === '/stream/a?retry=1')).toBeDefined()
    expect(image('b')).toBeDefined()
    expect(api.random).toHaveBeenCalledTimes(1)
  })
})

describe('roaming video audio', () => {
  it('keeps the same audio across swipes, images, favorites, and deletion marks', async () => {
    await mountMedia([clip('a'), clip('b'), photo('c'), clip('d'), clip('e')])
    const video = player()
    expect(video).toMatchObject({ muted: true, volume: 1 })
    expect(video.play).toHaveBeenCalledTimes(1)
    video.muted = false
    video.volume = 0.35
    video.props.onVolumechange()

    const next = swipe('up')
    await vi.advanceTimersByTimeAsync(210)
    await next
    expect(video.props.src).toBe('/stream/b')
    await swipe('right')
    await flush()
    expect(video.props.src).toBeUndefined()
    expect(api.favorite).toHaveBeenCalledWith('b')
    await key('KeyS')
    expect(video.props.src).toBe('/stream/d')
    await key('KeyD')
    await key('KeyD', 'keyup')

    expect(api.delete).toHaveBeenCalledWith('d')
    expect(player()).toBe(video)
    expect(video.props.src).toBe('/stream/e')
    expect(video).toMatchObject({ muted: false, volume: 0.35 })
    expect(video.play).toHaveBeenCalledTimes(4)
  })

  it('restores zero volume on re-entry and keeps preview videos paused until clicked', async () => {
    await mountMedia([clip('a')])
    const first = player()
    first.volume = 0
    app.unmount()

    thumbMode.value = 'grid'
    await mountMedia([clip('a'), clip('b')])
    const video = player()
    expect(video).toMatchObject({ muted: true, volume: 0, paused: true })
    expect(video.play).not.toHaveBeenCalled()
    video.props.onClick({ stopPropagation: vi.fn() })
    expect(video.play).toHaveBeenCalledTimes(1)

    await key('KeyS')
    expect(video.props.src).toBe('/stream/b')
    expect(video).toMatchObject({ muted: true, volume: 0, paused: true })
    expect(video.play).toHaveBeenCalledTimes(1)
  })

  it('keeps the requested sound when the browser blocks autoplay', async () => {
    await mountMedia([clip('a'), clip('b')])
    const video = player()
    video.muted = false
    video.volume = 0.6
    video.props.onVolumechange()
    video.play.mockRejectedValueOnce(new DOMException('Autoplay blocked', 'NotAllowedError'))

    await key('KeyS')
    expect(video.props.src).toBe('/stream/b')
    expect(video).toMatchObject({ muted: false, volume: 0.6, paused: true })
    video.props.onClick({ stopPropagation: vi.fn() })
    expect(video).toMatchObject({ muted: false, volume: 0.6, paused: false })
  })
})

describe('roaming touch controls', () => {
  beforeEach(() => { Object.assign(window, { ontouchstart: null }) })

  it('enlarges, rotates, and marks images from the touch toolbar', async () => {
    await mountMedia([photo('a'), photo('b')])
    expect(control('切换倍速，当前 1 倍')).toBeUndefined()
    expect(control('播放')).toBeUndefined()

    control('放大画面')!.props.onClick()
    await flush()
    expect(image('a').props.class).toContain('w-full h-full')
    control('还原画面')!.props.onClick()
    control('顺时针旋转 90°')!.props.onClick()
    await flush()
    expect(image('a').props.class).toContain('max-w-full max-h-full')
    expect(image('a').props.style.transform).toBe('rotate(90deg)')

    control('标记损坏')!.props.onClick()
    await flush()
    expect(api.damage).toHaveBeenCalledWith('a')
    expect(all(root).some(node => node.type === 'p' && node.text === 'b.jpg')).toBe(true)
    expect(image('b').props.style.transform).toBeUndefined()
  })

  it('cycles video speed from the touch toolbar and toggles playback from the video', async () => {
    await mountMedia([clip('a')])
    const video = player()
    expect(control('标记损坏')).toBeDefined()
    expect(control('放大画面')).toBeDefined()
    expect(control('顺时针旋转 90°')).toBeDefined()
    for (const [from, to] of [[1, 2], [2, 3], [3, 1]]) {
      control(`切换倍速，当前 ${from} 倍`)!.props.onClick()
      await flush()
      expect(video.playbackRate).toBe(to)
    }

    expect(control('暂停')).toBeUndefined()
    video.props.onClick({ stopPropagation: vi.fn() })
    await flush()
    expect(video.paused).toBe(true)
    expect(control('播放')).toBeUndefined()
    video.props.onClick({ stopPropagation: vi.fn() })
    await flush()
    expect(video.paused).toBe(false)
  })
})
