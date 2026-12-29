// src/renderer/src/features/phone/brandPng.ts
// 把一张品牌素材（SVG 或 PNG 的资源地址）栅格化成 px×px 的 PNG（2026-10-28 手机模型键）。
// 为什么栅格化：电脑上的品牌素材大多是 .svg，iOS 的 UIImage(data:) 不认 SVG；两端用同一份 PNG 才不会各画各的。
// 单个 > 16KB 不给（手机退回中性芯片图标）：Logo 是小图标，超了说明素材不对，不往手机推大块数据。
export const BRAND_MAX_BYTES = 16 * 1024

export async function rasterizeBrand(src: string, px: number): Promise<{ mime: 'image/png'; b64: string; bytes: number } | null> {
  try {
    const img = new Image()
    img.src = src
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = px
    canvas.height = px
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    // 等比放进 px×px 的方块、居中（素材不一定是正方形）
    const w = img.naturalWidth || px, h = img.naturalHeight || px
    const k = Math.min(px / w, px / h)
    ctx.drawImage(img, (px - w * k) / 2, (px - h * k) / 2, w * k, h * k)
    const url = canvas.toDataURL('image/png')
    const b64 = url.slice(url.indexOf(',') + 1)
    const bytes = Math.floor((b64.length * 3) / 4)
    return bytes <= BRAND_MAX_BYTES ? { mime: 'image/png', b64, bytes } : null
  } catch {
    return null
  }
}
