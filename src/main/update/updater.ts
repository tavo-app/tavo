import {rolePreviewIdentity} from '../verifyBoot/rolePreviewBootstrap.ts'
import {isIslandLab} from '../verifyBoot/islandLabPolicy.ts'
import { tm } from '../../shared/i18n/current.ts'
// 检查有没有新版本，并把安装包下下来。
//
// **不做自动安装**：那需要 electron-updater 一整套（差分包、latest.yml、签名校验），
// 一旦出错的表现是用户端反复安装失败，而你在自己机器上复现不了。
// 这里只做到「告诉你有新版 + 帮你把包下好打开」，装还是用户自己点一下，
// 出问题最多是下载失败，重试即可。
//
// 数据源是发布脚本写的 latest.json，里面已经有版本号、各平台链接和这一版的更新条目。
//
// **2026-10-11 起清单必须有签名**（旁边的 latest.json.sig，Ed25519，公钥内置）：验签不过 = 当作没有更新，
// 手动检查时把原因报回去。安装包下完必须核对清单里的 sha256，不符就删文件、不打开。规矩与理由见
// updateManifest.ts 文件头与 docs/architecture/03b 的「更新通道必须验签」。
import { guardedHandle } from '../ipcGuard'
import { app, net, shell, BrowserWindow } from 'electron'
import https from 'node:https'
import fs from 'fs'
import path from 'path'
import { getPrefs } from '../prefs'
import { currentLang } from '../i18n'
import type { UpdateInfo, RevokedState } from '../../shared/types'
import { downloadFile, downloadCancelledError, isDownloadCancelled } from './updateDownload.ts'
import {
  UPDATE_PUBLIC_KEYS_B64,
  verifyManifestSignature,
  pickAsset,
  updateRequirement,
  isNewerVersion,
  installerDest,
  verifyDownloadedAsset,
  revokeVerdict,
  type RevokeVerdict,
  type UpdateAsset
} from './updateManifest.ts'
import { saveRevoked, loadRevoked, clearRevoked } from './revokeStore.ts'
import { runManagedTask } from '../runtime/sessionStartup.ts'

// 允许用环境变量指到别处，**只为了能真机验证**：线上的 latest.json 版本总是 ≤ 本地，
// 不换个源就永远走不到「有新版本」那条分支，只能靠读代码猜它对不对。
// 打包版不设这个变量，走的还是官网。
const LATEST_URL = process.env.EAS_UPDATE_URL || 'https://eas.biily.top/download/latest.json'
const SITE = process.env.EAS_UPDATE_SITE || 'https://eas.biily.top'
/** 验签公钥清单（主钥 + 备用钥，见 updateManifest.ts）。**只有未打包（开发 / 验收实例）才允许用环境变量换成测试公钥**，正式包永远用内置的那把。 */
const PUBLIC_KEYS: readonly string[] = !app.isPackaged && process.env.EAS_UPDATE_PUBKEY ? [process.env.EAS_UPDATE_PUBKEY] : UPDATE_PUBLIC_KEYS_B64

/** 启动后隔多久查第一次。不马上查是给启动让路——那会儿正在起 PTY、装 MCP 桥 */
const FIRST_DELAY_MS = 12_000
/** 之后每隔多久查一次。发版没那么频繁，查太勤只是徒增服务器日志 */
const INTERVAL_MS = 6 * 60 * 60 * 1000

let latest: UpdateInfo | null = null
/** 与 latest 配套的已校验资产（文件名、sha256 在这里，不对渲染层暴露） */
let latestAsset: UpdateAsset | null = null
/** latestAsset 来自哪个版本的清单；下载前再核一次它严格更新于本机（作废时防止重装被作废的同一版） */
let latestAssetVersion: string | null = null
let timer: ReturnType<typeof setInterval> | null = null

function fetchViaNode(url: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // **比第一条短**：两条串起来是用户手动点「检查更新」时要干等的总时长。
    // 15+15=30 秒太久 —— 第一条已经等过一轮，第二条只是「换条路再碰一下」
    const req = https.get(url, { timeout: 8_000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume()
        reject(new Error(`服务器返回 ${String(res.statusCode)}`))
        return
      }
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => resolve(Buffer.concat(chunks)))
    })
    req.on('timeout', () => {
      req.destroy(new Error('检查更新超时'))
    })
    req.on('error', reject)
  })
}

