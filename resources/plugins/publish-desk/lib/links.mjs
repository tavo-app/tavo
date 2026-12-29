// 回填关联（自媒体助手 P3）：账号数据里的帖子 ↔ 已发卡片 ↔ 选题。
//   · 自动（只在能确定时）：帖子链接与某张已发卡片记的 publishedUrl 完全一致（忽略 #片段 / 末尾斜杠）→ 关联到那张卡片；
//     该卡片所在批次只挂着一个选题时，再关联到那个选题（挂了多个就不猜）。
//   · 手动：用户在面板里确认（topicId）优先；用户解除过（autoOff）的帖子不再自动关联。AI 的工具面里没有 link / unlink。
import { list } from './store.mjs'
import { snapshotTopics } from './topics.mjs'

export const norm = (url) => { try { const u = new URL(url); u.hash = ''; if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, ''); return u.href } catch { return String(url) } }

/** 已发卡片的链接索引 + 选题清单（读时现算，不存） */
export async function linkIndex() {
  const byUrl = new Map()
  for (const b of list({ includeArchived: true }).batches ?? []) {
    const full = list({ batchId: b.batchId, includeArchived: true }).batch
    for (const c of full?.cards ?? []) if (c.status === 'published' && c.publishedUrl) byUrl.set(norm(c.publishedUrl), { batchId: b.batchId, platform: c.platform })
  }
  return { byUrl, topics: await snapshotTopics() }
}

/** 这条帖子当前的关联：{ kind:'manual', topicId } | { kind:'auto', batchId, platform, topicId? } | null */
export function resolveLink(post, idx) {
  if (post.topicId && idx.topics.some((t) => t.id === post.topicId)) return { kind: 'manual', topicId: post.topicId }
  if (!post.autoOff && post.url) {
    const m = idx.byUrl.get(norm(post.url))
    if (m) {
      const ts = idx.topics.filter((t) => t.batchId === m.batchId)
      return { kind: 'auto', ...m, ...(ts.length === 1 ? { topicId: ts[0].id } : {}) }
    }
  }
  return null
}
