// 角色卡在界面上显示的名字 / 说明 / 何时用。
// 内置岗位的这几段是数据（main/roles/builtinRoles.ts，中文），英文界面里原样显示就是一屏中文（协作面板专家库最显眼）。
// 规则：内置岗位、且这一段跟出厂中文一字不差（用户没改过）→ 按界面语言取词条 roles.b.<id>.<段>；改过的照用户写的。
// **只管显示**：编辑器里的输入框、发给 AI 的文本仍用角色卡原文。

import type { AgentRole } from '../../shared/types'
import { rolesZh } from '../../shared/i18n/dict/roles.zh.ts'
import { t } from './i18n.ts'

type Field = 'name' | 'desc' | 'when'

export function roleText(r: Pick<AgentRole, 'id' | 'builtin' | Field>, field: Field): string {
  const raw = r[field] ?? ''
  if (!r.builtin) return raw
  const key = `roles.b.${r.id}.${field}` as keyof typeof rolesZh
  return key in rolesZh && rolesZh[key] === raw ? t(key) : raw
}
