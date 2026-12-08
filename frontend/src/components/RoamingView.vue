<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import type { MediaItem, MediaType } from '../api/types'
import { fetchFeed, fetchRandom, getStreamUrl, getPreviewUrl, getThumbnailUrl, toggleFavorite, toggleDelete, toggleDamaged, recheckMedia } from '../api/client'
import { useSwipe, type SwipeDirection } from '../composables/useSwipe'
import { useThumbnailMode } from '../composables/useThumbnailMode'
import TypeFilter from './TypeFilter.vue'
import VideoProgress from './VideoProgress.vue'
import RoamingControls from './RoamingControls.vue'
import {
  createDetachedVideoPreloader,
  createPreloadImage,
  releaseImageElement,
  releaseMediaElement,
  updateDetachedVideoPreload,
} from '../utils/mediaResource'

const emit = defineEmits<{ close: [] }>()
const props = defineProps<{ folder?: string }>()

const { thumbMode } = useThumbnailMode()
type MarkAction = 'favorite' | 'delete' | 'damage'
type BrowseMode = 'random' | 'folder' | 'size'

const items = ref<MediaItem[]>([])
const currentIndex = ref(0)
const loadedIds = ref<Set<string>>(new Set())
const mediaType = ref<MediaType | null>(null)
const hideMarked = ref(false)
const loading = ref(false)
const failure = ref('')
const failedImages = ref(new Set<string>())
const mediaAttempts = ref<Record<string, number>>({})
const checkingMedia = new Set<string>()
const retryingMedia = ref(new Set<string>())
const batchFailure = ref(false)
const hasMore = ref(true)
const isLocked = ref(false)
const browseMode = ref<BrowseMode>('random')
const orderedPage = ref(1)
const folderAnchor = ref<string | null>(null)
const folderAfter = ref<string | null>(null)
const folderStart = ref<string | null>(null)
const folderWrapped = ref(false)
const PRELOAD_COUNT = 4
const VIDEO_AUTO_PRELOAD_DISTANCE = 1
const LOAD_BATCH_SIZE = 20
const AUDIO_STORAGE_KEY = 'lanstream-roaming-audio'

// Phase: 'idle' = CSS transitions on, 'dragging' = no transitions, 'animating' = transitions on
const phase = ref<'idle' | 'dragging' | 'animating'>('idle')
const offsetY = ref(0)
const offsetX = ref(0)
const videoEl = ref<HTMLVideoElement | null>(null)
const videoPaused = ref(true)
let lastSavedAudio: { muted: boolean; volume: number } | undefined
const lastAction = ref<{ itemId: string; action: MarkAction } | null>(null)
const pendingKeyAction = ref<MarkAction | null>(null)
const pendingKeyCode = ref<string | null>(null)
const playbackRate = ref(1)
const fillViewport = ref(false)
const rotation = ref(0)
const showHelp = ref(false)
const isDesktop = !('ontouchstart' in window)

const current = computed(() => items.value[currentIndex.value])
watch(() => current.value?.id, () => { rotation.value = 0 }, { flush: 'sync' })
const prevItem = computed(() => currentIndex.value > 0 ? items.value[currentIndex.value - 1] : null)
const nextItem = computed(() => currentIndex.value < items.value.length - 1 ? items.value[currentIndex.value + 1] : null)
const preloadWindowItems = computed(() => {
  const start = currentIndex.value + 1
  return items.value.slice(start, start + PRELOAD_COUNT)
})
const containerRef = ref<HTMLElement>()
const browseModes: Array<{ mode: BrowseMode; label: string; title: string }> = [
  { mode: 'random', label: '随机', title: '当前: 随机刷取，点击切换到同文件夹连续' },
  { mode: 'folder', label: '文件夹', title: '当前: 同文件夹连续，点击切换到按大小倒序' },
  { mode: 'size', label: '大小', title: '当前: 按大小从大到小，点击切换到随机' },
]

const hasTransition = computed(() => phase.value !== 'dragging')
const rotatedMediaStyle = computed(() => {
  if (!rotation.value) return {}
  if (rotation.value === 180) return { transform: 'rotate(180deg)' }
  // The unrotated box uses the stage's height as its maximum width (and vice versa).
  // After a quarter turn its visible bounds therefore stay inside the stage.
  return {
    width: fillViewport.value ? '100cqh' : 'auto',
    height: fillViewport.value ? '100cqw' : 'auto',
    maxWidth: '100cqh',
    maxHeight: '100cqw',
    flexShrink: '0',
    transform: `rotate(${rotation.value}deg)`,
  }
})
const currentBrowseMode = computed(() => (
  browseModes.find(item => item.mode === browseMode.value) || browseModes[0]
))
const browseModeTitle = computed(() => props.folder && browseMode.value === 'folder'
  ? '当前: 当前文件夹按文件名连续浏览，点击切换到按大小倒序'
  : currentBrowseMode.value.title)
