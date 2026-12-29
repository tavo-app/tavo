// 通用启动器的子进程基础环境（ACP 通用化 P2a 任务 12a，M7）。
//
// 起第三方 ACP agent 时，子进程环境从探测用的那份 `PROBE_ENV`（`probeEnv.ts`：进程环境 + 补全过的 PATH）起步，但不能原样给：
// 里面有 Eas-Term 自己的门票（`EAS_*`：本机 MCP 桥、密钥柜），也可能有用户 shell 里设的别家的 key（`OPENAI_API_KEY`、`GITHUB_TOKEN` …）。
// 一个只该用 A 家账号的 agent 拿到 B 家的 key，等于我们替用户把 key 交了出去。所以这里**按名字把凭证类整类减掉**，
// 声明里点名透传的（`envPassthrough`）才从 `PROBE_ENV` 放回 —— TAVO 不收 key，要用 key 就在声明里写明是哪一个变量。
//
// 留着的（擦掉它们，走代理的用户整个连不上、ssh / git 取不到凭证，还不报错）：代理（HTTP_PROXY / HTTPS_PROXY / ALL_PROXY / NO_PROXY，大小写）、
// SSH_AUTH_SOCK、GIT_*（含 GIT_ASKPASS / SSH_ASKPASS：那是取密码程序的路径、不是密码）、证书（SSL_CERT_FILE、NODE_EXTRA_CA_CERTS）、TMPDIR、
// 工具链变量（JAVA_HOME、GOPATH、NVM_DIR …）、PATH / HOME / LANG / TERM / USER / SHELL，以及用户自己的 XDG_*：
// `none` 隔离下 agent 本来就该读用户的配置；`xdg` / `home-ok` 隔离由启动器在这份基础环境**之后**覆盖。
//
// 永远不给（声明了也不放回）：
//   · `EAS_*`（`isEasEnvName`）：Eas-Term 自己的门票，omp 那边 `SCRUB_KEYS` 里的六个 EAS_ 变量都在其内；
//   · 能往子进程里注入代码的变量（`isInjectionEnvName`：NODE_OPTIONS、DYLD_*、LD_* 等）：任务说明没写死，这里定的 ——
//     基础环境里留着它们，等于让用户 shell 里设的 `NODE_OPTIONS=--require …` 被每一家 node 型 agent 加载。声明校验是同一口径
//     （`shared/acpAgentDecl.ts`），这里是第二道，防的是手改 / 旧数据绕过校验。
//
// 值里夹带的凭证（最终评审 B 的 Minor 6，折中）：名字像地址（`*_URL` / `*_URI` / `*_DSN` / `DATABASE_*`）且值里带账号段
// （`postgres://app:pw@…`、`https://token@…`）的整条去掉；`GIT_CONFIG_PARAMETERS` / `GIT_CONFIG_COUNT` / `GIT_CONFIG_KEY_<n>` /
// `GIT_CONFIG_VALUE_<n>` 按名字去掉（能装 `http.extraheader=Authorization: …`）。上面说的 `GIT_*` 照留指的是其余那些；
// `GIT_SSH_COMMAND` 归注入类（`isInjectionEnvName`）也去掉。代理变量哪怕带 `user:pass@` 也照留。这几样声明透传的仍可放回。
// 局限：别的名字的值里夹带的凭证照样看不见。
//
// 纯函数：只吃参数、不读 `process.env`（调用方传 `PROBE_ENV`）、不 import electron；通用层不 import `omp/*`。
import { isEasEnvName, isInjectionEnvName } from '../../../shared/acpAgentDecl.ts'

/** 名字像「地址」的变量（大小写都算）。代理变量（`*_PROXY`）不在其内，照留 */
const URL_LIKE_NAME_RE = /(?:_URL|_URI|_DSN)$|^DATABASE_/i
/** 值是带账号段的地址：`协议://用户@` 或 `协议://用户:密码@`（用户可以为空，如 `redis://:密码@`）。比 `用户:密码` 宽：只带令牌的 `https://ghp_x@github.com` 也算。
 *  协议名里可以带冒号（`jdbc:postgresql://u:p@h`、`jdbc:oracle:thin://…`，W2 复核） */
