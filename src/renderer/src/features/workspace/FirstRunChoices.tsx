// 首启选择页（2026-10-11，商业化 roadmap 一期 D4 / D5）。
//
// 新安装第一次启动时，在**首启引导这一个弹层里**先问三件事，再进原来的「装 CLI」那一页：
//   ① AI 对话的默认权限档（一级，唯一必须当场拿主意的）
//   ② 匿名使用统计  ③ 读取 Claude Code 额度（二级：收在第 3 层右边那颗里，收起时就写出取值，展开可单独关）
// 预选 = 权限档位的「标准」档 + 统计开（2026-11-18，取值在 shared/firstRunChoice.ts 的 FIRST_RUN_PRESELECT）；
// 「放开」要再勾一次「我了解风险」才能确认。
// 2026-11-21（选项瓷片第 2 期）：①「对话权限」这一组换成选项瓷片（标准 / 放开两张，和设置 › 权限与安全同名同图）。只换呈现：预选、风险确认、写盘路径、
// FIRST_RUN_CHOICE_VERSION 都没变（选项集合没变，所以不会让老用户重弹）。
// 2026-11-23：统计与额度读取两组按 15e 第一节用 ui/Switch（SwitchRow：名字 + 随开关变的一行说明，拨杆在右）。
// 2026-11-25（首启 0 期 S1）：偏好文件坏了，主进程按「损坏」收紧（来源 damaged、预选全收紧，见 shared/firstRunChoice.ts）——
// 原因句在页脚；这次连盘都写不了（prefsUnsaved）时说「这次改的不会存盘」，确认没写成就照样放行、用现成的 showSpaceToast 说一声。
// 2026-11-27（首启 C 期任务 1）：外壳换成三屏共用的面板骨架 `firstRun/FirstRunShell`（标题 / 中间可滚 / 页脚固定）。
// `useFirstRunChoicesScreen` 给出 `{ title, headEnd, main, foot }`，由 AgentOnboarding 交给 Shell —— 状态只有这一份。
// 2026-11-27（首启 C 期任务 2，设计稿 docs/superpowers/specs/2026-11-25-首次启动引导-design.md 第 2 节、4.2）：一屏一件事。
//   · 第 3 层只一行两颗 ghost：左「两档差在哪」（展开 = PermDiff 三家对照表），右 = 统计 / 额度此刻的取值（moreSummaryKey，取值变了用 SwapText 换）。
//     两颗互斥（open 一个状态），展开体都是 MotionDisclosure：只往下长、标题不动；装不下时 .fr-main 中间滚，页脚固定。
//   · 统计 / 额度原来各自的「了解详情」折叠改成标题旁的「?」（HelpTip，15d：说明进「?」），展开体里不再套折叠。Windows 没有额度那一行。
//   · 标题行右端一颗用另一种语言写的语言按钮：写 prefs.lang → publishPrefs，当场换；选到一半的取值不丢（状态在这里，不随语言重挂）。
//
// **不另起弹窗体系**：外壳就是 AgentOnboarding 的 `.onb-mask` / `.onb-modal`，由它决定先显示哪一页。
// 状态只有一份 —— 主进程 prefs（chatPermission / telemetry / quotaApiConsent / firstRunChoiceVersion），
// 设置页里那三个开关读写的也是它（判定与迁移规则在 shared/firstRunChoice.ts，有单测）。
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useLang, useT } from '../../i18n.ts'
import { initialChoices, type ChatPermission, type FirstRunChoices as Choices } from '../../../../shared/firstRunChoice'
import { publishPrefs, type PrefsSnapshot } from '../../prefsLive'
import { announceCliSetupChanged } from '../agentChat/cliSetupSignal'
import { useStore } from '../../store'
import { HelpTip } from '../../ui/HelpTip'
import { ChevronDownIcon } from '../../ui/Icons'
import { OptionTiles } from '../../ui/OptionTiles'
import { Switch } from '../../ui/Switch'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { DUR_MED_MS } from '../../ui/motion/durations'
import { SmoothWidth } from '../../ui/motion/SmoothWidth'
import { SwapText } from '../../ui/motion/SwapText'
import { moreSummaryKey, otherLang } from './firstRun/firstRunCopy'
import { PermDiff } from './firstRun/PermDiff'
import { permissionTierTile } from './permissionTierTile'