const currentBackground = computed(() => {
  if (!current.value) return 'black'
  if (current.value.is_damaged) return 'rgba(168,85,247,1)'
  if (current.value.is_deleted && current.value.is_favorited) {
    return 'linear-gradient(to right, rgba(239,68,68,1) 50%, rgba(234,179,8,1) 50%)'
  }
  if (current.value.is_deleted) return 'rgba(239,68,68,1)'
  if (current.value.is_favorited) return 'rgba(234,179,8,1)'
  return 'black'
})
const keyActionColor = computed(() => {
  if (pendingKeyAction.value === 'favorite') return 'rgb(234,179,8)'
  if (pendingKeyAction.value === 'delete') return 'rgb(239,68,68)'
  if (pendingKeyAction.value === 'damage') return 'rgb(168,85,247)'
  return 'transparent'
})
const keyBorderStyle = computed(() => {
  if (pendingKeyAction.value === 'favorite') {
    return {
      borderColor: keyActionColor.value,
      boxShadow: `inset 0 0 0 3px ${keyActionColor.value}`,
    }
  }
  if (pendingKeyAction.value === 'delete') {
    return {
      borderColor: keyActionColor.value,
      boxShadow: `inset 0 0 0 3px ${keyActionColor.value}`,
    }
  }
  if (pendingKeyAction.value === 'damage') {
    return {
      borderColor: keyActionColor.value,
      boxShadow: `inset 0 0 0 3px ${keyActionColor.value}`,
    }
  }
  return {}
})
const keyIconStyle = computed(() => ({
  color: keyActionColor.value,
  width: 'min(calc(100vw - 2rem), calc(100vh - 7rem))',
  height: 'min(calc(100vw - 2rem), calc(100vh - 7rem))',
  filter: `drop-shadow(0 0 18px ${keyActionColor.value})`,
}))

function getVideoPosterUrl(item: MediaItem): string | null {
  if (item.media_type !== 'video') return null
  const sources = thumbMode.value === 'grid'
    ? [item.preview_path && getPreviewUrl(item.id), item.thumbnail_path && getThumbnailUrl(item.id)]
    : [item.thumbnail_path && getThumbnailUrl(item.id), item.preview_path && getPreviewUrl(item.id)]
  return sources.filter(Boolean).map(url => attemptUrl(item, url as string)).find(url => !failedImages.value.has(url)) || null
}

function attemptUrl(item: MediaItem, url: string): string {
  const attempt = mediaAttempts.value[item.id] || 0
  return attempt ? `${url}?retry=${attempt}` : url
}

function getPassiveMediaUrl(item: MediaItem | null): string | null {
  if (!item) return null
  if (retryingMedia.value.has(item.id)) return null
  if (item.media_type === 'image') {
    const url = attemptUrl(item, getStreamUrl(item.id))
    return failedImages.value.has(url) ? null : url
  }
  return getVideoPosterUrl(item)
}

const prevDisplayUrl = computed(() => getPassiveMediaUrl(prevItem.value))
const nextDisplayUrl = computed(() => getPassiveMediaUrl(nextItem.value))
const currentVideoPosterUrl = computed(() => current.value ? getVideoPosterUrl(current.value) : null)
const currentStreamUrl = computed(() => current.value ? attemptUrl(current.value, getStreamUrl(current.value.id)) : '')
const currentVideo = computed(() => {
  const item = current.value
  if (item?.media_type === 'video' && !retryingMedia.value.has(item.id)) return item
})
const currentVideoUrl = computed(() => currentVideo.value ? currentStreamUrl.value : undefined)
const shortcutGroups = [
  {
    title: '浏览',
    items: [
      { keys: 'S / ↓', label: '下一个媒体' },
      { keys: 'W / ↑', label: '上一个媒体' },
      { keys: 'A / .', label: '放大 / 还原当前媒体（适应可视区域）' },
      { keys: 'Z', label: '当前媒体顺时针旋转 90°' },
      { keys: 'Esc', label: '退出漫游' },
    ],
  },
  {
    title: '标记',
    items: [
      { keys: 'F / Enter', label: '收藏，松开后跳到下一个' },
      { keys: 'D / Backspace', label: '删除，松开后跳到下一个' },
      { keys: 'G', label: '损坏，松开后跳到下一个' },
    ],
  },
  {
    title: '视频',
    items: [
      { keys: 'Space', label: '播放 / 暂停' },
      { keys: 'Q / ←', label: '快退 30 秒' },
      { keys: 'E / →', label: '快进 30 秒' },
      { keys: '1 / 2 / 3', label: '1 倍 / 2 倍 / 3 倍速' },
      { keys: 'C / M / 0', label: '静音开关' },
    ],
  },
]

interface PreloadEntry {
  image?: HTMLImageElement
  video?: HTMLVideoElement
  videoPreload?: 'metadata' | 'auto'
}

const preloadedMedia = new Map<string, PreloadEntry>()
let preloadVersion = 0

function ensurePreloadEntry(item: MediaItem): PreloadEntry {
  let entry = preloadedMedia.get(item.id)
  if (!entry) {
    entry = {}
    preloadedMedia.set(item.id, entry)
  }
  return entry
}

function preloadMediaItem(item: MediaItem, distance: number) {
  const entry = ensurePreloadEntry(item)
  const imageUrl = getPassiveMediaUrl(item)

  if (imageUrl && !entry.image) {
    entry.image = createPreloadImage(imageUrl)
  }

  if (item.media_type !== 'video') return

  const preload = distance <= VIDEO_AUTO_PRELOAD_DISTANCE ? 'auto' : 'metadata'
  if (entry.video) {
    updateDetachedVideoPreload(entry.video, preload)
    entry.videoPreload = preload
    return
  }

  entry.video = createDetachedVideoPreloader(getStreamUrl(item.id), preload)
  entry.videoPreload = preload
}

function releasePreloadEntry(entry: PreloadEntry) {
  releaseMediaElement(entry.video)
  releaseImageElement(entry.image)
}

function releasePreloadForId(id: string | null | undefined) {
  if (!id) return
  const entry = preloadedMedia.get(id)
  if (!entry) return

  releasePreloadEntry(entry)
  preloadedMedia.delete(id)
}

function clearPreloadCache() {
  preloadVersion++
  for (const entry of preloadedMedia.values()) releasePreloadEntry(entry)
  preloadedMedia.clear()
}