/** 拉 latest.json。走 Electron 的 net 而不是 https 模块：它用 Chromium 的网络栈，
 *  会遵循系统代理设置（这台机器上 Clash 是全局接管的，用 https 模块容易莫名卡住）。
 *
 *  **失败了再用 Node 的 https 试一次**（见 fetchViaNode）。 */
function fetchBytes(url: string): Promise<Buffer> {
  return fetchViaElectron(url).catch(async (e: unknown) => {
    const first = e instanceof Error ? e.message : String(e)
    try {
      const j = await fetchViaNode(url)
      console.log(`[updater] Chromium 那套失败（${first}），Node 这套成功`)
      return j
    } catch (e2) {
      // **两条都带出去。** 只报第一条的话，`net::ERR_FAILED` 这种
      // 什么都没说的错误会成为唯一线索，下次还是查不动
      const second = e2 instanceof Error ? e2.message : String(e2)
      throw new Error(`${first}；换一条网络栈重试也失败：${second}`)
    }
  })
}

function fetchViaElectron(url: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, cache: 'no-cache' })
    const chunks: Buffer[] = []
    const kill = setTimeout(() => {
      req.abort()
      reject(new Error('检查更新超时'))
    }, 15_000)
    req.on('response', (res) => {
      if (res.statusCode !== 200) {
        clearTimeout(kill)
        res.on('data', () => {})
        reject(new Error(`服务器返回 ${res.statusCode}`))
        return
      }
      res.on('data', (c) => chunks.push(Buffer.from(c)))
      res.on('end', () => {
        clearTimeout(kill)
        resolve(Buffer.concat(chunks))
      })
    })
    req.on('error', (e) => {
      clearTimeout(kill)
      reject(e)
    })
    req.end()
  })
}

/** 拉清单 + 签名并验签，返回解析后的清单（连同原文与签名——作废存档要原样落盘、下次启动重新验签）。
 *  验签不过、签名缺失都抛带原因的错（自动检查会咽下，手动检查会报给用户）。 */
async function fetchSignedManifest(): Promise<{ manifest: Record<string, unknown>; body: Buffer; sig: string }> {
  const body = await fetchBytes(LATEST_URL)
  let sig: string
  try {
    sig = (await fetchBytes(LATEST_URL + '.sig')).toString('utf8')
  } catch {
    throw new Error(tm('settings.update.sigMissing'))
  }
  if (!verifyManifestSignature(body, sig, PUBLIC_KEYS)) throw new Error(tm('settings.update.sigInvalid'))
  try {
    return { manifest: JSON.parse(body.toString('utf8')) as Record<string, unknown>, body, sig }
  } catch {
    throw new Error('latest.json 不是合法 JSON')
  }
}

/** 把当前状态推给所有窗口。**latest 为 null 也要推** ——
 *  用户关掉「自动检查」时要靠这一下把标题栏上那个提示收回去，
 *  只在有更新时推的话，开关关了红点还挂着，等于没关。 */
function notifyRenderer(): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('update:available', latest)
  }
}

/** 从验过签的清单里挑本机平台的资产（checkForUpdate 与作废两处共用，参数不变） */
function pickAssetFor(j: Record<string, unknown>): UpdateAsset | null {
  return pickAsset(j, process.platform, process.arch, SITE, {
    allowLoopbackHttp: !app.isPackaged,
    // 验收用：未打包实例可用环境变量指定镜像域名（本机假 CDN），正式包永远用写死的受信域名
    mirrorHosts: !app.isPackaged && process.env.EAS_UPDATE_MIRROR_HOSTS ? process.env.EAS_UPDATE_MIRROR_HOSTS.split(',') : undefined
  })
}

/** 版本作废（2026-10-22）。未打包构建默认不挡（开发调试），验收用 EAS_VERIFY_REVOKE=1 打开 */
const REVOKE_ENABLED = app.isPackaged || process.env.EAS_VERIFY_REVOKE === '1'
const revokeDir = (): string => path.join(app.getPath('userData'), 'update-revoked')
let revoked: RevokedState | null = null
/** schedule() 会被 update:reschedule 反复调用；启动即判只跑第一次 */
let revokeStarted = false

