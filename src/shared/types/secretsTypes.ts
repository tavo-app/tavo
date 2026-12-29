// ---------- 密钥柜（存 API key，注入终端，但不进对话） ----------
/** 组里的一个变量。**永远不含值** */
export interface SecretVarMeta {
  /** 注入终端时用的环境变量名（OPENAI_API_KEY）。**跨条目也必须唯一**，
   *  因为所有变量最后注入的是同一份 env，重名会互相盖掉 */
  varName: string
  /** 这个变量在**这台机器上**还解得开吗。库被从别的机器同步过来、
   *  或者应用改过 productName（钥匙串桶名会跟着变）时为 false —— UI 得说人话，
   *  不能只甩一句解密失败 */
  readable: boolean
  /**
   * 这一项是**文件型**（SSH 私钥 / .p8 / .pem 这类），不是能直接当环境变量用的字符串。
   *
   * 用法完全不同：文件型走 `eas-secret run`，会解成一个 0600 的临时文件、
   * 把**路径**放进 `<变量名>_PATH`、命令结束就删。
   * 界面必须区分显示 —— 否则用户存了 SSH 私钥会以为能直接 `$SSH_ID_ALIYUN` 用。
   */
  file?: { name: string }
}

/** 一条密钥的元数据。**永远不含值** —— 值只能经 secrets:reveal 单独取，
 *  或者由主进程直接注入 PTY env（那条路根本不经过渲染层）。
 *
 *  一条 = 一组变量：AK/SK、数据库那套 host/user/password 本来就是一个整体，
 *  拆成几条会出现「删了一半」「自动注入只开了一半」这种半残状态。 */
export interface SecretMeta {
  id: string
  /** 人类可读的名字（「阿里云 主账号」） */
  name: string
  note?: string
  /** 这一组里的变量，至少一个 */
  vars: SecretVarMeta[]
  /** 新开的终端自动带上**整组**。关着的密钥要用得手动指定 */
  autoInject: boolean
  createdAt: number
  /** 最后一次被注入进终端的时间，用来看哪些还在用 */
  lastUsedAt?: number
}

/** 存一条时的入参。一行 value 留空 = 沿用 from（默认同名）那个变量的旧密文，
 *  这样改名不会把值弄丢；新加的行必须给 value。 */
export interface SecretSaveInput {
  id?: string
  name: string
  note?: string
  autoInject?: boolean
  vars: { varName: string; value?: string; from?: string }[]
}

/** reveal 的返回。不传 varName 时整组都解出来（「复制成 .env」用） */
export interface SecretReveal {
  ok: boolean
  vars?: { varName: string; value: string }[]
  error?: string
}

// ── 密钥柜加密备份（2026-11-25）──────────────────────────────────────
// 明文只在主进程里；界面拿到的只有计数、组名、备注、状态和一次性展示的「密钥码」。
export type SecretBackupPreview =
  | { ok: true; groups: number; vars: number; files: number; /** 没写备注的组名：新电脑上的 agent 看不到「什么时候用它」 */ noNote: string[] }
  | { ok: false; error: string }

export type SecretBackupExportResult =
  | { ok: true; path: string; groups: number; vars: number; /** 只在导出时返回这一次；界面要让用户立刻抄下来 */ secretKey?: string }
  | { ok: false; canceled?: boolean; error?: string }

export type SecretBackupPick =
  | { ok: true; fileName: string; needsSecretKey: boolean }
  | { ok: false; canceled?: boolean; error?: string }

export interface SecretBackupPlanItem {
  index: number
  name: string
  note?: string
  vars: number
  files: number
  /** new：直接加入；sameName：柜里已有同名组，默认跳过、可选覆盖；blocked：里面有变量名已被别的组占用，没法导入 */
  state: 'new' | 'sameName' | 'blocked'
  blockedBy?: string
}

export type SecretBackupDecrypt =
  | { ok: true; plan: SecretBackupPlanItem[]; from: { app: string; platform: string; exportedAt: number } }
  | { ok: false; error: string }

export type SecretBackupCommit =
  | { ok: true; added: number; overwritten: number; skipped: number; blocked: { name: string; by?: string }[]; status: SecretsStatus }
  | { ok: false; error: string }

export interface SecretsStatus {
  /** 系统加密可用吗（macOS 看 Keychain、Windows 看 app 是否 ready）。false 时不该让用户存东西。
   *  **null = 本会话还没真加解密过，未知**：status 不许为了填这个字段去碰钥匙串
   *  （2026-09-30：那一下在钥匙串锁着/缺失时会弹系统框卡死主线程）。
   *  界面只在 `=== false` 时报不可用、禁用输入；null 照常放行，真操作时主进程会现查并说人话。 */
  available: boolean | null
  /** 设过六位码没有。没设过 = 还没启用这个功能 */
  configured: boolean
  locked: boolean
  /** This OS account has explicitly opted out of the six-digit gate on this device. */
  trustedDevice?: boolean
  count: number
  /** 库是别的 app 名 / 别的平台写的 —— 多半整份都解不开 */
  foreign: boolean
  /** 连续输错太多，还要等多久才能再试（毫秒）。0 = 现在就能试 */
  lockedOutMs: number
}
