// src/main/attachments/credentials.ts
// 「渲染层传路径进来读内容」的通道一律要拒读凭证（03b「渲染层爆炸半径收口」）。
// 复用 fsReadGuard 的两条规则（不是 fs.ts 里的 refuseSensitiveRead 闭包——它不能 import），再加：
//  · 私钥内容：文件前 64KB 里**任意位置**出现 PEM 私钥（头 ＋ 一段 base64 正文）/ PuTTY 私钥 / age 私钥，BOM、UTF-16、证书在前私钥在后、
//    JSON 里内嵌的 PEM（GCP 服务账号）都算；光有头没有正文的文档例子不算（不然讲密钥格式的 README 也发不出去）
//  · 二进制私钥容器按扩展名：.p12 .pfx .jks .keystore .ppk .kdbx .keychain-db
//  · 备份出来的凭证目录：路径里任何一段是 .ssh / .aws / .gnupg / .kube / .password-store
//  · 应用自己的数据目录（userData，由调用方传 denyRoots）：里面有手机配对的 TLS 私钥、令牌、Cookie
// 零 electron：homes / platform / denyRoots 由调用方传入。
import path from 'node:path'
import { sensitiveFileLocation, sensitiveLocation, within, type Platform } from '../fileAccess/fsReadGuard.ts'

export type RefuseReason = 'credential-dir' | 'credential-file' | 'private-key' | 'app-data'

/** PEM 私钥：`-----BEGIN [RSA |EC |OPENSSH |ENCRYPTED |…]PRIVATE KEY[ BLOCK]-----` 后面跟着 ≥60 个 base64 / 头字段字符
 *  （允许反斜杠——JSON 字符串里换行是 `\n`；`[\\r\\n]*` 跳过头后的换行）。 */
const PEM_PRIVATE = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\r\n\\]*[A-Za-z0-9+/=:,\\\s-]{60,}/
const PUTTY_PRIVATE = /PuTTY-User-Key-File-\d+:[\s\S]{0,600}Private-Lines:/
const AGE_PRIVATE = /AGE-SECRET-KEY-1[A-Z0-9]{40,}/
const SCAN_BYTES = 64 * 1024

/** 文件前 64KB 里有没有私钥。Windows 的 PowerShell 重定向会产出 UTF-16LE，所以两种解码都看 */
export function looksLikePrivateKey(head: Uint8Array): boolean {
  const chunk = head.subarray(0, SCAN_BYTES)
  const test = (s: string): boolean => PEM_PRIVATE.test(s) || PUTTY_PRIVATE.test(s) || AGE_PRIVATE.test(s)
  if (test(new TextDecoder('latin1').decode(chunk))) return true
  let zeros = 0
  for (let i = 1; i < Math.min(chunk.length, 400); i += 2) if (chunk[i] === 0) zeros++
  return zeros > 40 && test(new TextDecoder('utf-16le').decode(chunk))
}

const REFUSED_EXT = new Set(['p12', 'pfx', 'jks', 'keystore', 'ppk', 'kdbx', 'keychain-db'])
const CREDENTIAL_SEGMENTS = new Set(['.ssh', '.aws', '.gnupg', '.kube', '.password-store'])

/** `realPath` 必须已经 realpath 过（软链指向 ~/.ssh/id_rsa 也要算）；`head` 是文件头（没有就不判私钥内容）。
 *  命中返回原因，调用方把它翻成界面文案；放行返回 null */
export function refuseReason(
  realPath: string,
  head: Uint8Array | null,
  ctx: { homes: readonly string[]; platform: Platform; denyRoots?: readonly string[] }
): RefuseReason | null {
  const ext = path.extname(realPath).slice(1).toLowerCase()
  if (REFUSED_EXT.has(ext)) return 'private-key'
  for (const root of ctx.denyRoots ?? []) if (root && within(realPath, root, ctx.platform)) return 'app-data'
  if (sensitiveLocation(realPath, ctx.homes, ctx.platform)) return 'credential-dir'
  if (sensitiveFileLocation(realPath, ctx.homes, ctx.platform)) return 'credential-file'
  if (realPath.split(/[\\/]/).some((seg) => CREDENTIAL_SEGMENTS.has(seg.toLowerCase()))) return 'credential-dir'
  if (head && looksLikePrivateKey(head)) return 'private-key'
  return null
}

