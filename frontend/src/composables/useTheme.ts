import { computed, onScopeDispose, ref, shallowReactive, watch, watchEffect, type ComputedRef } from 'vue'

const root = document.documentElement
const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
const isDark = ref(root.dataset.theme !== 'light')
const viewers = shallowReactive<ComputedRef<string>[]>([])

watch(isDark, dark => {
  const theme = dark ? 'dark' : 'light'
  root.dataset.theme = theme
  try {
    localStorage.setItem('lanstream-theme', theme)
  } catch { /* The theme still applies for this session. */ }
})

// Safari samples the page edges. Keep the document canvas and older browsers'
// theme-color in sync even when a preview is opened over another viewer.
watchEffect(() => {
  const viewer = viewers.at(-1)
  root.style.backgroundColor = viewer?.value ?? ''
  if (themeColor) themeColor.content = viewer?.value ?? (isDark.value ? '#030712' : '#f9fafb')
})

export function useViewerTheme(markColor?: ComputedRef<string | undefined>) {
  const color = computed(() => markColor?.value ?? (isDark.value ? '#000000' : '#ffffff'))
  viewers.push(color)
  onScopeDispose(() => viewers.splice(viewers.indexOf(color), 1))
  return { isDark }
}

export function useTheme() {
  function toggleTheme() {
    isDark.value = !isDark.value
  }
  return { isDark, toggleTheme }
}