const URL_USERINFO_RE = /^[a-z][a-z0-9+.:-]*:\/\/[^/\s@]*@/i
/** git 用环境变量传的配置：能装认证头，而 `GIT_CONFIG_VALUE_<n>` 不命中任何凭证形状，所以按名字整类去掉 */
const GIT_CONFIG_ENV_RE = /^GIT_CONFIG_(?:PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/i

/** 值里可能夹着凭证、要整条去掉的：GIT_CONFIG_* 按名字；地址类按「名字 + 值里有账号段」 */
function carriesCredentialValue(name: string, value: string): boolean {
  return GIT_CONFIG_ENV_RE.test(name) || (URL_LIKE_NAME_RE.test(name) && URL_USERINFO_RE.test(value.trim()))
}

/** 合法的环境变量名（与声明校验同口径）：透传名单里不合格的名字直接略过 */
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * 任务说明点名的各家变量（比较时名字转大写）。其中每一个也满足下面的形状规则，单列是为了「点了名的一个都漏不掉」：
 * 形状规则以后哪怕收窄，这些也不会被放回去（`baseEnv.test.ts` 逐个钉着）。
 */
const KNOWN_CREDENTIAL_NAMES: ReadonlySet<string> = new Set([
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'KIRO_API_KEY',
  'MOONSHOT_API_KEY',
  'DASHSCOPE_API_KEY',
  'MISTRAL_API_KEY',
  'FACTORY_API_KEY'
])

/**
 * 凭证的名字形状（大小写都算）。任务说明的几条：`*_API_KEY`、`*_TOKEN`、含 `_SECRET`、`*_PASSWORD`、`AWS_*`；
 * 在此之上补了几个同类的自然写法：不带下划线的 `APIKEY` / `PGPASSWORD`、`PASSWD` / `PASSPHRASE`、`PRIVATE_KEY`、`ACCESS_KEY`、
 * `*_CREDENTIALS`、词首的 `SECRET_…`；12a 复核再补三条：带下划线结尾的 `*_AUTH`（`npm_config__auth`、`REDISCLI_AUTH`）与 `*_KEY`
 * （`OPENAI_KEY`、`SSH_KEY`）、1Password CLI 的会话变量 `OP_SESSION_<账号>`。宁可多擦：擦多了 agent 会明说缺哪个变量、
 * 在声明里加一行透传就行，漏擦是静默把 key 交出去。
 * 刻意不做「名字里出现 AUTH / KEY / PASS」这种单词级匹配，只认**结尾**是 `_AUTH` / `_KEY` 的：`SSH_AUTH_SOCK`、`GIT_AUTHOR_NAME`、
 * `GIT_ASKPASS`、`LESSKEY`、`MONKEY`、`SSH_KEY_PATH` 要留着。
 */
const CREDENTIAL_SHAPE_RE = /(?:API_?KEY|TOKEN|PASSWORD|PASSWD|PASSPHRASE|PRIVATE_KEY|CREDENTIALS?)$|_(?:AUTH|KEY)$|(?:^|_)(?:SECRET|ACCESS_KEY)|^(?:AWS_|OP_SESSION_)/i

/**
 * 是不是凭证类的名字（大小写都算）：`EAS_` 开头、点名的各家变量、或名字形状像 key / token / secret / password / AWS 全家（含不是密钥的
 * `AWS_REGION`：整个 `AWS_` 前缀都按凭证处理，要用就在声明里透传）。能往进程里注入代码的变量不算凭证，由 `acpBaseEnv` 另外拦。
 */
export function isCredentialName(name: string): boolean {
  return isEasEnvName(name) || KNOWN_CREDENTIAL_NAMES.has(name.toUpperCase()) || CREDENTIAL_SHAPE_RE.test(name)
}

/**
 * 通用启动器的基础环境：`probeEnv` 去掉凭证类与注入类名字，再把 `passthrough`（声明的 `envPassthrough`）点名的变量从 `probeEnv` 放回。
 * 值不是字符串的丢掉（`undefined` 等）；透传名单里不合法的名字、不是字符串的项、`probeEnv` 里没有的名字都略过，不编空值；
 * 名字按**原样**匹配（POSIX 的环境变量区分大小写：`HTTPS_PROXY` 与 `https_proxy` 是两个变量，要哪个声明哪个）。
 * `EAS_*` 与注入类名字声明了也不放回。返回新对象，不改入参。
 */
export function acpBaseEnv(probeEnv: NodeJS.ProcessEnv, passthrough: readonly string[]): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(probeEnv)) {
    if (typeof value !== 'string' || isCredentialName(name) || isInjectionEnvName(name) || carriesCredentialValue(name, value)) continue
    env[name] = value
  }
  for (const name of passthrough) {
    if (typeof name !== 'string' || !ENV_NAME_RE.test(name) || isEasEnvName(name) || isInjectionEnvName(name)) continue
    // 自有属性才算：`constructor` / `toString` 这类继承来的名字不是环境变量
    if (!Object.hasOwn(probeEnv, name)) continue
    const value = probeEnv[name]
    if (typeof value === 'string') env[name] = value
  }
  return env
}
