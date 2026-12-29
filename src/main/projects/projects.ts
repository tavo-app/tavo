import { guardedHandle } from '../ipcGuard'
import { registerProjectBotHandlers } from '../projectBot/native'
import { sharedServices } from '../runtime/sharedServices.ts'
import { app, dialog, BrowserWindow } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { promisify } from 'util'
import type { Project, ProjectStatus } from '../../shared/types'
import { planRename } from './projectPaths'
import { readBases, wikiPath } from '../wiki/paths'
import { folderVerdict, withLazyProjectRoots, type FolderBlockReason, type FolderGuardCtx } from '../fileAccess/projectFolderGuard.ts'
import { hostHomes, tempRootsOf, toolDirsOf } from '../fileAccess/wideRoots.ts'
import { realResolve } from '../fileAccess/fsGuard'
import type { RelocateResult, RenameFolderResult, StarterResult } from '../../shared/types'
import { ensureStarterDir, registerStarter } from './starterProject.ts'
import { PRODUCT_HOME_DIR_NAMES, productHomeDirName } from '../productHome.ts'
import { builtinRootOk } from './builtinRoot.ts'
import { projectsBase } from '../verifyBoot/verifyEnv.ts'
import { getPrefs } from '../prefs'
import { setProjectsSource } from '../git/mergeTools'
import { t } from '../i18n.ts'
import { assignSpace } from './projectSpaces.ts'
import { clampName } from '../../shared/names.ts'
import { missingProjectIdsAsync, planRelocate, withPastPath, withoutBuiltin } from './projectHealth.ts'
import { createProjectsStore } from './projectsStore.ts'
import { rootsChanged } from './rootsChanged.ts'

const isDirAsync = (p: string): Promise<boolean> =>
  fs.promises.stat(p).then((st) => st.isDirectory(), () => false)

/** builtin 条目（起步项目）的身份还对不对：异步 realpath ＋ stat，判据是 builtinRoot.builtinRootOk（与 fsGuard 同一份） */
//  与 fsGuard.realResolve 同口径：Windows 走 native（8.3 短名归一），其余走 JS 版
const realpathP: (p: string) => Promise<string> = process.platform === 'win32' ? promisify(fs.realpath.native) : promisify(fs.realpath)
const sameIdentityAsync = async (p: Project): Promise<boolean> => {
  try {
    const real = await realpathP(p.path)
    const st = await fs.promises.stat(p.path, { bigint: true })
    return builtinRootOk(p, { real: () => real, stat: () => st })
  } catch {
    return false
  }
}

/** 正在进行的 projects:checkPaths（并发调用共用一次） */
let checking: Promise<string[]> | null = null

/** 选目录框的固定选项（addViaDialog 多选，pickForFrame / relocate 单选，其余一致） */
const pickDirOptions = (multi: boolean): Electron.OpenDialogOptions => ({
  title: t('dialogs.projects.pickTitle'),
  buttonLabel: t('dialogs.projects.pickBtn'),
  properties: multi ? ['openDirectory', 'createDirectory', 'multiSelections'] : ['openDirectory', 'createDirectory']
})

/** 一个新登记项目的记录（两处登记入口共用） */
const makeProject = (dirPath: string, spaceId?: string): Project => ({
  id: crypto.randomUUID(),
  name: path.basename(dirPath),
  path: dirPath,
  addedAt: Date.now(),
  ...(typeof spaceId === 'string' && spaceId ? { spaceId } : {})
})

const storeFile = (): string => path.join(app.getPath('userData'), 'projects.json')

/** projects.json 只经这一份读写：原子写、读不懂先复制留底、读不到就不覆盖（规矩与理由在 projectsStore.ts 文件头） */
const store = createProjectsStore({ file: storeFile, unreadableMessage: () => t('dialogs.projects.unreadable') })

/** 坏了 / 读不到都回空表（同以前）；读不到或没留住底时，紧接着的 saveProjects 会抛错、不写盘 */
export function loadProjects(): Project[] {
  return store.load()
}

function saveProjects(list: Project[]): void {
  store.save(list)
  rootsChanged() // 项目增删 / 改路径 → 本机网页的根缓存重算（localPageSession.ts）
}

/** 拦目录判定的上下文（projectFolderGuard.ts），每次现算：家目录被重定向、新登记的项目、刚加的只读知识库都要算进去。
 *  所有路径各自 realResolve（与 candidate 同一套解析）。projects:ensureStarter 也用它 */