function prunePreloadCache(retainedIds: Set<string>) {
  for (const [id, entry] of preloadedMedia.entries()) {
    if (!retainedIds.has(id)) {
      releasePreloadEntry(entry)
      preloadedMedia.delete(id)
    }
  }
}

function schedulePreload() {
  const version = ++preloadVersion
  window.setTimeout(() => {
    if (version !== preloadVersion) return

    const retainedIds = new Set<string>()
    preloadWindowItems.value.forEach((item, index) => {
      retainedIds.add(item.id)
      preloadMediaItem(item, index + 1)
    })

    prunePreloadCache(retainedIds)
  }, 0)
}

function toggleByAction(action: MarkAction, itemId: string): Promise<MediaItem> {
  if (action === 'favorite') return toggleFavorite(itemId)
  if (action === 'delete') return toggleDelete(itemId)
  return toggleDamaged(itemId)
}

function shortcutCode(e: KeyboardEvent): string {
  // Physical codes remain stable with Shift and Chinese input methods.
  if (e.code && e.code !== 'Unidentified') return e.code
  const key = e.key.toLowerCase()
  if (/^[a-z]$/.test(key)) return `Key${key.toUpperCase()}`
  if (/^[0-9]$/.test(key)) return `Digit${key}`
  if (key === '.' || key === '。' || key === '．') return 'Period'
  if (key === ' ') return 'Space'
  return e.key
}

function actionFromCode(code: string): MarkAction | null {
  if (code === 'KeyF' || code === 'Enter' || code === 'NumpadEnter') return 'favorite'
  if (code === 'KeyD' || code === 'Backspace') return 'delete'
  if (code === 'KeyG') return 'damage'
  return null
}

function applyAction(action: MarkAction, item: MediaItem) {
  lastAction.value = { itemId: item.id, action }
  toggleByAction(action, item.id).then(updated => {
    const idx = items.value.findIndex(i => i.id === updated.id)
    if (idx !== -1) items.value[idx] = updated
  }).catch(() => {})
}

function seekVideo(deltaSeconds: number) {
  if (!currentVideo.value || !videoEl.value) return
  const duration = Number.isFinite(videoEl.value.duration) ? videoEl.value.duration : Infinity
  const nextTime = Math.max(0, Math.min(duration, videoEl.value.currentTime + deltaSeconds))
  videoEl.value.currentTime = nextTime
}

function setPlaybackRate(rate: number) {
  playbackRate.value = rate
  if (videoEl.value) videoEl.value.playbackRate = rate
}

function cyclePlaybackRate() {
  setPlaybackRate((playbackRate.value % 3) + 1)
}

function toggleFillViewport() {
  fillViewport.value = !fillViewport.value
}

function rotateCurrent() {
  if (current.value) rotation.value = (rotation.value + 90) % 360
}

function toggleMute() {
  if (!currentVideo.value || !videoEl.value) return
  videoEl.value.muted = !videoEl.value.muted
}

function playVideo() {
  if (!currentVideo.value || !videoEl.value) return
  // A blocked autoplay leaves the selected audio settings in place for a tap.
  void videoEl.value.play().catch(() => {})
}

function toggleVideoPlayback() {
  if (!currentVideo.value || !videoEl.value) return
  if (videoEl.value.paused) playVideo()
  else videoEl.value.pause()
}

async function markCurrent(action: MarkAction) {
  if (isLocked.value || !current.value) return
  isLocked.value = true
  applyAction(action, current.value)
  phase.value = 'dragging'
  offsetX.value = 0
  offsetY.value = 0
  currentIndex.value++
  await new Promise(r => requestAnimationFrame(r))
  phase.value = 'idle'
  isLocked.value = false
}

const { attach, detach } = useSwipe(containerRef, {
  onSwipe: handleSwipe,
  onDragUpdate: (offset) => {
    phase.value = 'dragging'
    offsetY.value = offset.y
    offsetX.value = offset.x
  },
  onDragEnd: () => {
    // Snap back with animation
    phase.value = 'animating'
    offsetY.value = 0
    offsetX.value = 0
    setTimeout(() => { phase.value = 'idle' }, 200)
  },
  threshold: 100,
})

async function handleSwipe(direction: SwipeDirection) {
  if (isLocked.value) return
  isLocked.value = true
  phase.value = 'animating'

  const vh = window.innerHeight
  const dur = 200

  if (direction === 'up') {
    // Confirm last action (no longer undoable)
    lastAction.value = null
    if (currentIndex.value >= items.value.length - 1) {
      if (hasMore.value) await loadMore()
      if (currentIndex.value >= items.value.length - 1) {
        offsetY.value = 0
        setTimeout(() => { phase.value = 'idle'; isLocked.value = false }, dur)
        return
      }
    }
    offsetY.value = -vh
  } else if (direction === 'down') {
    if (currentIndex.value <= 0) {
      offsetY.value = 0
      setTimeout(() => { phase.value = 'idle'; isLocked.value = false }, dur)
      return
    }
    // Undo last action when going back
    if (lastAction.value) {
      const { itemId, action } = lastAction.value
      lastAction.value = null
      toggleByAction(action, itemId).then(updated => {
        const idx = items.value.findIndex(i => i.id === updated.id)
        if (idx !== -1) items.value[idx] = updated
      }).catch(() => {})
    }
    offsetY.value = vh
  } else if (direction === 'right' || direction === 'left') {
    // Fire action immediately, don't await
    if (current.value) applyAction(direction === 'right' ? 'favorite' : 'delete', current.value)
    // Skip slide animation — switch instantly
    phase.value = 'dragging'
    offsetX.value = 0
    currentIndex.value++
    await new Promise(r => requestAnimationFrame(r))
    phase.value = 'idle'
    isLocked.value = false
    return
  }

  // Wait for slide animation (up/down only)
  await new Promise(r => setTimeout(r, dur))

  // Advance index (disable transition to avoid re-animation)
  phase.value = 'dragging'
  if (direction === 'down') currentIndex.value--
  else currentIndex.value++

  // Reset offset instantly (no transition)
  offsetY.value = 0
  offsetX.value = 0

  // Re-enable transitions after frame
  await new Promise(r => requestAnimationFrame(r))
  phase.value = 'idle'
  isLocked.value = false
}