/** 「开 / 关」一行（15e 第一节：开 / 关用 ui/Switch）：名字（+「?」）+ 随开关变的一行说明，拨杆在右。整行是个 <label>，点文字也能切
 *  （「?」自己拦掉点击，不会顺带切开关）；读屏名 = 名字，说明做成描述；`data-choice` 是验收脚本认的钩子。 */
function SwitchRow({ name, title, help, on, onHint, offHint, onToggle }: {
  name: string
  title: string
  help?: string
  on: boolean
  onHint: string
  offHint: string
  onToggle: (v: boolean) => void
}): JSX.Element {
  const id = useId()
  // htmlFor 必须写：「?」是 <button>，排在拨杆前面；不写的话 label 认的是它里面第一个可标注的元素 ——
  // 点名字就成了点「?」（被它拦掉），拨杆不动（C 期任务 2 真机 verify-first-run-consent 抓到的）
  return (
    <label className="frc-sw" data-choice={name} htmlFor={`${id}-sw`}>
      <span className="frc-sw-tx">
        <span className="frc-sw-head">
          <span id={`${id}-t`} className="frc-sw-title">{title}</span>
          {help && <HelpTip text={help} label={title} />}
        </span>
        <span id={`${id}-d`} className="frc-sw-hint" aria-live="polite">{on ? onHint : offHint}</span>
      </span>
      <Switch id={`${id}-sw`} checked={on} onChange={(e) => onToggle(e.target.checked)} aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} />
    </label>
  )
}

/** 这一屏交给面板骨架的几块：标题文字、标题行右端、中间那块（.frc）、页脚（原因 / 以后去哪 ＋ 确认键） */
export interface FirstRunScreenView {
  title: string
  /** 同一屏里的子状态（A 屏的正在装 / 去登录 / 没装上）：变了 Shell 播一次换内容过渡（C 期任务 5） */
  sub?: string
  headEnd?: JSX.Element
  main: JSX.Element
  foot: JSX.Element
}

/** 首启 v2（任务 4）把这一屏的内容当作「权限」步：除了 Shell 要的几块，还要能从外面确认（底栏「继续」/ 跳过）、知道能不能继续 */
export interface FirstRunChoicesView extends FirstRunScreenView {
  /** v2：点过某一档（v2 不预选，没点过「继续」是晃一下）；旧屏恒为真 */
  picked: boolean
  /** 选了「放开」还没勾风险确认 */
  needAck: boolean
  busy: boolean
  /** 写盘 → onDone。skip：从「跳过」来 —— 没点过的那一档用默认（预选的标准档），选了「放开」没勾确认也按标准档存 */
  confirm: (o?: FirstRunDoneOpts) => Promise<void>
  /** v2 没有旧屏页脚那行原因句，要自己找地方说：写盘失败（settings.firstRun.saveFailed）优先，
   *  其次这次运行连盘都写不了的原因（noCopyBody / unreadableBody）；都没有是 null */
  notice: 'settings.firstRun.saveFailed' | 'settings.firstRun.noCopyBody' | 'settings.firstRun.unreadableBody' | null
}

/** skip：从「跳过」来（首启 v2 任务 4）。写成具名类型：几份源码断言按「签名后第一个 {」截函数体 */
export type FirstRunDoneOpts = { skip?: boolean }

/** onDone 可以回 Promise（首启 C 期任务 10）：新装的人确认后要判定 ＋ 落地，最多 1.5 秒加落地本身 —— 等它的这段时间确认键一直 busy（aria-busy 出转圈）。
 *  o.v2（首启 v2 任务 4）：瓷片不显示预选（不替用户选；内部取值仍是 initialChoices，跳过时就用它）、「两档差在哪」叫「细看区别」 */