export function folderGuardCtx(): FolderGuardCtx {
  const platform = process.platform
  const real = (p: string): string => realResolve(p)
  // 家目录 / 工具目录 / 临时目录根与本机网页的宽目录（localPageSession.wideOpts）同一份来源：wideRoots.ts
  const homes = new Set<string>([app.getPath('home'), ...hostHomes()].map(real))
  try {
    homes.add(real(os.userInfo().homedir))
  } catch {
    /* 拿不到账户信息（容器里的无名 uid）就只认上面那几个 */
  }
  const home = os.homedir() // ~/Eas-Term 与 assistant/service.ts 同口径
  const tempRoots = [...new Set(tempRootsOf(os.tmpdir(), platform).map(real))]
  const toolDirs = [...new Set(toolDirsOf([...homes], platform).map(real))]
  let readOnlyBases: string[] = []
  try {
    readOnlyBases = readBases().filter((b) => b.perm !== 'write').map((b) => real(b.path))
  } catch {
    // 知识库配置读不到：当作没有只读库 —— 这种情况下「与只读知识库重叠」这一条**放行**（不因为读不到配置就拦住所有登记）
  }
  // 已登记项目根用到才 realpath（只有候选正好叫 .worktrees 时才要）：掉线网络盘上的项目不再拖住每一次登记 / 改名 / 重新定位
  return withLazyProjectRoots(
    {
      platform,
      homes: [...homes],
      userData: real(app.getPath('userData')),
      // 两个名字都挡（S-6）：当前在用哪个由 productHome 判，但另一个里可能还有助理记忆（退回旧版再升回来时会切换）
      appHomes: PRODUCT_HOME_DIR_NAMES.map((n) => real(path.join(home, n))),
      toolDirs,
      tempRoots,
      winAppData: platform === 'win32' ? real(path.join(process.env.USERPROFILE || home, 'AppData')) : null,
      readOnlyBases
    },
    () => loadProjects().map((p) => real(p.path))
  )
}

/** 拦下时的警告框：说人话（为什么不行）＋「重新选择」「取消」。回 true = 他要重新选 */
async function askPickAgain(win: BrowserWindow | null, reason: FolderBlockReason): Promise<boolean> {
  const { response } = await dialog.showMessageBox(win!, {
    type: 'warning',
    message: t('dialogs.projects.blockedTitle'),
    detail: t(`dialogs.projects.blocked.${reason}`),
    buttons: [t('dialogs.projects.blockedRetry'), t('dialogs.projects.blockedCancel')],
    defaultId: 0, cancelId: 1
  })
  return response === 0
}

/** 弹选目录框并过拦目录：能用的收下，拦下的弹一次警告框；「重新选择」= 重开**同一个**选框（同一组选项，不是新入口），
 *  直到选到能用的（单选）/ 这一轮没有被拦的（多选），或者取消。回能用的那些路径（原样，不是 realpath；可能为空 = 取消） */
async function pickProjectDirs(win: BrowserWindow | null, multi: boolean): Promise<string[]> {
  const options = pickDirOptions(multi)
  const picked: string[] = []
  for (;;) {
    const result = await dialog.showOpenDialog(win!, options)
    if (result.canceled || result.filePaths.length === 0) return picked
    const ctx = folderGuardCtx()
    let blocked: FolderBlockReason | null = null
    for (const dirPath of result.filePaths) {
      const v = folderVerdict(realResolve(dirPath), ctx)
      if (v.ok) {
        if (!picked.includes(dirPath)) picked.push(dirPath)
      } else blocked ??= v.reason
    }
    if (!blocked || !(await askPickAgain(win, blocked))) return picked
  }
}

