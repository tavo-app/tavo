import type { DeskbarApi } from '../../preload/deskbar'
import { createLangStore } from '../src/i18nStore.ts'

declare global { interface Window { deskbar: DeskbarApi } }
const store = createLangStore(window.deskbar.lang, (fn) => window.deskbar.onLangChange(fn))
export const { useT, t } = store
