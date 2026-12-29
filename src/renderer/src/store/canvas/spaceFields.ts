// 画布存档里与空间有关的字段的读取校验。单独成文件：persist.ts 引着渲染层 i18n 与 layout，
// node --test 不方便直接加载；这两个函数没有依赖，能单测。
import type { CanvasViewport } from './types'

export function sanitizeSpaceId(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, 64) : undefined
}

export function sanitizeSpaceViewports(
  raw: unknown,
  fixVp: (v: unknown) => CanvasViewport
): Record<string, CanvasViewport> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, CanvasViewport> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const id = sanitizeSpaceId(k)
    if (id) out[id] = fixVp(v)
  }
  return out
}
