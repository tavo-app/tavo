// 写类 IPC 通道（wiki:archive / addToInbox / saveTranscript / log / gitInit / snapshot / commit / rollback）的入口闸。
// wiki:init 不走这里、也不收 base：它的目标是选择器刚返回的新根（rootGate），另查「不与任何已连接库互相包含」（rootOverlapsBase，只豁免可写默认库）。
// 这些通道实现的是「本地库」的归档/收件箱/骨架/git 约定：只读库一律不许；Obsidian 库一律不许（笔记只能经 wiki_write 写，且要 perm='write'）。
// 纯函数、不引 electron，node --test 直接测。不给库名 = 默认本地库（第一个 local），与老调用完全一致。
import type { WikiBase } from '../../shared/wikiBases.ts'

export type WriteGateCode = 'noBase' | 'unknown' | 'readOnly' | 'notLocal'
export type WriteGateResult = { ok: true; base: WikiBase } | { ok: false; code: WriteGateCode }

export function checkWriteTarget(bases: readonly WikiBase[], baseName?: string): WriteGateResult {
  const named = typeof baseName === 'string' && baseName !== ''
  const b = named ? bases.find((x) => x.name === baseName || x.id === baseName) : bases.find((x) => x.kind === 'local')
  if (!b) return { ok: false, code: named ? 'unknown' : 'noBase' }
  if (b.perm === 'read') return { ok: false, code: 'readOnly' }
  if (b.kind !== 'local') return { ok: false, code: 'notLocal' }
  return { ok: true, base: b }
}
