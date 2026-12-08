<script setup lang="ts">
defineProps<{
  filled: boolean
  damaged: boolean
  marking: boolean
  rate?: number
  videoReady?: boolean
}>()

const emit = defineEmits<{
  toggleFill: []
  rotate: []
  cycleRate: []
  markDamage: []
}>()

const buttonClass = 'flex size-9 shrink-0 items-center justify-center border border-white/15 bg-black/45 text-white/90 transition-colors hover:bg-black/65 disabled:opacity-40'
</script>

<template>
  <button
    type="button"
    :class="[buttonClass, { 'ring-1 ring-inset ring-white/60': filled }]"
    :aria-label="filled ? '还原画面' : '放大画面'"
    @click="emit('toggleFill')"
  >
    <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
      <path v-if="filled" stroke-linecap="round" stroke-linejoin="round" d="M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5" />
      <path v-else stroke-linecap="round" stroke-linejoin="round" d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5" />
    </svg>
  </button>
  <button type="button" :class="buttonClass" aria-label="顺时针旋转 90°" @click="emit('rotate')">
    <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
      <path stroke-linecap="round" stroke-linejoin="round" d="M20 4v5h-5m5 0a8 8 0 1 0 .3 5" />
    </svg>
  </button>
  <button
    v-if="rate !== undefined"
    type="button"
    :class="[buttonClass, 'text-xs tabular-nums']"
    :aria-label="`切换倍速，当前 ${rate} 倍`"
    :disabled="!videoReady"
    @click="emit('cycleRate')"
  >{{ rate }}×</button>
  <button
    type="button"
    :class="[buttonClass, { 'ring-1 ring-inset ring-purple-300': damaged }]"
    :aria-label="damaged ? '取消损坏标记' : '标记损坏'"
    :disabled="marking"
    @click="emit('markDamage')"
  >
    <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
      <path stroke-linecap="round" stroke-linejoin="round" d="M10.3 4.6 2.5 18.1a1.5 1.5 0 0 0 1.3 2.2h16.4a1.5 1.5 0 0 0 1.3-2.2L13.7 4.6a2 2 0 0 0-3.4 0ZM12 9v4m0 4h.01" />
    </svg>
  </button>
</template>