export function useFirstRunChoicesScreen(
  prefs: PrefsSnapshot,
  onDone: (next: PrefsSnapshot, o?: FirstRunDoneOpts) => void | Promise<void>,
  o?: { v2?: boolean }
): FirstRunChoicesView {
  const tr = useT()
  const ui = useLang()
  const platform = window.api.platform
  const [c, setC] = useState<Choices>(() => initialChoices(prefs))
  /** v2 不预选：点过一档才算选了 */
  const [picked, setPicked] = useState(!o?.v2)
  const shown = o?.v2 && !picked ? null : c.chatPermission
  /** 「放开」的二次确认：选了它就必须再勾一次，没勾不能继续 */
  const [riskAck, setRiskAck] = useState(false)
  const [busy, setBusy] = useState(false)
  /** 确认之后（写盘 → 判定 → 落地，确认键转圈的这一会儿）：瓷片、开关、语言按钮一律 inert（终审 Minor 4）——
   *  选择已经写进盘了，这时再改只会被悄悄丢掉。React 18 不认 inert 属性，直接设 DOM 的 .inert；样子不变，只是点不着、Tab 不进 */
  const lockRef = useRef<HTMLDivElement>(null)
  const langRef = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    for (const el of [lockRef.current, langRef.current]) if (el) el.inert = busy
  }, [busy])
  /** 第 3 层那一行：同一时刻至多展开一个（「两档差在哪」或统计 / 额度） */
  const [open, setOpen] = useState<'diff' | 'more' | null>(null)
  const [failed, setFailed] = useState(false)
  const needAck = c.chatPermission === 'full' && !riskAck
  /** 偏好文件坏了：正文要说清为什么又问一次（预选全收紧，第 3 层摘要自然是「都关」） */
  const damaged = prefs.firstRunChoiceSource === 'damaged'
  /** 这次运行连盘都写不了压过 damaged：要说的是「这次改的不会存盘」，而且原因不能说错 ——
   *  坏了却没能留底（多半磁盘满 / 不能写）是 noCopyBody，读不到（可能被占用）是 unreadableBody */
  //  这一句只在这里算一次：页脚的 reasonKey 与 v2 提示条的 notice 都从它来（2026-12-18 v2 终审 M4）
  const unsavedKey = prefs.prefsUnsaved
    ? prefs.prefsUnsavedWhy === 'noCopy' ? 'settings.firstRun.noCopyBody' as const : 'settings.firstRun.unreadableBody' as const
    : null
  const reasonKey = unsavedKey ?? (damaged ? 'settings.firstRun.damagedBody' as const : null)
  /** 两档瓷片（名字 / 说明 / 推荐 / 警示 / 形象都从 permissionTierTile 出，和设置页同一份）。v2 去掉「推荐」小标：首启 v2 一律不替用户推荐 */
  const permTiles = [permissionTierTile('standard', 'guarded', tr), permissionTierTile('open', 'full', tr)]

  const confirm = async (co?: FirstRunDoneOpts): Promise<void> => {
    if (busy) return
    if (!co?.skip) {
      if (needAck || busy) return
      if (!picked) return
    }
    // 跳过：选了「放开」却没勾确认的，不能替他放开 —— 按标准档存
    const chosen: Choices = needAck ? { ...c, chatPermission: 'guarded' } : c
    setBusy(true)
    setFailed(false)
    let next: PrefsSnapshot
    try {
      next = await window.api.prefs.firstRunChoose(chosen)
      // 统计关着时把开窗以来攒的计数丢掉（与设置里关统计同一动作）
      window.api.telemetry.refresh()
      publishPrefs(next)
      // 确认之前主进程的准入拒掉了起终端 / 起会话（C 期任务 6，main/firstRunAdmission.ts）：偏好坏了的老用户画布上那些占位此刻补开。
      // 新装画布是空的，这一下什么都不做
      void useStore.getState().materializeCanvas()
      // 确认之前主进程对登录状态 / 模型目录这类只读查询回的是「还没查」的替身（修订 1）：发一次「配置变了」，
      // 画布上已经摆着的空 Frame（FrameStart）与对话空态据此重查
      announceCliSetupChanged()
      // 没存上盘（读不到 / 磁盘满）：照样放他进去 —— 选择这次已经生效，只是重开软件会再问一次，说一声
      if (next.prefsUnsaved) useStore.getState().showSpaceToast({ text: tr('settings.firstRun.notSaved'), actions: [] })
    } catch {
      setFailed(true)
      setBusy(false)
      return
    }
    // 选择已经写进去了：判定 / 落地出什么岔子都不是「没存上」，不改页脚那句；等它的这段时间确认键一直转圈
    try {
      await onDone(next, co)
    } catch (e) {
      console.error('[firstRun] 确认之后的判定 / 落地出错', e)
    } finally {
      setBusy(false)
    }
  }

  const setPerm = (p: ChatPermission): void => {
    setC((cur) => ({ ...cur, chatPermission: p }))
    setPicked(true)
    if (p !== 'full') setRiskAck(false)
  }

  // 展开后把展开体滚进视野（修订 1）：矮窗口里展开体长在中间那块下沿之外，不滚就看不见。等 MotionDisclosure 的展开放完再滚，
  // 'nearest' = 已经看得见就不动；平滑滚动（减弱动态效果时直接到位）
  useEffect(() => {
    if (!open) return
    const id = window.setTimeout(() => {
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
      document.getElementById(open === 'diff' ? 'frc-diff-body' : 'frc-more-body')?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' })
    }, DUR_MED_MS + 20)
    return () => window.clearTimeout(id)
  }, [open])

  const toggle = (k: 'diff' | 'more'): void => setOpen((cur) => (cur === k ? null : k))

  /** 语言按钮：写主进程偏好（当场生效），镜像回来；焦点留在这颗按钮上（它不重挂） */
  const switchLang = async (): Promise<void> => {
    try {
      publishPrefs(await window.api.prefs.set('lang', otherLang(ui)))
    } catch {
      // 没切成就还是原来的语言，按钮还在，可以再点
    }
  }

  const headEnd = (
    <button type="button" className="fr-lang ui-btn ui-btn--ghost ui-btn--sm" ref={langRef} lang={otherLang(ui)} onClick={() => void switchLang()}>
      <SmoothWidth><SwapText text={tr('settings.firstRun.langSwitch')} /></SmoothWidth>
    </button>
  )

  const main = (
    <div className="frc" data-first-run-choices="" ref={lockRef}>
      <section className="frc-item">
        {/* 对话权限两选一是选项瓷片（第 2 期，2026-11-21；契约 15e）：存盘的取值是 guarded / full（chatPermission），
            画的是权限档里对应的「标准」「放开」两档 —— 名字 / 说明 / 推荐 / 警示图标 / 形象 / 色相都从 permissionTierTile 出，和设置页同一份。
            manual 不能改回默认：选「放开」会弹风险确认并锁住确认键，方向键扫一遍不该触发它（空格 / 回车才选）。
            data-choice 是验收脚本认的钩子；每张是 [data-pick=<取值>] 里的 role=radio */}
        <OptionTiles
          options={o?.v2 ? permTiles.map((t) => ({ ...t, tag: undefined })) : permTiles}
          value={shown}
          onChange={(v) => setPerm(v as ChatPermission)}
          variant="stage"
          activation="manual"
          ariaLabel={tr('settings.firstRun.permTitle')}
          hook={{ 'data-choice': 'chatPermission' }}
        />
        {c.chatPermission === 'full' && (
          <label className="frc-risk" data-risk-ack="">
            <input type="checkbox" checked={riskAck} onChange={(e) => setRiskAck(e.target.checked)} />
            <span>
              <b>{tr('settings.firstRun.permFullRisk')}</b>
              <span className="frc-risk-tail">{tr('settings.firstRun.permFullRiskClaude')}</span>
              <br />
              {tr('settings.firstRun.permFullAck')}
            </span>
          </label>
        )}
      </section>

      {/* 第 3 层：一行两颗 ghost（设计稿第 2 节「1 行，静止时全收起，同一时刻至多展开 1 个」） */}
      <div className="frc-row">
        <button type="button" className="frc-fold-toggle ui-btn ui-btn--ghost ui-btn--sm" aria-expanded={open === 'diff'} aria-controls="frc-diff-body" onClick={() => toggle('diff')}>
          {tr(o?.v2 ? 'settings.guide.perm.fold' : 'settings.firstRun.diffToggle')}
          <ChevronDownIcon size={12} className="frc-chev" aria-hidden="true" />
        </button>
        <button type="button" className="frc-more-toggle ui-btn ui-btn--ghost ui-btn--sm" aria-expanded={open === 'more'} aria-controls="frc-more-body" data-more-toggle="" onClick={() => toggle('more')}>
          {/* 取值变了整句用 SwapText 换；按钮右对齐，句子长短一变左沿会跳 —— 宽度交给 SmoothWidth 过渡（修订 1） */}
          <SmoothWidth><SwapText text={tr(moreSummaryKey(c, platform))} /></SmoothWidth>
          <ChevronDownIcon size={12} className="frc-chev" aria-hidden="true" />
        </button>
      </div>
      <MotionDisclosure open={open === 'diff'} id="frc-diff-disc">
        <div id="frc-diff-body" className="frc-fold-body">
          <PermDiff full={shown === null ? undefined : shown === 'full'} />
        </div>
      </MotionDisclosure>
      <MotionDisclosure open={open === 'more'} id="frc-more-disc">
        <div id="frc-more-body" className="frc-more-body" data-more-body="">
          {/* 统计不挂「推荐」：默认开是产品决定，不拿推荐标去劝 */}
          <SwitchRow
            name="telemetry"
            title={tr('settings.firstRun.telemetryTitle')}
            help={tr('settings.firstRun.telemetryHelp')}
            on={c.telemetry}
            onHint={tr('settings.firstRun.telemetryOnShort')}
            offHint={tr('settings.firstRun.telemetryOffShort')}
            onToggle={(v) => setC((cur) => ({ ...cur, telemetry: v }))}
          />
          {platform !== 'win32' && (
            <SwitchRow
              name="quotaApiConsent"
              title={tr('settings.firstRun.quotaTitle')}
              help={tr('settings.firstRun.quotaHelp')}
              on={c.quotaApiConsent}
              onHint={tr('settings.firstRun.quotaOnShort')}
              offHint={tr('settings.firstRun.quotaOffShort')}
              onToggle={(v) => setC((cur) => ({ ...cur, quotaApiConsent: v }))}
            />
          )}
        </div>
      </MotionDisclosure>
    </div>
  )

  // 页脚（Shell 的 .fr-foot.onb-actions 里）：左 = 原因 / 以后去哪，右 = 确认键
  const foot = (
    <>
      <span className="onb-note frc-later" data-reason={reasonKey && !failed ? '' : undefined}>
        {failed ? tr('settings.firstRun.saveFailed') : reasonKey ? tr(reasonKey) : tr('settings.firstRun.later')}
      </span>
      <span className="onb-spacer" />
      <button type="button" className="onb-btn frc-confirm ui-btn ui-btn--primary ui-btn--lg" disabled={needAck || busy} aria-busy={busy} onClick={() => void confirm()}>
        {tr('settings.firstRun.confirm')}
      </button>
    </>
  )

  // v2 提示条只说「这次不会存盘」那两句（damaged 的正文不进提示条）；和页脚 reasonKey 用同一个 unsavedKey，不另算一份（终审 M4）
  const notice = failed ? 'settings.firstRun.saveFailed' as const : unsavedKey
  return { title: tr('settings.firstRun.title'), headEnd, main, foot, picked, needAck, busy, confirm, notice }
}