function toState(v: Extract<RevokeVerdict, { revoked: true }>, mode: RevokedState['mode']): RevokedState {
  const lang = currentLang() === 'en' ? 'en' : 'zh'
  const message = v.message?.[lang] ?? v.message?.zh ?? v.message?.en
  return { mode, reason: v.reason, latest: v.latest, ...(message ? { message } : {}), downloadable: !!latestAsset }
}

/** 推作废状态给所有窗口；null = 作废已解除，界面要收回 */
function pushRevoked(): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('update:revoked', revoked)
}

/** 每拿到一份验过签的清单都调（v 必须是对这份清单 revokeVerdict 的结果）：判作废就存档 + 推状态；不作废就删存档（作废被撤销 / 已更新）。
 *  startup=true 是启动那一次（含读存档）→ block；运行中首次发现 → notice（下次启动凭存档变 block） */
function applyVerdict(v: RevokeVerdict, j: Record<string, unknown>, body: Buffer, sig: string, startup: boolean): void {
  if (!REVOKE_ENABLED || isIslandLab(app.getName())) return
  if (!v.revoked) {
    clearRevoked(revokeDir())
    // 运行中的提示可以收回；已经挡住的（block）要等下次启动凭联网清单解除
    if (revoked?.mode === 'notice') { revoked = null; pushRevoked() }
    return
  }
  setRevokeAsset(j)
  saveRevoked(revokeDir(), body, sig)
  const mode: RevokedState['mode'] = startup || revoked?.mode === 'block' ? 'block' : 'notice'
  // 形态没变但原因 / 最新版 / 能否下载变了也要刷新；完全一样才跳过
  const next = toState(v, mode)
  if (revoked && JSON.stringify(revoked) === JSON.stringify(next)) return
  revoked = next
  pushRevoked()
}

/** 作废路径统一的资产规则（R5）：只有清单版本**严格更新**于本机时才备下载资产；
 *  同版本 / 更旧（被作废的就是最新那版）一律不可下载 → downloadable=false，界面只给官网。
 *  否则拦截层会把被作废的同一个包再装一遍，死循环。pickAsset 本身不看版本，所以这里必须先判。 */
function setRevokeAsset(j: Record<string, unknown>): void {
  const ver = typeof j.version === 'string' ? j.version : null
  if (ver && isNewerVersion(ver, app.getVersion())) {
    latestAsset = pickAssetFor(j)
    latestAssetVersion = latestAsset ? ver : null
  } else {
    latestAsset = null
    latestAssetVersion = null
  }
}

/** 启动那次联网结果多晚到算「已经在干活了」（R9）：超过它、且启动时没有存档，就按运行中发现处理（notice），存档照写、下次启动挡 */
const STARTUP_LATE_MS = 5_000

/** 启动那一次：先读存档（断网也挡），再联网取一次最新清单（撤销作废要靠它解除）。不管自动检查开关 */
async function checkRevocation(): Promise<void> {
  if (!REVOKE_ENABLED || isIslandLab(app.getName())) return
  const startedAt = Date.now()
  // loadRevoked 会重新验签，验不过就删存档返回 null
  const saved = loadRevoked(revokeDir(), PUBLIC_KEYS)
  if (saved) {
    const v = revokeVerdict(app.getVersion(), saved.manifest)
    if (v.revoked) { setRevokeAsset(saved.manifest); revoked = toState(v, 'block'); pushRevoked() }
    else clearRevoked(revokeDir())
  }
  try {
    const { manifest, body, sig } = await fetchSignedManifest()
    const v = revokeVerdict(app.getVersion(), manifest)
    if (!v.revoked && revoked?.mode === 'block') {
      // 联网拿到的清单说已经不作废了（你撤销了作废）：解除
      clearRevoked(revokeDir())
      revoked = null
      pushRevoked()
      return
    }
    // R9：没有存档、联网结果又晚到 >5 秒——用户多半已经开始干活，不在半路整窗挡住，按 notice 处理（存档照写，下次启动挡）
    const late = !saved && Date.now() - startedAt > STARTUP_LATE_MS
    applyVerdict(v, manifest, body, sig, !late)
  } catch {
    /* 断网 / 验签失败：按存档（有就挡、没有就不挡），不因拿不到清单挡人 */
  }
}

/** 自动检查关着时的轮询：只判作废，不更新 latest、不推新版提示 */
async function checkRevocationOnly(): Promise<void> {
  try {
    const { manifest, body, sig } = await fetchSignedManifest()
    applyVerdict(revokeVerdict(app.getVersion(), manifest), manifest, body, sig, false)
  } catch {
    /* 不挡 */
  }
}

