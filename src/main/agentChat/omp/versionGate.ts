// 版本闸：起会话前回答「手里的 TAVO harness 是不是我们钉的那一个」。
//
// 为什么要有它：`paths.ts` 的注释早就写着「首次 spawn 前 `omp --version` 再比一次」，
// 但实际上只在**打包前**比过（`check-omp-bundle.mjs` C1）。装到用户机器上之后，
// 二进制被替换 / 升级了一半 / 包被改过，运行期没有任何判据 —— 而 omp 的协议、
// CLI 形状、设置 schema 都可能随版本变，跑一个不认识的版本等于在猜。
//
// **只读缓存、不阻塞消息**：版本来自最近一次契约报告（`omp/contract.ts`）。
// 没有报告 = `unknown`，此时不误报也不假装相符；要补报告由启动时的后台探针负责。
//
// 零 electron import（`node --test` 裸跑）。

import { readContractReport } from './contract.ts'
import { OMP_PINNED_VERSION } from './paths.ts'

export interface VersionVerdict {
  /** ok = 相等；unknown = 还没有报告；mismatch = 报告里是另一个版本 */
  verdict: 'ok' | 'unknown' | 'mismatch'
  /** 报告里的版本（没有报告时为 null） */
  found: string | null
}

export function checkOmpVersion(userData: string): VersionVerdict {
  const report = readContractReport(userData)
  const found = report?.version ?? null
  // 报告是上一个 app 版本写的 → 它描述的不是我们这个包里的二进制，当「未知」。
  // 少了这一条，用户升级 app 之后的头几分钟会看到一个「请重新安装」的假报错。
  if (!found || report?.pinned !== OMP_PINNED_VERSION) return { verdict: 'unknown', found: null }
  return { verdict: found === OMP_PINNED_VERSION ? 'ok' : 'mismatch', found }
}