async function loadMore() {
  if (loading.value || !hasMore.value) return
  loading.value = true
  failure.value = ''
  batchFailure.value = false
  try {
    let nextItems: MediaItem[] = []
    if (browseMode.value === 'random') {
      const res = await fetchRandom(
        LOAD_BATCH_SIZE, [...loadedIds.value], mediaType.value,
        hideMarked.value ? false : null,
        hideMarked.value ? false : null,
        hideMarked.value ? false : null,
        props.folder,
      )
      nextItems = res.items
      if (res.items.length < LOAD_BATCH_SIZE) hasMore.value = false
    } else if (browseMode.value === 'folder') {
      if (props.folder) {
        const res = await fetchFeed({
          ...feedFilterParams(),
          folder: props.folder,
          folder_exact: true,
          page: orderedPage.value,
          page_size: LOAD_BATCH_SIZE,
          sort: 'file_path_asc',
        })
        nextItems = res.items
        hasMore.value = res.has_next
        orderedPage.value++
      } else {
        nextItems = await loadFolderModeItems()
      }
    } else {
      const params: Parameters<typeof fetchFeed>[0] = {
        page: orderedPage.value,
        page_size: LOAD_BATCH_SIZE,
        ...(mediaType.value && { media_type: mediaType.value }),
        ...(hideMarked.value && { is_favorited: false, is_deleted: false, is_damaged: false }),
        ...(props.folder && { folder: props.folder, folder_exact: true }),
        sort: 'size_desc',
      }
      const res = await fetchFeed(params)
      nextItems = res.items
      hasMore.value = res.has_next
      orderedPage.value++
    }

    for (const item of nextItems) {
      if (loadedIds.value.has(item.id)) continue
      loadedIds.value.add(item.id)
      items.value.push(item)
    }
    schedulePreload()
  } catch (error) {
    failure.value = error instanceof Error ? error.message : '媒体加载失败'
    batchFailure.value = true
  } finally {
    loading.value = false
  }
}

function removeUnavailableItem(id: string) {
  const index = items.value.findIndex(row => row.id === id)
  if (index === -1) return
  items.value.splice(index, 1)
  if (index < currentIndex.value) currentIndex.value--
  currentIndex.value = Math.min(currentIndex.value, Math.max(0, items.value.length - 1))
  releasePreloadForId(id)
  if (!items.value.length && hasMore.value) void loadMore()
}

async function onMediaError(item: MediaItem, event?: Event, imageUrl?: string | null) {
  const target = event?.target
  const cacheOnly = target instanceof HTMLImageElement && item.media_type === 'video'
  if (target instanceof HTMLImageElement && target.getAttribute('src') !== imageUrl) return
  if (target instanceof HTMLImageElement && imageUrl) failedImages.value.add(imageUrl)
  const attempt = mediaAttempts.value[item.id] || 0
  const key = `${item.id}:${attempt}`
  if (checkingMedia.has(key)) return
  checkingMedia.add(key)
  if (!cacheOnly && current.value?.id === item.id) {
    batchFailure.value = false
    failure.value = '媒体加载失败，正在复查…'
  }
  try {
    const [result] = await recheckMedia([item.id])
    if ((mediaAttempts.value[item.id] || 0) !== attempt) return
    if (!result || result.availability !== 'available') {
      removeUnavailableItem(item.id)
    } else if (!cacheOnly && current.value?.id === item.id) failure.value = '媒体加载失败，请重试或检查文件格式'
  } catch {
    if ((mediaAttempts.value[item.id] || 0) === attempt && !cacheOnly && current.value?.id === item.id) failure.value = '无法读取媒体，请检查硬盘或网络后重试'
  } finally { checkingMedia.delete(key) }
}

async function retryMedia() {
  failure.value = ''
  if (batchFailure.value) { await loadMore(); return }
  const item = current.value
  if (!item) { await loadMore(); return }
  if (retryingMedia.value.has(item.id)) return
  releasePreloadForId(item.id)
  mediaAttempts.value[item.id] = (mediaAttempts.value[item.id] || 0) + 1
  // Refresh metadata before the new URL is mounted. A restored/replaced file
  // can have a different size from the short-lived delivery cache.
  retryingMedia.value.add(item.id)
  try {
    const [result] = await recheckMedia([item.id])
    if (!result || result.availability !== 'available') removeUnavailableItem(item.id)
  } catch {
    if (current.value?.id === item.id) failure.value = '无法读取媒体，请检查硬盘或网络后重试'
  } finally { retryingMedia.value.delete(item.id) }
  schedulePreload()
}

function feedFilterParams(): Pick<Parameters<typeof fetchFeed>[0], 'media_type' | 'is_favorited' | 'is_deleted' | 'is_damaged'> {
  return {
    ...(mediaType.value && { media_type: mediaType.value }),
    ...(hideMarked.value && { is_favorited: false, is_deleted: false, is_damaged: false }),
  }
}