/** 查一次。manual=true 是用户自己点的——那种情况要把失败原样报回去；
 *  自动检查失败一律咽下：网络不通时天天弹错误框只会让人烦。 */
export async function checkForUpdate(manual = false): Promise<UpdateInfo | null> {
  if (isIslandLab(app.getName()) || rolePreviewIdentity(app.getName(),app.isPackaged)) return null
  try {
    const { manifest: j, body, sig } = await fetchSignedManifest()
    // 作废判定与「有没有新版」解耦：同版本被作废时也要判（运行中发现 → notice）
    applyVerdict(revokeVerdict(app.getVersion(), j), j, body, sig, false)
    const v = typeof j.version === 'string' ? j.version : null
    if (!v || !isNewerVersion(v, app.getVersion())) {
      latest = null
      // 被作废时保留 applyVerdict 备好的资产（只在清单版本更新时才有，见 setRevokeAsset）
      if (!revoked) { latestAsset = null; latestAssetVersion = null }
      notifyRenderer()
      return null
    }
    const asset = pickAssetFor(j)
    const req = updateRequirement(app.getVersion(), j)
    const strings = (x: unknown): string[] =>
      Array.isArray(x) ? (x as unknown[]).filter((n): n is string => typeof n === 'string') : []
    // 英文界面用 notesEn（来自 CHANGELOG.en.md）；那一版还没译时它是空数组，退回中文条目
    const notesEn = currentLang() === 'en' ? strings(j.notesEn) : []
    latest = {
      version: v,
      notes: notesEn.length ? notesEn : strings(j.notes),
      url: asset?.url ?? null,
      published: typeof j.published === 'string' ? j.published : undefined,
      ...(req.required ? { required: true as const, requiredReason: req.reason } : {})
    }
    latestAsset = asset
    latestAssetVersion = asset ? v : null
    notifyRenderer()
    return latest
  } catch (e) {
    if (manual) throw e
    return null
  }
}

