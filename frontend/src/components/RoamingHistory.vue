<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { fetchMediaByIds } from '../api/client'
import type { MediaItem } from '../api/types'
import { useViewerTheme } from '../composables/useTheme'
import { readRoamingHistory } from '../utils/roamingHistory'
import MediaImage from './MediaImage.vue'
import VideoPlayer from './VideoPlayer.vue'

const emit = defineEmits<{ close: [] }>()
const { isDark } = useViewerTheme()
const dialog = ref<HTMLDialogElement>()
const items = ref<MediaItem[]>([])
const preview = ref<MediaItem>()
const grid = ref(true)
const loading = ref(false)
const error = ref('')
const controller = new AbortController()

async function loadHistory() {
  const ids = readRoamingHistory()
  if (!ids.length) return
  loading.value = true
  error.value = ''
  try {
    items.value = await fetchMediaByIds(ids, controller.signal)
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : '无法读取漫游历史'
  } finally {
    loading.value = false
  }
}

function onUnavailable(id: string) {
  if (preview.value?.id === id) preview.value = undefined
  const item = items.value.find(row => row.id === id)
  if (item) item.availability = 'unavailable'
}

function filename(item: MediaItem) {
  return item.file_path.split(/[/\\]/).pop()
}

onMounted(() => {
  dialog.value?.showModal()
  void loadHistory()
})
onBeforeUnmount(() => controller.abort())
</script>

<template>
  <dialog
    ref="dialog"
    aria-label="漫游历史"
    class="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden"
    :class="isDark ? 'bg-black text-white' : 'bg-white text-gray-900'"
    @close="emit('close')"
    @keydown.esc="preview && $event.preventDefault()"
  >
    <div class="flex h-full flex-col">
      <header class="viewer-toolbar flex items-center gap-3 border-b border-current/10">
        <button
          class="flex size-8 items-center justify-center rounded-full bg-gray-500/15 hover:bg-gray-500/25"
          aria-label="关闭漫游历史"
          @click="dialog?.close()"
        >
          <svg class="size-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M6 18L18 6M6 6l12 12"/></svg>
        </button>
        <h2 class="text-sm font-medium">漫游历史</h2>
        <div role="group" aria-label="历史显示模式" class="ml-auto flex gap-1 rounded-lg bg-gray-500/10 p-1 text-xs">
          <button
            v-for="mode in ['列表', '缩略图']"
            :key="mode"
            :aria-pressed="grid === (mode === '缩略图')"
            class="rounded-md px-3 py-1.5 aria-pressed:bg-blue-600 aria-pressed:text-white"
            @click="grid = mode === '缩略图'"
          >{{ mode }}</button>
        </div>
      </header>
      <div class="viewer-footer flex-1 overflow-y-auto overscroll-contain">
        <p v-if="loading" class="py-12 text-center text-sm opacity-70">加载中…</p>
        <p v-else-if="error" role="alert" class="py-12 text-center text-sm">
          {{ error }} <button class="ml-2 text-blue-500" @click="loadHistory">重试</button>
        </p>
        <p v-else-if="!items.length" class="py-12 text-center text-sm opacity-70">暂无漫游历史</p>
        <ul v-else :class="grid ? 'grid grid-cols-3 gap-3 pt-4 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8' : 'divide-y divide-current/10'">
          <li v-for="item in items" :key="item.id" class="min-w-0">
            <button
              class="w-full text-left text-sm disabled:opacity-60"
              :class="grid ? 'block' : 'flex items-center gap-3 py-3'"
              :title="item.file_path"
              :disabled="item.availability !== 'available'"
              @click="preview = item"
            >
              <div class="relative overflow-hidden rounded-lg bg-gray-500/10" :class="grid ? 'aspect-square' : 'size-14 shrink-0'">
                <MediaImage v-if="item.availability === 'available'" :item="item" compact class="size-full" @unavailable="onUnavailable" />
                <span v-else class="flex h-full items-center justify-center text-center text-xs">文件不可用</span>
                <svg v-if="item.media_type === 'video'" class="pointer-events-none absolute bottom-1 right-1 size-5 rounded-full bg-black/60 text-white" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M8 5v14l11-7z"/>
                </svg>
              </div>
              <div class="min-w-0">
                <p class="truncate" :class="{ 'mt-1.5 text-xs': grid }">{{ filename(item) }}</p>
                <p v-if="!grid" class="mt-1 truncate text-xs opacity-60">{{ item.folder }}</p>
              </div>
            </button>
          </li>
        </ul>
      </div>
    </div>
    <VideoPlayer v-if="preview" :item="preview" @close="preview = undefined" @unavailable="onUnavailable" />
  </dialog>
</template>
