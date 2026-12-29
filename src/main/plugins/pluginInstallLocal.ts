// plugin_install_local 的编排（零 electron，依赖全部注入，node --test 直接跑）。真实依赖在 pluginInstallLocalMain.ts 接线。
//
// 流程（设计稿 13.2）：路径守卫 → 暂存复制（O_NOFOLLOW + 同 fd 哈希）→ 对暂存副本体检 → 同名保护 → 前台窗口 + 限频互斥 →
//   两层原生确认框（默认 = 取消 = 取消）→ **复核暂存副本哈希** → 在包变更栅栏里替换目录 → 复核落盘哈希 → 记台账 → 广播。
// 弹框期间项目目录再怎么改都不影响：装上的永远是弹框时展示的那份暂存副本。取消 / 超时 / 失败都清暂存、不记台账、不广播。
import fs from 'node:fs'
import path from 'node:path'
import { checkDraft } from './pluginCheck.ts'
import { stageDraft, dropStage, treeHashOf } from './pluginStage.ts'
import { buildInstallPrompt } from './pluginInstallPrompt.ts'
import type { createInstallLimiter, InstallOutcome } from './pluginInstallLimiter.ts'
import type { T } from '../../shared/i18n/index.ts'

export interface DialogSpec { title: string; message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number }
export interface InstallLocalDeps {
  guardDir(p: string): { ok: true; path: string } | { ok: false; error: string }
  stageParent: string
  /** 草稿不许落在这些目录下（~/.eas） */
  denyUnder: string[]
  userPluginsDir: string
  installedPlugins(): { name: string; builtin?: boolean; authored?: boolean; authoredModified?: boolean }[]
  hasWindow(): boolean
  /** 弹原生框；窗口没了 / 超时 / 被中止都返回 null */
  showDialog(spec: DialogSpec, signal: AbortSignal): Promise<{ response: number } | null>
  /** 包变更栅栏（withPluginPackageMutation 的包装）：目标插件正在跑会先停掉；用户已在首屏确认过 */
  mutate(name: string, fn: () => void): Promise<void>
  replaceDir(stage: string, target: string): void
  record(name: string, treeHash: string): void
  emitChanged(name: string, kind: 'installed' | 'updated'): void
  tr: T
  limiter: ReturnType<typeof createInstallLimiter>
  timeoutMs: number
}
type Out = { ok: true; data: unknown } | { ok: false; error: string }

const fail = (error: string): Out => ({ ok: false, error })
const LIMIT_TEXT = {
  busy: '另一个安装确认框正在等用户回应，稍后再试。',
  tooSoon: (s?: number) => `同一段对话里安装确认框不能弹得太频繁，请 ${s ?? 10} 秒后再试（别连着重发）。`,
  rate: '这段对话在一小时内已经弹过 3 次安装确认框了，先停一停，让用户自己决定要不要继续。',
  declined: '用户刚刚拒绝过这份一模一样的内容，24 小时内不会再弹框。不要追问；改动之后（内容变了）再试，或让用户自己说要装。'
} // i18n-allow: 发给 AI 的话

