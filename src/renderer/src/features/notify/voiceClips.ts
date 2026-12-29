// 小E 语音片段的 URL 表。片段在 src/renderer/src/assets/voices/xiaoe/<zh|en>/<persona>/<name>.mp3，
// 由 Vite 打进渲染包（dev 走 dev server，打包后在 asar 里的 out/renderer/assets/）。
// electron.vite.config.ts 里这个目录不允许内联成 data: —— index.html 的 media-src 是 'self' bizone-media: easfile: dict-clip:，不含 data:。
// 单独一个文件是因为 import.meta.glob 只有 Vite 认，node --test 不认；纯逻辑（voice.ts）通过注入拿这张表。
import type { Persona } from './soundPrefs.ts'

const urls = import.meta.glob('../../assets/voices/xiaoe/{zh,en}/*/*.mp3', { eager: true, query: '?url', import: 'default' }) as Record<string, string>

/** 按界面语言取片段（zh / en 各 27 条）；找不到返回 undefined（调用方静默跳过） */
export function clipUrl(lang: string, persona: Persona, name: string): string | undefined {
  return urls[`../../assets/voices/xiaoe/${lang === 'zh' ? 'zh' : 'en'}/${persona}/${name}.mp3`]
}

export const CLIP_COUNT = Object.keys(urls).length
