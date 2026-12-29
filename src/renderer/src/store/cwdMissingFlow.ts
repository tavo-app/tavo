import { missingCwdOf } from '../../../shared/cwdMissing.ts'

export interface CwdMissingDeps {
  /** 标记项目文件夹缺失（store 里是必填的 projectsSlice.markProjectMissing；这里可选只是让测试夹具能省掉它） */
  markProjectMissing?: (id: string) => void
  requestConfirm: (c: { message: string; confirmLabel: string; cancelLabel: string; onConfirm: () => void }) => void
  t: (key: 'misc.cwd.missing' | 'misc.cwd.openHome' | 'misc.cwd.cancel', params?: Record<string, string>) => string
}

export interface CwdMissingOpts<T> {
  /** 只在 cwd 就是项目目录时才给，避免子文件夹缺失把整个项目标成缺失 */
  markId: string | null
  /** 静默：只标记 + 回调 onMissing，不弹框（启动恢复 / AI 代开） */
  quiet?: boolean
  create: () => Promise<T>
  /** 弹框里「仍在主目录打开」要重新跑的整个发起动作 */
  retryHome: () => void
  /** 认出缺失时回调缺失路径（MCP 用它给 AI 报错） */
  onMissing?: (path: string) => void
}

/** 建终端时包一层：文件夹不存在 → 标记项目缺失，并（用户发起时）问要不要仍在主目录打开。
 *  返回 undefined = 没建成；认不出的报错照原样抛。 */
export async function createOrAskMissing<T>(deps: CwdMissingDeps, o: CwdMissingOpts<T>): Promise<T | undefined> {
  try {
    return await o.create()
  } catch (err) {
    const path = missingCwdOf(err)
    if (path === null) throw err
    if (o.markId) deps.markProjectMissing?.(o.markId)
    o.onMissing?.(path)
    if (!o.quiet) {
      deps.requestConfirm({
        message: deps.t('misc.cwd.missing', { path }),
        confirmLabel: deps.t('misc.cwd.openHome'),
        cancelLabel: deps.t('misc.cwd.cancel'),
        onConfirm: o.retryHome
      })
    }
    return undefined
  }
}
