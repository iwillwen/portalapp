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
const index = code === 'zh-CN' ? -1 : code === 'en' ? 0 : codes.indexOf(code) - 1
export const tr = (key: string): string => (catalog as Record<string, string[]>)[key]?.[index] ?? key
export { code, codes, names }