async function discoverNextFolder(): Promise<boolean> {
  while (true) {
    const res = await fetchFeed({
      ...feedFilterParams(),
      page: 1,
      page_size: 1,
      sort: 'file_path_asc',
      ...(folderAfter.value && { folder_after: folderAfter.value }),
    })
    const nextFolder = res.items[0]?.folder

    if (!nextFolder) {
      if (!folderWrapped.value && folderStart.value) {
        folderWrapped.value = true
        folderAfter.value = null
        continue
      }
      hasMore.value = false
      return false
    }

    if (folderWrapped.value && folderStart.value && nextFolder >= folderStart.value) {
      hasMore.value = false
      return false
    }

    folderAnchor.value = nextFolder
    orderedPage.value = 1
    return true
  }
}

async function loadFolderModeItems(): Promise<MediaItem[]> {
  while (true) {
    if (!folderAnchor.value) {
      folderAnchor.value = current.value?.folder || items.value[0]?.folder || folderStart.value
      if (folderAnchor.value && !folderStart.value) folderStart.value = folderAnchor.value
    }

    if (!folderAnchor.value && !(await discoverNextFolder())) return []

    const activeFolder = folderAnchor.value
    if (!activeFolder) {
      hasMore.value = false
      return []
    }

    const res = await fetchFeed({
      ...feedFilterParams(),
      page: orderedPage.value,
      page_size: LOAD_BATCH_SIZE,
      folder: activeFolder,
      folder_exact: true,
      sort: 'file_path_asc',
    })
    orderedPage.value++

    if (!res.has_next) {
      folderAfter.value = activeFolder
      folderAnchor.value = null
      orderedPage.value = 1
      hasMore.value = true
    } else {
      hasMore.value = true
    }

    if (res.items.length > 0) return res.items
  }
}

function resetRoamingItems() {
  clearPreloadCache()
  failedImages.value.clear()
  mediaAttempts.value = {}
  retryingMedia.value.clear()
  batchFailure.value = false
  items.value = []
  loadedIds.value = new Set()
  currentIndex.value = 0
  hasMore.value = true
  orderedPage.value = 1
  folderAfter.value = null
  folderWrapped.value = false
  folderStart.value = browseMode.value === 'folder' ? (folderAnchor.value || current.value?.folder || null) : null
  lastAction.value = null
  pendingKeyAction.value = null
  pendingKeyCode.value = null
  videoPaused.value = true
}

function toggleHideMarked() {
  hideMarked.value = !hideMarked.value
  resetRoamingItems()
  loadMore()
}

function setMediaType(type: MediaType | null) {
  mediaType.value = type
  resetRoamingItems()
  loadMore()
}

function cycleBrowseMode() {
  const currentModeIndex = browseModes.findIndex(item => item.mode === browseMode.value)
  const nextMode = browseModes[(currentModeIndex + 1) % browseModes.length].mode
  const anchor = current.value?.folder || folderAnchor.value
  browseMode.value = nextMode
  folderAnchor.value = nextMode === 'folder' ? anchor : null
  resetRoamingItems()
  loadMore()
}

// Horizontal swipe feedback
const feedbackColor = computed(() => {
  if (offsetX.value > 30) return 'yellow'
  if (offsetX.value < -30) return 'red'
  return null
})

const feedbackOpacity = computed(() => Math.min(0.5, Math.abs(offsetX.value) / 200))

watch(current, item => {
  failure.value = item?.media_type === 'image' && !getPassiveMediaUrl(item) ? '媒体加载失败，请重试' : ''
  if (item && currentIndex.value >= items.value.length - 8) void loadMore()
  schedulePreload()
})

// Keep the player across item changes so audio settings and playback permission
// follow the video element when its source changes.
watch(currentVideoUrl, source => {
  const video = videoEl.value
  if (!video) return
  videoPaused.value = true
  if (!source) {
    releaseMediaElement(video)
    return
  }
  releasePreloadForId(currentVideo.value?.id)
  video.playbackRate = playbackRate.value
  if (thumbMode.value === 'first-frame') playVideo()
}, { flush: 'post' })

function restoreVideoAudio() {
  const video = videoEl.value
  if (!video) return
  video.muted = true
  try {
    const saved = JSON.parse(localStorage.getItem(AUDIO_STORAGE_KEY) ?? 'null') as { muted?: unknown; volume?: unknown } | null
    if (typeof saved?.volume === 'number' && saved.volume >= 0 && saved.volume <= 1) {
      video.volume = saved.volume
    }
    if (typeof saved?.muted === 'boolean') video.muted = saved.muted
  } catch { /* Keep the default when browser storage is unavailable or invalid. */ }
  lastSavedAudio = { muted: video.muted, volume: video.volume }
}

function saveVideoAudio() {
  if (!videoEl.value) return
  const { muted, volume } = videoEl.value
  if (muted === lastSavedAudio?.muted && volume === lastSavedAudio.volume) return
  try {
    localStorage.setItem(AUDIO_STORAGE_KEY, JSON.stringify({ muted, volume }))
    lastSavedAudio = { muted, volume }
  } catch { /* The active video still keeps its audio settings. */ }
}

function syncVideoPaused() {
  videoPaused.value = videoEl.value?.paused ?? true
}

// Click left/right blank area to delete/favorite (desktop only)
function handleClick(e: MouseEvent) {
  if ('ontouchstart' in window) return
  if (isLocked.value || !current.value) return
  const target = e.target as HTMLElement
  if (target.tagName === 'IMG' || target.tagName === 'VIDEO') return
  if (e.clientX < window.innerWidth / 2) handleSwipe('left')   // delete
  else handleSwipe('right')                                      // favorite
}

