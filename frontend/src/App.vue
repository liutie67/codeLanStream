<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import ImportMediaDialog from './components/ImportMediaDialog.vue'
import { useImportTask } from './composables/useImportTask'

const task = useImportTask()
const { visible, locked, activeJob } = task
const router = useRouter()
const removeGuard = router.beforeEach(() => !locked.value)
function beforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = ''
}
watch(locked, value => {
  if (value) window.addEventListener('beforeunload', beforeUnload)
  else window.removeEventListener('beforeunload', beforeUnload)
})
function onVisible() {
  if (document.visibilityState === 'visible') {
    void task.discover()
    task.retry()
  }
}
onMounted(() => {
  task.initialize()
  document.addEventListener('visibilitychange', onVisible)
})
onUnmounted(() => {
  removeGuard()
  task.dispose()
  document.removeEventListener('visibilitychange', onVisible)
  window.removeEventListener('beforeunload', beforeUnload)
})
</script>

<template>
  <div :inert="visible || undefined">
    <RouterView />
    <button v-if="activeJob" class="safe-floating fixed bottom-4 right-4 z-[65] rounded-full bg-blue-600 px-4 py-2 text-sm text-white shadow-lg" @click="task.track(activeJob)">
      {{ activeJob.status === 'cancelling' ? '正在安全终止' : '正在导入' }} · {{ activeJob.percent }}% · 查看进度
    </button>
  </div>
  <ImportMediaDialog v-if="visible" />
</template>