/** 文件名像 .env / 私钥 / 凭证，但没到拒收的程度：芯片变黄，写「发给 AI 前确认」 */
const SENSITIVE_NAME = /^(?:\.env(?:\..*)?|.*\.(?:pem|key)|credentials(?:\..*)?|secrets?(?:\..*)?|id_(?:rsa|dsa|ecdsa|ed25519)|\.npmrc|\.pypirc|\.netrc|\.git-credentials)$/iu
export function sensitiveNameHint(name: string): boolean {
  return SENSITIVE_NAME.test(name)
}

/** 私钥文件常见的带后缀写法（id_rsa.bak、id_ed25519.old…）；sensitiveNameHint 只认不带后缀的 */
export const KEY_STEM = /^id_(?:rsa|dsa|ecdsa|ed25519)(?:[._-].*)?$/iu
/** sensitiveNameHint 没收、但在项目里通常就装着密钥的几种：`prod.env` / `.env-local` / `.env~` / `.envrc` / `.dev.vars`、苹果的 `.p8` 私钥、
 *  云服务账号与 OAuth 客户端的默认文件名、Terraform 变量与状态、kubeconfig、数据库 / 网站密码文件、私钥的备份 */
const PROJECT_SECRET = /^(?:.+\.env|\.env[-_~].*|\.envrc|\.dev\.vars(?:\..+)?|.+\.p8|.*service[-_]?account.*\.json|.*firebase[-_]adminsdk.*\.json|client[-_]secrets?.*\.json|.+\.tfvars(?:\.json)?|.+\.tfstate(?:\.backup)?|kubeconfig|\.pgpass|\.htpasswd|\.secrets(?:\.[^.]+)?|.+[-_.]credentials\.json|.+\.(?:pem|key|p8|p12|pfx)(?:~|\.(?:bak|old|orig)))$/iu
/** 名字像、但按惯例不装密钥的：给人照着填的模板（`.env.example` / `example.env` / `secrets.example.yaml`）、公钥 */
const NOT_SECRET = /^(?:\.env(?:[._-].+)?[._-](?:example|sample|template|dist|schema|defaults?)|(?:example|sample|template)\.env|(?:credentials|secrets?)(?:\.[^.]+)?\.(?:example|sample|template)(?:\.[^.]+)?|.+\.pub)$/iu
/** 按文件夹放密钥的两种习惯：`secrets/db_password.txt`（只看直接上一层，源码与文档不算）、cookiecutter-django 的 `.envs/` */
const SECRET_DIR = /^\.?secrets$/iu, ENVS_DIR = /[\\/]\.envs[\\/]/iu
/** 这两种文件夹里照例不装密钥的（代码目录也有叫 `secrets` 的） */
const DIR_PLAIN = /^(?:package(?:-lock)?\.json|tsconfig.*\.json|\.git(?:ignore|keep|attributes)|(?:readme|license)(?:\..+)?)$/iu
/** 叫 `secrets.ts` / `credentials.md` 的是源码和文档，不是凭证（agent 读代码时天天碰到） */
const SECRET_WORD = /^(?:credentials|secrets?)\./iu
const SOURCE_EXT = new Set(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'py', 'go', 'rs', 'rb', 'php', 'java', 'kt', 'swift', 'c', 'cc', 'cpp', 'h', 'hpp', 'm', 'cs', 'css', 'scss', 'html', 'htm', 'md', 'mdx', 'rst'])

/** 项目里的这个文件像不像装着密钥（新 agent 来请示读它时先问用户，`agentChat/acp/approvalPolicy.ts`）。只看路径、不读内容。
 *  名单复用上面两条（`refuseReason` 的私钥容器扩展名与凭证目录段、`sensitiveNameHint` 的文件名），再收几种、放几种，见上面几个常量。
 *  先 NFKC：同 `localPage.ts` 的 `netSecretFile`，`id_rſa`（U+017F）在 APFS 上就是 id_rsa */
export function projectSecretFile(rawFile: string, platform: Platform): boolean {
  const p = platform === 'win32' ? path.win32 : path.posix
  const file = rawFile.normalize('NFKC')
  if (refuseReason(file, null, { homes: [], platform })) return true
  const name = p.basename(file)
  if (NOT_SECRET.test(name)) return false
  const source = SOURCE_EXT.has(p.extname(name).slice(1).toLowerCase())
  if (SECRET_WORD.test(name) && source) return false
  return sensitiveNameHint(name) || KEY_STEM.test(name) || PROJECT_SECRET.test(name) ||
    (!source && !DIR_PLAIN.test(name) && (ENVS_DIR.test(file) || SECRET_DIR.test(p.basename(p.dirname(file)))))
}