// Keyboard
function onKeydown(e: KeyboardEvent) {
  const target = e.target
  if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (showHelp.value) {
    if (e.key === 'Escape') showHelp.value = false
    return
  }

  const code = shortcutCode(e)
  const action = actionFromCode(code)
  if (action) {
    e.preventDefault()
    if (!e.repeat && !pendingKeyAction.value && !isLocked.value && current.value) {
      pendingKeyAction.value = action
      pendingKeyCode.value = code
    }
  } else if (code === 'KeyA' || code === 'Period' || code === 'NumpadDecimal') {
    e.preventDefault()
    if (!e.repeat) toggleFillViewport()
  } else if (code === 'KeyZ') {
    e.preventDefault()
    if (!e.repeat) rotateCurrent()
  } else if (code === 'Space') {
    e.preventDefault()
    toggleVideoPlayback()
  } else if (e.key === 'Escape') emit('close')
  else if (code === 'ArrowDown' || code === 'KeyS') { e.preventDefault(); handleSwipe('up') }
  else if (code === 'ArrowUp' || code === 'KeyW') { e.preventDefault(); handleSwipe('down') }
  else if (code === 'ArrowLeft' || code === 'KeyQ') { e.preventDefault(); seekVideo(-30) }
  else if (code === 'ArrowRight' || code === 'KeyE') { e.preventDefault(); seekVideo(30) }
  else if (code === 'Digit1' || code === 'Numpad1') setPlaybackRate(1)
  else if (code === 'Digit2' || code === 'Numpad2') setPlaybackRate(2)
  else if (code === 'Digit3' || code === 'Numpad3') setPlaybackRate(3)
  else if (code === 'KeyM' || code === 'KeyC' || code === 'Digit0' || code === 'Numpad0') toggleMute()
}

function onKeyup(e: KeyboardEvent) {
  const code = shortcutCode(e)
  if (pendingKeyCode.value !== code || !pendingKeyAction.value) return
  e.preventDefault()
  const action = pendingKeyAction.value
  pendingKeyAction.value = null
  pendingKeyCode.value = null
  markCurrent(action)
}

function clearPendingKeyAction() {
  pendingKeyAction.value = null
  pendingKeyCode.value = null
}

onMounted(() => {
  attach()
  restoreVideoAudio()
  loadMore()
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('keyup', onKeyup)
  window.addEventListener('blur', clearPendingKeyAction)
  window.addEventListener('pagehide', saveVideoAudio)
})

onBeforeUnmount(() => {
  detach()
  saveVideoAudio()
  releaseMediaElement(videoEl.value)
  clearPreloadCache()
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('keyup', onKeyup)
  window.removeEventListener('blur', clearPendingKeyAction)
  window.removeEventListener('pagehide', saveVideoAudio)
})
</script>

