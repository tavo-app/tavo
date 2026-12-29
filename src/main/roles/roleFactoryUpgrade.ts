// 内置角色出厂内容的升级。**不 import electron**，`node --test` 裸跑；roles.ts 读存档时调。
//
// 界面靠「存档里的这一段 === 出厂中文」判断用户有没有改过内置卡（renderer/roleText.ts）：没改过才按界面语言显示。
// 所以出厂的名字 / 说明 / 何时用一改，存过档的用户手里那份旧出厂原文就会被当成「他自己改过的」——
// 继续显示旧内容，英文界面还退回显示中文，而且没有任何报错。这里把与历史出厂原文一字不差的那一段换成当前出厂；
// 用户改过的（哪怕只多一个空格）一个字不动。契约同理，走 roleContractUpgrade.ts 的指纹表。
//
// 只在内存里换，不写回存档：退回旧版本的用户看到的仍是旧名，而不是被旧版当成「自己改过」的新名。
import type { AgentRole } from '../../shared/types'
import { upgradeFactoryContract } from './roleContractUpgrade.ts'

export type FactoryTextField = 'name' | 'desc' | 'when'

/** 每张内置卡各段文字的历史出厂原文。出厂文字每改一次，把**改之前**的原文追加到对应的数组里。 */
const PREVIOUS_TEXT: Record<string, Partial<Record<FactoryTextField, readonly string[]>>> = {
  e2e: { name: ['全流程'] },
  scout: { name: ['勘探员'] },
  fetcher: { name: ['抓取员'], when: ['勘探员要一次读很多网页或文档、只要摘要时（由勘探员派，不单独叫）'] },
  builder: { name: ['工匠'] },
  inspector: { name: ['验官'], desc: ['分发前审查 / 回归，禁改代码'] },
  merger: { name: ['合并官'], desc: ['把角色分支合进主干；懂依赖波及，合并前后跑回归'] },
  prototyper: { name: ['原型师'] },
  writer: { name: ['笔杆子'] },
  illustrator: { name: ['画师'] },
  runner: { name: ['杂役'], desc: ['不套任何规矩的裸终端'] }
}

/** 存档里这一段与某一版历史出厂原文一字不差 → 返回 current；否则原样返回 saved */
export function upgradeFactoryText(id: string, field: FactoryTextField, saved: string, current: string): string {
  return Object.hasOwn(PREVIOUS_TEXT, id) && PREVIOUS_TEXT[id]![field]?.includes(saved) ? current : saved
}

/** 存档里的一张卡 → 这一版该用的样子。纯函数、不落盘。非内置卡、出厂里找不到同 id 的：返回同一个对象 */
export function upgradeBuiltinRole(saved: AgentRole, factory: readonly AgentRole[]): AgentRole {
  if (!saved.builtin) return saved
  const b = factory.find((x) => x.id === saved.id)
  if (!b) return saved
  return {
    ...saved,
    name: upgradeFactoryText(saved.id, 'name', saved.name, b.name),
    desc: upgradeFactoryText(saved.id, 'desc', saved.desc, b.desc),
    contract: upgradeFactoryContract(saved.id, saved.contract, b.contract),
    // 合并那张卡不管存档里怎么写，一律禁写、禁命令
    ...(saved.id === 'merger' ? { caps: { ...saved.caps, write: false as const, shell: false as const } } : {}),
    // 「什么时候叫它」是 2026-10-20 才加的字段：存过档的内置卡没有它，按 id 补出厂默认值（用户清空 = 回到默认）；
    // 有值的，是旧出厂原文才换，用户自己填过的永远压过默认值
    ...(saved.when ? { when: b.when ? upgradeFactoryText(saved.id, 'when', saved.when, b.when) : saved.when } : b.when ? { when: b.when } : {}),
    // 同理（协作面板 P2b）：可下派谁 / 交活后叫谁 / 单次预算，存过档的内置卡没有，按 id 补默认值；
    // 空数组是用户明确清空的，不补回
    ...(saved.delegates === undefined && b.delegates ? { delegates: b.delegates } : {}),
    ...(saved.handoffTo === undefined && b.handoffTo ? { handoffTo: b.handoffTo } : {}),
    ...(saved.budgetUsd === undefined && b.budgetUsd ? { budgetUsd: b.budgetUsd } : {})
  }
}
