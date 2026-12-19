<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { useTheme } from '../composables/useTheme'
import RoamingHistory from './RoamingHistory.vue'

defineProps<{ folder?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ start: [] }>()
const { isDark } = useTheme()
const showHistory = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
let startX = 0
let startY = 0
let suppressClick = false

function stopPress() {
  clearTimeout(timer)
  timer = undefined
  window.removeEventListener('blur', stopPress)
}

function startPress(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return
  stopPress()
  suppressClick = false
  startX = event.clientX
  startY = event.clientY
  window.addEventListener('blur', stopPress)
  timer = setTimeout(() => {
    stopPress()
    suppressClick = true
    showHistory.value = true
  }, 500)
}

function movePress(event: PointerEvent) {
  if (timer && Math.hypot(event.clientX - startX, event.clientY - startY) > 10) {
    suppressClick = true
    stopPress()
  }
}

function onClick(event: MouseEvent) {
  if (!showHistory.value && (!suppressClick || event.detail === 0)) emit('start')
}

onBeforeUnmount(stopPress)
</script>

<template>
  <button
    type="button"
    :disabled="disabled"
    :aria-label="folder ? '漫游当前文件夹' : '漫游模式'"
    :title="folder ? '从当前文件夹开始连续漫游全库，长按查看漫游历史' : '漫游模式，长按查看漫游历史'"
    aria-description="长按或按 Shift + Enter 查看漫游历史"
    class="flex shrink-0 touch-manipulation select-none items-center justify-center rounded-full transition-colors"
    :class="[folder ? 'size-8' : 'size-7', isDark ? 'bg-gray-800 text-blue-400 hover:bg-gray-700' : 'bg-gray-200 text-gray-600 hover:bg-gray-300']"
    style="-webkit-touch-callout: none"
    @pointerdown="startPress"
    @pointermove="movePress"
    @pointerup="stopPress"
    @pointerleave="stopPress"
    @pointercancel="stopPress"
    @contextmenu.prevent
    @keydown.shift.enter.prevent="showHistory = true"
    @click="onClick"
  >
    <svg class="pointer-events-none size-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
      <path d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"/><path d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
    </svg>
  </button>
  <RoamingHistory v-if="showHistory" @close="showHistory = false" />
</template>
