import fs from 'node:fs'
import path from 'node:path'

import type { OmpSmokeResult } from '../../../shared/ompSetup.ts'


export interface OmpProviderChoice {
  /** 服务商 id。**用 omp 自己那份名单里的 id**（`auth-broker list`，69 家） */
  id: string
  /** 选中的模型。**值是 `<provider>/<model>`** —— omp 按 selector 认模型，
   *  裸名字它解析不到 provider（2026-09-02 那个 1004 就是这么来的）。 */
  model?: string
  /** 思考档（ACP 的 `thinking` 配置项） */
  thinking?: string
  /** 登录**成功**的时刻（ms epoch）。**只当探测失败时的兜底** ——
   *  真判据是「omp 列不列得出这家的模型」（`ompLoggedInFrom`）。
   *  单靠它的后果 2026-09-02 真机见过：写下去就永远为真，
   *  凭证过期了面板还说「配好了」，一试就翻车。 */
  loggedInAt?: number
}

export function mergeProviderChoice(
  prev: OmpProviderChoice | undefined,
  next: { id: string; model?: string; thinking?: string }
): OmpProviderChoice {
  const same = prev?.id === next.id
  return {
    id: next.id,
    model: next.model ?? (same ? prev?.model : undefined),
    thinking: next.thinking ?? (same ? prev?.thinking : undefined),
    loggedInAt: same ? prev?.loggedInAt : undefined
  }
}

export interface OmpSetup {
  provider?: OmpProviderChoice
  /** 上一次冒烟的结果。**只当展示用，不做放行判据** ——
   *  用户之后在密钥面板里换了 key，这里仍然是 true（`secrets:save` 改 key 不动
   *  `createdAt`、也没有 `updatedAt`，指纹核不出「换错了」）。
   *  真正的判据是起会话时那三道闸，以及第一轮撞到 401 时把状态打回去。 */
  lastSmoke?: OmpSmokeResult
  approvalMode?: 'always-ask' | 'write' | 'yolo'
}

const FILE = 'omp-setup.json'

export function ompSetupPath(userData: string): string {
  return path.join(userData, FILE)
}

/** 读。**读不到 / 坏了一律回空对象**，不抛 —— 它在起会话的路径上，
 *  为一份配置文件把整个会话拦下来不值当（缺 provider 那道闸自然会拦，且话说得更准）。 */
export function readOmpSetup(userData: string): OmpSetup {
  try {
    const v = JSON.parse(fs.readFileSync(ompSetupPath(userData), 'utf8')) as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    return v as OmpSetup
  } catch {
    return {}
  }
}

/** 写。整份覆盖（调用方自己合并）—— 部分更新的语义留给调用方，
 *  这一层不猜「没给的字段是要删还是要留」。 */
export function writeOmpSetup(userData: string, next: OmpSetup): void {
  fs.mkdirSync(userData, { recursive: true })
  fs.writeFileSync(ompSetupPath(userData), JSON.stringify(next, null, 2), 'utf8')
}