<template>
  <div
    class="fixed inset-0 z-50 text-white overflow-hidden select-none"
    :style="{ background: currentBackground }"
  >
    <!-- Top bar -->
    <header class="absolute top-0 inset-x-0 z-10 flex items-center justify-between px-4 py-3">
      <div class="flex items-center gap-2">
        <button @click="emit('close')" class="w-8 h-8 flex items-center justify-center rounded-full bg-white/10 text-white/70 hover:text-white transition-colors">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M6 18L18 6M6 6l12 12"/></svg>
        </button>
        <button
          @click="toggleHideMarked"
          class="h-8 px-2.5 flex items-center gap-1 rounded-full text-xs transition-colors"
          :class="hideMarked ? 'bg-blue-500/80 text-white' : 'bg-white/10 text-white/50 hover:text-white/80'"
          :title="hideMarked ? '显示全部' : '隐藏已收藏/已删除/已损坏'"
        >
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path v-if="hideMarked" stroke-linecap="round" stroke-linejoin="round" d="M3 3l18 18M10.5 10.5a3 3 0 004.243 4.243m0 0l1.536-1.536M6.75 6.75a7.5 7.5 0 009.743 9.743"/>
            <path v-if="hideMarked" stroke-linecap="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
            <path v-if="!hideMarked" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
            <path v-if="!hideMarked" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
          </svg>
        </button>
        <button
          @click="showHelp = true"
          class="w-8 h-8 flex items-center justify-center rounded-full bg-white/10 text-white/60 hover:text-white transition-colors"
          title="快捷键说明"
        >
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="10" />
            <path stroke-linecap="round" stroke-linejoin="round" d="M9.5 9a2.7 2.7 0 115 1.6c-.9.7-1.7 1.2-2 2.4" />
            <path stroke-linecap="round" d="M12 17h.01" />
          </svg>
        </button>
      </div>
      <TypeFilter :current="mediaType" @change="setMediaType" />
      <div class="flex items-center justify-end gap-2">
        <button
          @click="cycleBrowseMode"
          class="h-8 px-2.5 flex items-center gap-1.5 rounded-full bg-white/10 text-xs text-white/70 hover:text-white transition-colors"
          :title="browseModeTitle"
        >
          <svg
            v-if="browseMode === 'random'"
            class="w-4 h-4 shrink-0"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            viewBox="0 0 24 24"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M16 3h5v5M4 20l6.5-6.5M21 3l-7.5 7.5" />
            <path stroke-linecap="round" stroke-linejoin="round" d="M21 16v5h-5M4 4l17 17" />
          </svg>
          <svg
            v-else-if="browseMode === 'folder'"
            class="w-4 h-4 shrink-0"
            fill="currentColor"
            viewBox="0 0 24 24"
          >
            <path d="M10 4H4a2 2 0 00-2 2v12a2 2 0 002 2h16a2 2 0 002-2V8a2 2 0 00-2-2h-8l-2-2z" />
          </svg>
          <svg
            v-else
            class="w-4 h-4 shrink-0"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            viewBox="0 0 24 24"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M4 7h12M4 12h8M4 17h4M18 6v12M15 15l3 3 3-3" />
          </svg>
          <span class="hidden sm:inline">{{ currentBrowseMode.label }}</span>
        </button>
        <span class="text-xs text-white/50 tabular-nums w-12 text-right">{{ currentIndex + 1 }}</span>
      </div>
    </header>

    <div
      v-if="showHelp"
      class="absolute inset-0 z-40 flex items-center justify-center bg-black/70 px-4"
      @click.self="showHelp = false"
    >
      <div class="w-full max-w-lg rounded-lg border border-white/15 bg-gray-950 text-white shadow-2xl">
        <div class="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <h2 class="text-base font-semibold">漫游快捷键</h2>
          <button
            @click="showHelp = false"
            class="w-8 h-8 flex items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white transition-colors"
            title="关闭"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M6 18L18 6M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="max-h-[70vh] overflow-y-auto px-4 py-3">
          <section v-for="group in shortcutGroups" :key="group.title" class="py-2">
            <h3 class="mb-2 text-xs font-semibold text-white/45">{{ group.title }}</h3>
            <div class="divide-y divide-white/10">
              <div
                v-for="item in group.items"
                :key="item.keys"
                class="flex items-center justify-between gap-4 py-2 text-sm"
              >
                <kbd class="shrink-0 rounded border border-white/20 bg-white/10 px-2 py-1 font-mono text-xs text-white/80">{{ item.keys }}</kbd>
                <span class="text-right text-white/75">{{ item.label }}</span>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>

    <!-- Card stack -->
    <div ref="containerRef" class="absolute inset-0 touch-none" @click="handleClick">
      <!-- Previous item (above viewport) -->
      <div
        v-if="prevItem"
        :key="`prev-${prevItem.id}`"
        class="absolute inset-0 flex items-center justify-center p-4 pt-16 pb-8"
        :style="{
          transform: `translateY(calc(-100% + ${offsetY}px))`,
          transition: hasTransition ? 'transform 200ms ease-out' : 'none',
        }"
      >
        <img
          v-if="prevDisplayUrl"
          :key="prevDisplayUrl"
          :src="prevDisplayUrl"
          @error="onMediaError(prevItem, $event, prevDisplayUrl)"
          :class="fillViewport ? 'w-full h-full object-contain rounded-lg' : 'max-w-full max-h-full object-contain rounded-lg'"
        />
        <div
          v-else
          class="flex aspect-video w-full max-w-4xl items-center justify-center rounded-lg bg-black"
        >
          <span v-if="prevItem.media_type === 'image'" class="text-white/55">图片加载失败</span>
          <svg v-else class="w-16 h-16 text-white/55" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
        </div>
      </div>

      <!-- Current item (centered, follows swipe) -->
      <div
        v-show="current"
        class="absolute inset-0 flex items-center justify-center p-4 pt-16 pb-8"
        style="container-type: size"
        :style="{
          transform: `translate(${offsetX}px, ${offsetY}px)`,
          transition: hasTransition ? 'transform 200ms ease-out' : 'none',
        }"
      >
        <template v-if="current?.media_type === 'image'">
          <img
            v-if="!retryingMedia.has(current.id) && !failedImages.has(currentStreamUrl)"
            :key="currentStreamUrl"
            :src="currentStreamUrl"
            @error="onMediaError(current, $event, currentStreamUrl)"
            :class="fillViewport ? 'w-full h-full object-contain rounded-lg' : 'max-w-full max-h-full object-contain rounded-lg'"
            :style="rotatedMediaStyle"
          />
          <div v-else class="text-white/55">{{ retryingMedia.has(current.id) ? '正在重试…' : '图片加载失败' }}</div>
        </template>
        <video
          v-show="currentVideo"
          ref="videoEl"
          :src="currentVideoUrl"
          :poster="currentVideoPosterUrl || undefined"
          preload="auto"
          loop
          playsinline
          :class="fillViewport ? 'w-full h-full object-contain rounded-lg' : 'max-w-full max-h-full rounded-lg'"
          :style="rotatedMediaStyle"
          @click.stop="toggleVideoPlayback"
          @pause="syncVideoPaused"
          @play="syncVideoPaused"
          @volumechange="saveVideoAudio"
          @error="currentVideo && onMediaError(currentVideo)"
        />
        <div
          v-if="currentVideo && thumbMode === 'grid' && videoPaused && currentVideoPosterUrl"
          class="absolute inset-0 flex items-center justify-center cursor-pointer p-4 pt-16 pb-8"
          @click.stop="playVideo"
        >
          <img
            :key="currentVideoPosterUrl"
            :src="currentVideoPosterUrl"
            @error="onMediaError(currentVideo, $event, currentVideoPosterUrl)"
            :class="fillViewport ? 'w-full h-full object-contain rounded-lg' : 'max-w-full max-h-full object-contain rounded-lg'"
            :style="rotatedMediaStyle"
          />
          <div class="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div class="w-20 h-20 rounded-full bg-black/40 flex items-center justify-center">
              <svg class="w-10 h-10 text-white ml-1" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
            </div>
          </div>
        </div>
        <div
          v-else-if="currentVideo && videoPaused"
          class="absolute inset-0 flex items-center justify-center pointer-events-none"
        >
          <div class="w-20 h-20 rounded-full bg-black/40 flex items-center justify-center">
            <svg class="w-10 h-10 text-white ml-1" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
          </div>
        </div>
      </div>

      <!-- Next item (below viewport) -->
      <div
        v-if="nextItem"
        :key="`next-${nextItem.id}`"
        class="absolute inset-0 flex items-center justify-center p-4 pt-16 pb-8"
        :style="{
          transform: `translateY(calc(100% + ${offsetY}px))`,
          transition: hasTransition ? 'transform 200ms ease-out' : 'none',
        }"
      >
        <img
          v-if="nextDisplayUrl"
          :key="nextDisplayUrl"
          :src="nextDisplayUrl"
          @error="onMediaError(nextItem, $event, nextDisplayUrl)"
          :class="fillViewport ? 'w-full h-full object-contain rounded-lg' : 'max-w-full max-h-full object-contain rounded-lg'"
        />
        <div
          v-else
          class="flex aspect-video w-full max-w-4xl items-center justify-center rounded-lg bg-black"
        >
          <span v-if="nextItem.media_type === 'image'" class="text-white/55">图片加载失败</span>
          <svg v-else class="w-16 h-16 text-white/55" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
        </div>
      </div>

      <div v-if="!current && loading" class="absolute inset-0 flex items-center justify-center text-white/50">加载中...</div>
      <div v-if="failure" class="absolute bottom-20 inset-x-4 text-center text-amber-300 bg-black/80 rounded-lg p-3 text-sm" role="alert" @click.stop>
        {{ failure }} <button @click="retryMedia" class="ml-3 text-blue-400">重试</button>
      </div>
      <div v-if="!current && !loading && !hasMore" class="absolute inset-0 flex items-center justify-center text-white/50">已浏览全部</div>
    </div>

    <!-- Horizontal swipe feedback overlay -->
    <div
      v-if="feedbackColor"
      class="absolute inset-0 pointer-events-none flex items-center justify-center"
      :style="{ backgroundColor: feedbackColor === 'yellow' ? 'rgba(234,179,8,1)' : 'rgba(239,68,68,1)', opacity: feedbackOpacity }"
    >
      <svg v-if="feedbackColor === 'yellow'" class="w-20 h-20 text-white" :style="{ opacity: feedbackOpacity * 2 }" fill="currentColor" viewBox="0 0 24 24">
        <path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"/>
      </svg>
      <svg v-else class="w-20 h-20 text-white" :style="{ opacity: feedbackOpacity * 2 }" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
        <path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6h14z"/>
      </svg>
    </div>

    <div
      v-if="pendingKeyAction"
      class="absolute inset-0 z-20 pointer-events-none flex items-center justify-center border-[12px] p-4 pt-16 pb-8"
      :style="keyBorderStyle"
    >
      <svg
        v-if="pendingKeyAction === 'delete'"
        :style="keyIconStyle"
        class="max-w-full max-h-full"
        fill="none"
        stroke="currentColor"
        stroke-linecap="round"
        stroke-width="5"
        viewBox="0 0 100 100"
      >
        <path d="M22 22L78 78M78 22L22 78" />
      </svg>
      <svg
        v-else-if="pendingKeyAction === 'favorite'"
        :style="keyIconStyle"
        class="max-w-full max-h-full"
        fill="none"
        stroke="currentColor"
        stroke-linejoin="round"
        stroke-width="4"
        viewBox="0 0 100 100"
      >
        <path d="M50 12l11.4 23.1 25.5 3.7-18.5 18 4.4 25.4L50 70.2 27.2 82.2l4.4-25.4-18.5-18 25.5-3.7L50 12z" />
      </svg>
      <svg
        v-else
        :style="keyIconStyle"
        class="max-w-full max-h-full"
        fill="none"
        stroke="currentColor"
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="4"
        viewBox="0 0 100 100"
      >
        <path d="M16 22a6 6 0 016-6h56a6 6 0 016 6v56a6 6 0 01-6 6H22a6 6 0 01-6-6V22z" />
        <path d="M23 72l18-21 14 15 10-13 12 19" />
        <path d="M54 17l-9 18 12 7-11 17 14 8-10 16" />
        <circle cx="35" cy="34" r="6" />
      </svg>
    </div>

    <!-- Bottom info + progress — desktop: bottom 25vh for large seek target -->
    <div
      v-if="current"
      class="absolute bottom-0 inset-x-0 z-10 px-4 pb-4"
      :class="{ 'md:h-[25vh] md:flex md:flex-col md:justify-end': isDesktop }"
      @pointerdown.stop @click.stop @touchstart.stop @keydown.enter.stop @keydown.space.stop
    >
      <VideoProgress v-if="current.media_type === 'video'" :video="currentVideo ? videoEl : null" :tall-bar="isDesktop">
        <template v-if="!isDesktop" #actions>
          <RoamingControls
            :filled="fillViewport" :damaged="current.is_damaged" :marking="isLocked"
            :rate="playbackRate" :video-ready="!!currentVideo"
            @toggle-fill="toggleFillViewport" @rotate="rotateCurrent"
            @cycle-rate="cyclePlaybackRate" @mark-damage="markCurrent('damage')"
          />
        </template>
      </VideoProgress>
      <div v-else-if="!isDesktop" class="mb-1 flex items-center justify-end gap-1">
        <RoamingControls
          :filled="fillViewport" :damaged="current.is_damaged" :marking="isLocked"
          @toggle-fill="toggleFillViewport" @rotate="rotateCurrent" @mark-damage="markCurrent('damage')"
        />
      </div>
      <p class="text-sm text-white/60 text-center truncate">{{ current.file_path.split(/[/\\]/).pop() }}</p>
    </div>
  </div>
</template>