/** 安装包下载：实现在 updateDownload.ts（零 electron、可取消）；这里只注入 electron.net 与目标路径。 */
let downloadSeq = 0
export function registerUpdaterHandlers(): void {
  // 渲染层问「现在有没有已知的新版本」——窗口重载后要能拿回状态
  guardedHandle('update:known', () => latest)
  // 作废状态（窗口重载后拦截层要能拿回来）
  guardedHandle('update:revokedState', () => revoked)
  // 拦截层的「退出」：只在确实被挡住时才放行，别的页面调不动它
  guardedHandle('update:quit', () => { if (revoked?.mode === 'block') app.quit() })

  guardedHandle('update:check', async (): Promise<{ ok: boolean; info?: UpdateInfo | null; error?: string; lab?: boolean }> => {
    if (isIslandLab(app.getName()) || rolePreviewIdentity(app.getName(),app.isPackaged)) return { ok: true, info: null, lab: true }
    try {
      return { ok: true, info: await checkForUpdate(true) }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  guardedHandle('update:download', async (e): Promise<{ ok: boolean; path?: string; error?: string }> => {
    if (isIslandLab(app.getName()) || rolePreviewIdentity(app.getName(),app.isPackaged)) return {ok:false,error:tm('settings.update.labDisabled')}
    // 下载的一切（地址、文件名、sha256）只认验过签名的清单里挑出来的资产，渲染层传不进任何东西
    // 作废场景下 latest 可能是 null（没有更新的版本），资产由作废判定备好
    // 再核一次资产所属的清单版本严格更新于本机：绝不让拦截层下回被作废的同一个包（R5）
    const assetNewer = !!latestAssetVersion && isNewerVersion(latestAssetVersion, app.getVersion())
    if (!latestAsset || !assetNewer || (!latest?.url && !revoked)) return { ok: false, error: tm('settings.update.noAsset') }
    const wc = e.sender
    const asset = latestAsset
    // 验收用：未打包实例可把下载目录指到临时目录，并且不去「打开」下好的包（避免在真机上弹安装器）
    const verifyDir = !app.isPackaged ? process.env.EAS_UPDATE_DOWNLOAD_DIR : undefined
    const dest = installerDest(verifyDir || app.getPath('downloads'), asset.name)
    const downloadOnce = (url: string): Promise<string> =>
      runManagedTask<string>({
        id: 'update-download:' + (++downloadSeq), windowId: wc.id, name: tm('errCore.rt.updateDownload'), projectId: null, immediate: true,
        cost: { cpu: 3, memoryBytes: 64 * 1024 ** 2 },
        start: async signal => {
          const done = downloadFile({
            url, dest, signal,
            request: u => net.request({ url: u, cache: 'no-cache' }) as unknown as import('./updateDownload.ts').DownloadRequest,
            onProgress: (got, total) => { if (!wc.isDestroyed()) wc.send('update:progress', { got, total }) }
          })
          return { result: done, completed: done.then(() => {}, () => {}) }
        }
      }).catch(err => {
        if (err instanceof Error && err.message === 'wait timeout') throw new Error(tm('settings.update.queueTimeout'))
        // 取消带哨兵标记（下面 catch 用 isDownloadCancelled 判），文案按界面语言翻；不拿译文做比较
        if (err instanceof Error && err.message === 'cancelled') throw downloadCancelledError()
        throw err
      })
    try {
      // 候选地址：CDN 镜像优先（清单里带了且通过校验才有），主地址兜底。镜像下载失败、被截断或 sha256 不符都退回主地址；
      // 用户取消不退回（那是用户的决定）。sha256 对两处是同一条（清单已签名），所以镜像再不可信也换不进别的包。
      const candidates = [asset.mirrorUrl, asset.url].filter((u): u is string => !!u)
      let p = ''
      for (let i = 0; i < candidates.length; i++) {
        const url = candidates[i]
        try {
          p = await downloadOnce(url)
          // 下完先核对清单里的 sha256：不符就删文件、不打开（verifyDownloadedAsset 里已删）
          await verifyDownloadedAsset(p, asset.sha256).catch((err) => {
            throw err instanceof Error && err.message === 'sha256-mismatch' ? new Error(tm('settings.update.hashMismatch')) : err
          })
          break
        } catch (err) {
          const cancelled = isDownloadCancelled(err)
          if (cancelled || i === candidates.length - 1) throw err
          console.warn('[updater] 镜像下载失败，改用主地址：', err instanceof Error ? err.message : err)
        }
      }
      if (!verifyDir) await shell.openPath(p)
      return { ok: true, path: p }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  // 用户在设置里关掉自动检查 → 立刻停掉轮询，不用等重启
  guardedHandle('update:reschedule', () => {
    schedule()
    return true
  })
}

/** 首启确认之前不排任何定时器（首启 C 期任务 6）：index.ts 启动时 `schedule({ firstCheck: 有没有版本号 })`，
 *  没确认的在确认那一下再 `schedule({ firstCheck: true })`。`update:reschedule` 不带参数，沿用上一次的判定 */
let armed = false

/** 按当前开关决定要不要轮询。关掉时把已知的新版本也清掉——
 *  否则界面上会一直挂着一个「有更新」的红点，而用户明确说了不想被打扰。 */
export function schedule(o?: { firstCheck: boolean }): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  // 版本作废：启动即判，不管自动检查开关（开关只管「推不推新版提示」）；只在第一次调用时跑。
  // **不等首启确认**（设计稿 4.1：latest.json 停用检查留着，隐私页写明）
  if (!revokeStarted) {
    revokeStarted = true
    void checkRevocation()
  }
  // 首启确认之前：12 秒首查与 6 小时轮询（含开关关着时的作废轮询）一样都不排
  if (o) armed = o.firstCheck
  if (!armed) return
  if (isIslandLab(app.getName()) || rolePreviewIdentity(app.getName(),app.isPackaged) || !getPrefs().autoUpdateCheck) {
    latest = null
    // 被作废时资产留着（拦截层下载要用）
    if (!revoked) { latestAsset = null; latestAssetVersion = null }
    notifyRenderer()
    // 开关关着仍保留 6 小时作废轮询（只判作废、不推新版）；Island Lab 不接更新渠道、作废没开（未打包且没设验收开关）都不轮询
    if (REVOKE_ENABLED && !isIslandLab(app.getName())) timer = setInterval(() => void checkRevocationOnly(), INTERVAL_MS)
    return
  }
  setTimeout(() => void checkForUpdate(), FIRST_DELAY_MS)
  timer = setInterval(() => void checkForUpdate(), INTERVAL_MS)
}