export function registerProjectHandlers(): void {
  // 集成工程师预检要读 Project.testCmd；mergeTools 不直接 import 本模块（同 collabBoard 的注入手法）
  setProjectsSource(loadProjects)
  registerProjectBotHandlers(loadProjects, store.snapshot)
  guardedHandle('projects:list', () => loadProjects())
  /** 只读：项目列表文件是不是「坏了、原文已留底」（侧栏空状态据此多说一句）。先现读一遍，免得拿上一次的旧结论 */
  guardedHandle('projects:state', (): { damaged: boolean } => {
    loadProjects()
    return { damaged: store.damaged() }
  })

  guardedHandle('projects:addViaDialog', async (e, spaceId?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    // 逐个过拦目录：能用的照常登记，拦下的跳过（有拦下的就弹一次框，「重新选择」只重选被拦的那部分）
    const picked = await pickProjectDirs(win, true)
    if (picked.length === 0) return loadProjects()

    const list = loadProjects()
    for (const dirPath of picked) {
      if (list.some((p) => p.path === dirPath)) continue
      list.push(makeProject(dirPath, spaceId))
    }
    saveProjects(list)
    return list
  })

  /** 「重新添加」专用：只选**一个**文件夹，回 `{ id, created }`；取消 = null。
   *  新文件夹 → 照 addViaDialog 登记（created:true）；已登记的 → 回它的 id（created:false），
   *  渲染层据此决定改绑还是说明原因，而不是像 addViaDialog 那样静默跳过。路径只在主进程弹框里选 */
  guardedHandle('projects:pickForFrame', async (e, spaceId?: string): Promise<{ id: string; created: boolean } | null> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const [dirPath] = await pickProjectDirs(win, false) // 过拦目录；拦下后取消 = 同今天的取消
    if (!dirPath) return null
    const list = loadProjects() // 弹框期间别的 projects:* 可能已落盘：弹框后再读，读—改—写不跨 await
    const existing = list.find((p) => p.path === dirPath)
    if (existing) return { id: existing.id, created: false }
    const added = makeProject(dirPath, spaceId)
    list.push(added)
    saveProjects(list)
    return { id: added.id, created: true }
  })

  /** 起步项目（首启 C 期任务 8；设计稿 4.3 B3；护栏 03b「起步项目」）：建 ~/Eas-Term/projects/starter-project 并登记。
   *  **路径只在主进程定**：渲染层只给 spaceId（缺省不写，启动时补第一个空间——主进程不知道当前空间，由调用方传当前那个）。
   *  只认 firstRunFlow === 'started'（老用户、验收实例、偏好坏了的老用户、已经 done 的一律 not-started）；确认之前还有准入闸（FIRST_RUN_GATED）。
   *  建目录与检查在 starterProject.ensureStarterDir（顺序即规范，见那边文件头）；验收实例（未打包 ＋ EAS_VERIFY / EAS_SMOKE）建在 projectsBase 那里、放宽家目录校验。
   *  显示名 = 此刻界面语言的 starterName，只在第一次登记时写；按 realpath 去重，已登记的补 builtin / dev / ino。
   *  projects.json 读不到（store 拒绝覆盖）时 saveProjects 抛错 → 回 store-unreadable（修订 1；目录已建好，下次再调会沿用） */
  guardedHandle('projects:ensureStarter', (_e, spaceId?: string): StarterResult => {
    if (getPrefs().firstRunFlow !== 'started') return { ok: false, reason: 'not-started' }
    let osHome = ''
    try {
      osHome = os.userInfo().homedir
    } catch {
      /* 拿不到账户家目录：留空，ensureStarterDir 按 home-redirected 处理（不猜） */
    }
    const r = ensureStarterDir({
      appHome: app.getPath('home'),
      osHome,
      homeDirName: productHomeDirName(app.getPath('home')),
      base: projectsBase(process.env, app.isPackaged, os.tmpdir(), process.pid),
      platform: process.platform,
      uid: process.platform === 'win32' || typeof process.getuid !== 'function' ? null : process.getuid(),
      fs,
      verdict: (p) => folderVerdict(p, folderGuardCtx()).ok
    })
    if (!r.ok) return r
    const sid = typeof spaceId === 'string' && spaceId ? spaceId : undefined
    const { list, project, changed } = registerStarter(loadProjects(), r, t('dialogs.projects.starterName'), sid, realResolve)
    try {
      if (changed) saveProjects(list)
    } catch {
      return { ok: false, reason: 'store-unreadable' }
    }
    return { ok: true, project, created: r.created }
  })

  /** 哪些项目的文件夹找不到了（被删、改名、移走、或在没接上的磁盘上）。只读、不改列表 ——
   *  文件夹回来了下一次检查自然不再报，不需要用户做什么。路径是个文件也算缺失 */
  //  **异步并发 stat**：窗口每次获得焦点都会问一遍，同步 statSync 撞上卡住的网络盘（掉线的 SMB）会把整个主进程冻住。
  //  上一轮还没问完就复用它的结果，不再叠新的 stat —— 卡住的挂载点会一直占着 libuv 线程，叠多了别的文件操作都会排队
  guardedHandle('projects:checkPaths', () => {
    checking ??= missingProjectIdsAsync(loadProjects(), isDirAsync, sameIdentityAsync).finally(() => {
      checking = null
    })
    return checking
  })

  /** 重新定位：让用户重新选这个项目的文件夹。取消 → null（只有取消是 null）。
   *  选中的文件夹已经是**另一个**项目 → `{ ok:false, reason:'taken', name }`、列表不动，渲染层据此说人话；
   *  成功 → `{ ok:true, projects }`，旧路径进 pastPaths（找历史会话用），显示名不动。
   *  决定逻辑在 projectHealth.planRelocate。fsGuard 每次现读 projects.json，边界跟着新路径走 */
  guardedHandle('projects:relocate', async (e, id: string): Promise<RelocateResult | null> => {
    if (!loadProjects().some((p) => p.id === id)) return { ok: false, reason: 'gone' }
    const win = BrowserWindow.fromWebContents(e.sender)
    const [dirPath] = await pickProjectDirs(win, false) // 过拦目录；拦下后取消 = 同今天的取消
    if (!dirPath) return null
    // 弹框期间别的 projects:* 可能已落盘：重新读，读—改—写之间不跨 await（同 renameFolder）
    const list = loadProjects()
    const r = planRelocate(list, id, dirPath)
    if (r.ok && r.projects !== list) saveProjects(r.projects)
    return r
  })

  guardedHandle('projects:remove', (_e, id: string) => {
    const list = loadProjects().filter((p) => p.id !== id)
    saveProjects(list)
    // 2026-09-14 P3：移除项目 = 释放它在共享服务（语言服务器等）上的引用；只有没人再持有的才停。
    // 终端 / AI 这类自有会话由渲染层关闭 Frame 时各自收掉，不在这里按项目扫杀。
    const stopped = sharedServices.releaseProject(id)
    if (stopped.length) console.log(`[projects] 移除项目 ${id}，释放共享服务：${stopped.join('、')}`)
    return list
  })

  /** 打/清项目状态标签（传 null 清除 = 回到未分类）。
   *  看板拖拽、画布右键、分屏 tab 右键三处共用这一条 —— 各写各的迟早对不上。 */
  guardedHandle('projects:setStatus', (_e, id: string, status: ProjectStatus | null) => {
    const list = loadProjects()
    const p = list.find((x) => x.id === id)
    if (p) {
      if (status) p.status = status
      else delete p.status
    }
    saveProjects(list)
    return list
  })

  /** 把一批项目移到某个空间。看板泳道、画布右键、抽屉、管理页都走这一条 */
  guardedHandle('projects:setSpace', (_e, ids: string[], spaceId: string) => {
    const list = assignSpace(loadProjects(), Array.isArray(ids) ? ids : [], spaceId)
    saveProjects(list)
    return list
  })

  /** 设/清项目的回归测试命令（合并预检时报给用户，回归由用户自己跑并登记）。清空 = 删掉字段，回落到 package.json 推断 */
  guardedHandle('projects:setTestCmd', (_e, id: string, cmd: string) => {
    const trimmed = String(cmd ?? '').trim().slice(0, 200)
    const list = loadProjects()
    const p = list.find((x) => x.id === id)
    if (p) {
      if (trimmed) p.testCmd = trimmed
      else delete p.testCmd
    }
    saveProjects(list)
    return list
  })

  /** 改项目显示名。只改列表里的 name，**不动磁盘上的目录名** ——
   *  项目名一开始是 path.basename 推导出来的，但它是个显示标签：
   *  用户可能有两个都叫 web 的目录，想在侧栏区分开，不该被迫去动真实目录。 */
  guardedHandle('projects:rename', (_e, id: string, name: string) => {
    const trimmed = clampName(String(name ?? ''), 60) // 项目名保留老上限 60，只是改按字素切（不切断表情序列）
    const list = loadProjects()
    const p = list.find((x) => x.id === id)
    // 名字清空 → 回落到目录名（和「重命名成空」这个操作的直觉一致，不留空白项）
    if (p) p.name = trimmed || path.basename(p.path)
    saveProjects(list)
    return list
  })

  /** 真改盘上的目录名，与访达同步。
   *
   *  和 projects:rename 是两件事：那个只改 projects.json 里的展示名。
   *  两个入口在菜单里都留着，各自的 hint 说清区别。
   *
   *  顺序是「先动盘、再动配置」：盘上改失败是常见的（权限、重名、被别的程序占着），
   *  配置改失败几乎不会。先做容易失败的那个，失败就直接返回，不留半截状态。
   *  反过来的话——配置改了盘没改——项目在应用里就彻底找不到了，用户也不知道去哪找。 */
  guardedHandle(
    'projects:renameFolder',
    async (_e, id: string, newName: string): Promise<RenameFolderResult> => {
      const list = loadProjects()
      const wp = wikiPath()
      const plan = planRename({
        projects: list,
        projectId: id,
        newName: String(newName ?? ''),
        wikiPath: wp
      })
      if (!plan.ok) return { ok: false, error: plan.error }

      // planRename 只做字符串前缀比较，解不了 symlink（它刻意不碰文件系统，见
      // projectPaths.ts 顶部注释）。这里在动盘之前补一道等价解析：借 fsGuard.ts 的
      // realResolve 把两边都落到 realpath 之后再判一次「知识库是不是在这个项目里」，
      // 是就拒绝。
      if (wp) {
        const realOld = realResolve(plan.oldPath)
        const realWiki = realResolve(wp)
        if (realWiki === realOld || realWiki.startsWith(realOld + path.sep)) {
          return { ok: false, error: t('dialogs.projects.rename.wikiInside') }
        }
      }

      // 新路径同样过拦目录（改名不能把项目「改」进 ~/.claude、某个 .git 里、别的项目的 .worktrees 本身之类的地方；
      // .worktrees 里面的子目录放行，裁定 6）。
      // 新路径还不存在：realResolve 解到最近一级存在的祖先再拼回尾巴
      const v = folderVerdict(realResolve(plan.newPath), folderGuardCtx())
      if (!v.ok) return { ok: false, error: t(`dialogs.projects.blocked.${v.reason}`) }

      // 盘上先改。这道 existsSync 不是可有可无的人话包装，是真正的保护：
      // POSIX rename(2) 在目标恰好是个空目录时会静默替换掉它、不报错，
      // fs.promises.rename 原样透传这个语义——没有这道前置检查，目标正好是个空文件夹
      // 时会被悄悄顶替，而不是像想象中那样「重名了 rename 自己会失败」。
      if (fs.existsSync(plan.newPath)) {
        return { ok: false, error: t('dialogs.projects.rename.taken') }
      }
      try {
        await fs.promises.rename(plan.oldPath, plan.newPath)
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }

      // 盘上成功了才动配置。上面那个 await 期间，别的 projects:* 调用
      // （remove / setStatus / rename）完全可能已经落过盘——继续用 await 之前读到的
      // 那份旧 list 整体写回，会把它们的改动一起覆盖掉。这里重新读一遍最新的，
      // 用 id 重新 find（不复用上面 list 里那个对象引用），「读—改—写」之间
      // 不再跨任何 await，避免同样的问题在这里重演。
      const freshList = loadProjects()
      const idx = freshList.findIndex((x) => x.id === id)
      if (idx >= 0) {
        // 起步项目改了目录名就是普通项目了：builtin / dev / ino 一起清（不然 fsGuard 拿旧身份比新路径，整个项目不再是工作区）
        const p = withoutBuiltin(withPastPath(freshList[idx], plan.oldPath))
        p.path = plan.newPath
        if (plan.renameDisplayName) p.name = path.basename(plan.newPath)
        freshList[idx] = p
      }
      try {
        saveProjects(freshList)
      } catch (err) {
        // 盘上已经改名成功，只是这一步没能落盘——全函数里唯一一种「盘/配置不一致」
        // 的失败，必须走同一个结构化返回把话说清楚，不能变成一个未捕获的 reject
        // （调用方是按 { ok, error } 的类型签名写 if(!r.ok) 的，reject 永远进不了那条分支，
        // 表现为一次没人接住的 promise rejection，用户什么提示都看不到）。
        // 不做自动回滚：把已经改名的目录再改回去，失败时只会制造更糟的中间态。
        return {
          ok: false,
          error: t('dialogs.projects.rename.savedNotListed', { error: err instanceof Error ? err.message : String(err) })
        }
      }
      return { ok: true, projects: freshList }
    }
  )
}
