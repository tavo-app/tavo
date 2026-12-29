// 「原生 Harness」（随包的 omp）在引导页和设置页里怎么显示。
//
// 为什么要有这一层：
// 首启引导和设置里的「AI 助手」原来只认 Claude Code / Codex。随包的这个大脑
// 不用装、不用 CLI 登录，却也要选服务商、登录、挑模型才能用 —— 两处界面都没有它的入口，
// 引导页只在一句话里提了一嘴「也可以直接用自带的」，用户点哪都点不到。
//
// 这里只做一件事：把 `omp:status` 的回包折成界面要显示的那一档。
// 判据全部来自 `OmpStatus.step`（主进程用 `nextStepOf` 算出来的唯一真相）——
// **不在渲染层再拼一遍**：手拼的那版 2026-09-02 漏过字段，真机上表现为「配好了引导页还一直弹」。
import type { OmpStatus } from './ompSetup.ts'

/** 只取显示需要的字段，方便测试里造数据。 */
export type NativeHarnessStatus = Pick<OmpStatus, 'installed' | 'step' | 'provider' | 'model'>

export type NativeHarnessView =
  /** 还没查回来 */
  | { k: 'checking' }
  /** 查询本身失败（IPC 抛了）。**不是**「没配好」—— 两者界面上说的话不一样 */
  | { k: 'unreadable' }
  /** 随包的运行文件不在：用户什么也做不了，只能重装 */
  | { k: 'missing' }
  | { k: 'provider' }
  | { k: 'login'; provider?: string }
  | { k: 'model'; provider?: string }
  | { k: 'ready'; provider?: string; model?: string }

/** 把状态折成一档。`failed` 只在 `status` 缺席时才有意义。 */
export function nativeHarnessView(status: NativeHarnessStatus | undefined, failed = false): NativeHarnessView {
  if (!status) return failed ? { k: 'unreadable' } : { k: 'checking' }
  if (!status.installed || status.step?.k === 'blocked') return { k: 'missing' }
  switch (status.step?.k) {
    case 'provider':
      return { k: 'provider' }
    case 'login':
      return { k: 'login', provider: status.provider }
    case 'model':
      return { k: 'model', provider: status.provider }
    case 'ready':
      return { k: 'ready', provider: status.provider, model: modelLabelOf(status.model, status.provider) }
    default:
      // step 缺席 = 旧版主进程回的包。按「还差服务商」处理：最保守，而且点进去面板会自己重算
      return { k: 'provider' }
  }
}

/** 配好了没有。引导页据此决定要不要弹。**读不到按没配好算**：
 *  代价只是多弹一次引导页，反过来会让一个大脑都没有的人什么提示都收不到。 */
export function nativeHarnessReady(status: NativeHarnessStatus | undefined): boolean {
  return nativeHarnessView(status).k === 'ready'
}

/** 按钮该写什么。 */
export type NativeHarnessAction = 'setup' | 'continue' | 'change' | 'recheck' | 'none'

export function nativeHarnessAction(view: NativeHarnessView): NativeHarnessAction {
  switch (view.k) {
    case 'provider':
      return 'setup'
    case 'login':
    case 'model':
      return 'continue'
    case 'ready':
      return 'change'
    case 'unreadable':
      return 'recheck'
    default:
      // checking / missing：没有可点的（前者还在查，后者点了也没用）
      return 'none'
  }
}

/** 模型值是 `<provider>/<model>`（omp 按 selector 认模型）。给人看时去掉服务商那段，
 *  服务商另外显示 —— 否则一行里同一家出现两次。 */
export function modelLabelOf(model: string | undefined, provider: string | undefined): string | undefined {
  if (!model) return undefined
  if (provider && model.startsWith(provider + '/')) return model.slice(provider.length + 1)
  return model
}
