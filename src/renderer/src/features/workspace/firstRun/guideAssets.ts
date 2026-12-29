// 小E 引导语音的 URL 表与口型表。单独一个文件：import.meta.glob 只有 Vite 认，node --test 不认，
// 所以这里包一层 try —— 测试里拿到空表（guideVoice 的测试经依赖注入给 URL 与口型表）。
// mp3 必须是文件（index.html 的 media-src 不含 data: / blob:），目录已在 electron.vite.config.ts 的不内联名单里。
let urls: Record<string, string> = {}
let visemes: Record<string, string> = {}
try {
  urls = import.meta.glob('../../../assets/voices/xiaoe/guide/{zh,en}/*.mp3', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
  visemes = import.meta.glob('../../../assets/voices/xiaoe/guide/visemes.json', { eager: true, import: 'default' })['../../../assets/voices/xiaoe/guide/visemes.json'] as Record<string, string>
} catch {
  /* 非 Vite 环境（node --test） */
}

export function guideUrl(lang: string, key: string): string | undefined {
  return urls[`../../../assets/voices/xiaoe/guide/${lang === 'zh' ? 'zh' : 'en'}/${key}.mp3`]
}

export function guideVisemes(lang: string, key: string): string {
  return visemes?.[`${lang === 'zh' ? 'zh' : 'en'}-${key}`] ?? ''
}