export function createInstallLocal(deps: InstallLocalDeps) {
  return async function installLocal(args: unknown, ctx: { agentSessionId?: string }): Promise<Out> {
    const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
    const dir = typeof a.dir === 'string' ? a.dir.trim() : ''
    if (!dir) return fail('缺 dir：草稿目录的绝对路径（<项目>/.eas/plugin-drafts/my-xxx）') // i18n-allow: 发给 AI 的话
    const g = deps.guardDir(dir)
    if (!g.ok) return fail(`草稿目录不在任何已登记的项目内：${g.error}`) // i18n-allow: 发给 AI 的话

    // 1. 暂存：之后一切只认暂存副本
    const staged = stageDraft(g.path, deps.stageParent, { denyUnder: deps.denyUnder })
    if (!staged.ok) return fail(`草稿没能复制到暂存区：${staged.errors.join('；')}`) // i18n-allow: 发给 AI 的话
    const { stageDir, stageRoot, treeHash } = staged
    let outcome: InstallOutcome = 'failed'
    let slot: ReturnType<ReturnType<typeof createInstallLimiter>['begin']> | undefined
    try {
      const name = path.basename(stageDir)

      // 2. 同名保护：已有自建的同名插件可以替换；随包 / 手装 / 市场 / 清单坏了的残留一律不许顶替
      const all = deps.installedPlugins()
      const existing = all.find((p) => p.name === name)
      const replacing = !!existing && !existing.builtin && !!(existing.authored || existing.authoredModified)
      const target = path.join(deps.userPluginsDir, name)
      const residue = !existing && fs.existsSync(target)
      const taken = new Set(all.filter((p) => !(replacing && p.name === name)).map((p) => p.name))
      if (residue) taken.add(name)

      // 3. 对暂存副本体检（和 plugin_check 同一个函数）
      const report = checkDraft(stageDir, { takenNames: taken })
      if (!report.ok) return fail(`草稿没通过体检，先改好再装（用 plugin_check 看全部问题）：${report.errors.join('；')}`) // i18n-allow: 发给 AI 的话

      // 4. 窗口 + 限频互斥
      if (!deps.hasWindow()) return fail(deps.tr('dialogs.authored.noWindow'))
      slot = deps.limiter.begin(ctx.agentSessionId ?? 'unknown', treeHash)
      if (!slot.ok) {
        const r = slot.reason
        return fail(r === 'busy' ? LIMIT_TEXT.busy : r === 'tooSoon' ? LIMIT_TEXT.tooSoon(slot.retryAfterSec) : r === 'rate' ? LIMIT_TEXT.rate : LIMIT_TEXT.declined)
      }

      // 5. 两层确认框：取消排第一，defaultId / cancelId 都是 0
      const manifest = JSON.parse(fs.readFileSync(path.join(stageDir, 'plugin.json'), 'utf8')) as Record<string, unknown>
      const prompt = buildInstallPrompt({ name, manifest, files: staged.files, replacing }, deps.tr)
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), deps.timeoutMs)
      let verdict: 'install' | 'cancel' | 'timeout' = 'cancel'
      try {
        for (;;) {
          const first = await deps.showDialog({ title: deps.tr('dialogs.authored.title'), message: prompt.message, detail: prompt.detail, buttons: prompt.buttons, defaultId: 0, cancelId: 0 }, ctl.signal)
          if (!first) { verdict = 'timeout'; break }
          if (first.response === 2) { verdict = 'install'; break }
          if (first.response !== 1) { verdict = 'cancel'; break }
          const second = await deps.showDialog({ title: deps.tr('dialogs.authored.detailsTitle'), message: prompt.detailsMessage, detail: prompt.details, buttons: prompt.detailsButtons, defaultId: 0, cancelId: 0 }, ctl.signal)
          if (!second) { verdict = 'timeout'; break }
          if (second.response !== 0) { verdict = 'cancel'; break } // 详情框里的「取消」；「返回」回到首屏
        }
      } finally { clearTimeout(timer) }
      if (verdict === 'timeout') { outcome = 'timeout'; return { ok: true, data: { installed: false, timedOut: true, note: '确认框没人回应（超时或窗口被关），没有安装。不要连着重发，先问用户还要不要装。' } } } // i18n-allow: 发给 AI 的话
      if (verdict === 'cancel') { outcome = 'cancelled'; return { ok: true, data: { installed: false, cancelled: true, note: '用户点了取消，没有安装。不要追问，也不要再发一次；用户想装自己会再说。' } } } // i18n-allow: 发给 AI 的话

      // 6. 复核：弹框期间暂存副本没被动过
      if (treeHashOf(stageDir) !== treeHash) return fail('确认期间暂存副本被改动过，已放弃安装（没有写入任何东西）。请重新发起。') // i18n-allow: 发给 AI 的话

      // 7. 替换目录（包变更栅栏内；用户已在首屏确认过「运行中会先停止」）
      let replaced = false
      await deps.mutate(name, () => {
        replaced = fs.existsSync(target)
        deps.replaceDir(stageDir, target)
      })
      const landed = treeHashOf(target)
      if (landed !== treeHash) { try { fs.rmSync(target, { recursive: true, force: true }) } catch { /* 尽力 */ } return fail('安装后复核哈希对不上，已撤回（没有登记为自建插件）。') } // i18n-allow: 发给 AI 的话
      deps.record(name, treeHash) // 先记台账再广播：对话侧收到广播后立刻 listPlugins，就能看到 authored 档
      deps.emitChanged(name, replaced ? 'updated' : 'installed')
      outcome = 'installed'
      return { ok: true, data: { installed: true, id: `eas:${name}`, name, replaced, note: '已装好。告诉用户：以后在输入框里 @ 它就能让对话用上它，面板会出现在接上它的对话旁边；不想要了可在插件抽屉里卸载。' } } // i18n-allow: 发给 AI 的话
    } catch (e) {
      return fail(`安装失败：${(e as Error).message}`) // i18n-allow: 发给 AI 的话
    } finally {
      if (slot?.ok) slot.done(outcome)
      dropStage(stageRoot)
    }
  }
}
