import path from 'path'
import { issueSecretToken, autoInjectGroups } from './secrets'
import { ensureSecretShim } from './secretShim'

/** 只发凭证，不调用 secretsEnv，不把业务密钥注入 agent。必须在所有 env merge 后调用。
 *  `opts.groups`：这张凭证预授权哪几组。不给 = 自动注入的那几组（Claude / Codex / omp 与终端都是这样，三家不变）；
 *  第三方 ACP 会话给 `[]`（令牌 ①，ACP 通用化 P2b 任务 3b）：一组都不预授权，要用密钥只走 request_secret 当场授权。 */
export function withAgentSecrets(sessionKey: string, input: NodeJS.ProcessEnv, opts?: { groups?: readonly string[] }): NodeJS.ProcessEnv {
  const env = { ...input }
  const dir = ensureSecretShim()
  if (!dir) throw new Error('无法创建 eas-secret 包装命令，请重试会话')
  const key = Object.keys(env).find(k => k.toLowerCase() === 'path') ?? 'PATH'
  env[key] = env[key] ? `${dir}${path.delimiter}${env[key]}` : dir
  env.EAS_SECRET_TOKEN = issueSecretToken(sessionKey, opts?.groups ? [...opts.groups] : autoInjectGroups())
  return env
}
