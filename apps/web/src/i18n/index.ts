import catalog from './locales.json'

const codes = ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'de', 'fr', 'ru']
const names = ['English', '简体中文', '繁體中文', '日本語', '한국어', 'Deutsch', 'Français', 'Русский']
const locale = navigator.language.toLowerCase()
let code = locale.startsWith('zh')
  ? /-((hant)|(tw)|(hk)|(mo))\b/.test(locale)
    ? 'zh-TW'
    : 'zh-CN'
  : locale.split('-')[0]
try {
  code = localStorage.getItem('portal.language') || code
} catch {}
if (!codes.includes(code)) code = 'en'
document.documentElement.lang = code
// Simplified Chinese is the source key, so the catalog skips column 1.
function column(locale: string) {
  return locale === 'zh-CN' ? -1 : locale === 'en' ? 0 : codes.indexOf(locale) - 1
}
let index = column(code)
export const tr = (key: string): string => (catalog as Record<string, string[]>)[key]?.[index] ?? key
export { code, codes, names }

const listeners = new Set<() => void>()
export const currentLanguage = () => code
export function subscribeLanguage(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function changeLanguage(next: string) {
  if (next === code || !codes.includes(next)) return
  code = next
  index = column(code)
  document.documentElement.lang = code
  try {
    localStorage.setItem('portal.language', code)
  } catch {
    // Private browsing may allow only an in-memory preference.
  }
  for (const listener of listeners) listener()
}

// Pairing owns these labels outside React. Restore their current state after
// React translates the initial placeholders, without restarting the session.
const labels = new Map<HTMLElement, () => string>()
export function setLabel(element: HTMLElement, label: string | (() => string)) {
  const render = typeof label === 'string' ? () => tr(label) : label
  labels.set(element, render)
  element.textContent = render()
}
export function refreshLabels() {
  for (const [element, render] of labels) {
    if (element.isConnected) element.textContent = render()
    else labels.delete(element)
  }
}
