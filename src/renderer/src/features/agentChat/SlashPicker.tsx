// Both composers share this controller. Only the focused textarea owns its portal.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useId, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { RetainedState } from '../../runtime/retainedState.ts'
import { useRecoveryState } from '../../runtime/useRecoveryState'
import { createPortal, flushSync } from 'react-dom'
import type { DictChip } from './chips'
import type { AgentRole } from '../../../../shared/types'
import { RoleFace } from '../../ui/mascot/RoleFace'
import { roleFaceOf } from '../../ui/mascot/roleFaceOf'
import type { ImageRef } from './imageRefs.ts'
import type { ComposerInputElement } from './ComposerInput'
import { chatReferences, imageReferences, machineReferences, roleReferences, keepPicked, PICKED_MAX, referenceFromCandidate, referenceLabel, type ComposerReference } from './composerReferences'
import { mentionRowText } from './mentionRowModel.ts'
import { referenceIconKind } from './referenceIconKind.ts'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { PluginLogo } from '../canvas/pluginLogos'
import { removeMentionOf, browseRows, buildMentionTree, crumbsOf, resolvePath, startPath, upPath, chatPathOf, type MentionRow } from '../assistant/mentionTree'
import { categoryLabel, chatCandidates, commandCandidates, machineCandidates, roleCandidates, dictCandidates, filterCandidates, followSelection, insertCandidate, isDismissed, nativeCandidates, pickerOpens, popupPosition, composerFrameOf, triggerAt, commandTriggerAt, type Candidate, type Category, type DictEntry } from './composerCandidates'
import { useT } from '../../i18n.ts'
import { browserCandidates, loadDictionary, loadUserDictionary, loadFilesFresh, peekFiles, prewarmFiles, sameCandidateIds, loadPlugins, loadSkills } from './composerSources'
import { useProgressiveCount } from '../../progressiveList'
import { isCommitEnter, isImeComposing } from '../../ui/imeEnter.ts'
import { ClaudeIcon, CodexIcon, MessageIcon } from '../../ui/Icons'
import { DUR_MED_MS } from '../../ui/motion/durations.ts'
import { lastInput, revealRow, slideTo } from '../../ui/slideHighlight.ts'
import type { PluginAttachCtx } from './pluginAttachPolicy'
import type { MentionSource } from '../assistant/useMentionChats'
import { HOST_SLASH_RE } from '../../../../shared/hostCommands.ts'
import type { CliCapabilities } from '../../../../shared/agentChat.ts'
import { useCloudMachineViews } from './useCloudMachineViews.ts'

/** 没传已接插件时的兜底：模块级常量，免得每次渲染都是新数组 */
const NO_BOUND: readonly string[] = []
export interface PickerOptions { boundPluginIds?: readonly string[];
  /** 个人助理：@ 候选改成「画布上的对话」（Task 10 起生效）；不给 = 通用候选 */
  /** 输入框里图片的 `@图片N` 引用（imageRefs.ts）：进 @ 候选（排在最前）、正文里的引用渲染成图片芯片。不进 chips（那是创作参考，会在芯片行再出一份） */
  imageRefs?: readonly ImageRef[]
  assistantMention?: MentionSource; nativeSlash?: CliCapabilities['nativeSlash']; cli?: string; onAddChip?: (c: DictChip) => void; model?: boolean; effort?: boolean; compact?: () => void
  /** @ 里的插件能不能接上（空态输入框 / 对话里）；不给就按「对话里」算 */
  pluginCtx?: PluginAttachCtx
  /** 当下这家 agent 的显示名：只有「{agent} 的对话接不了插件」那句要点名 */
  agentName?: string
  /** 选中可接的插件：接进对话（纯面板的应用也走接入，P2 范围裁决 2）。宿主负责接上后的界面副作用与失败时的提示 */
  attachPlugin?: (pluginId: string) => void | Promise<unknown>
  /** 选中已接着的插件：打开 / 切到它的面板（Task 13 起是页签）。不给 = 只往输入框插引用 */
  openPlugin?: (pluginId: string) => void
  /** 只列这几条命令（Bot 对话）：/ 只认整段开头的，不出技能与自带命令，也不去加载它们；没有对得上的就不弹 */
  only?: readonly Candidate[]
  /** 存档角色（Bot 对话）：给了就放行 @，列角色、创作参考和项目文件 */
  roles?: readonly AgentRole[]
  /** 普通对话里能交一件事给谁（2026-12-28）：列进 @；选中不往输入框插字，只回调一次 —— 手打、粘贴的「@名字」因此永远不会触发 */
  taskRoles?: { list: readonly AgentRole[]; pick: (role: AgentRole) => void }
  /** 选过的引用（文件 / 技能 / 插件…）放恢复状态用的键；不给就只活在这次挂载里 */
  pickedKey?: string
  pickedRetained?: RetainedState
  /** 首条消息的输入框和对话态输入框共用同一份草稿时（PreservedComposer）：选过的引用也用那一份 */
  picked?: PickedReferences }
/** 选过的引用：值与写口（PreservedComposer 把空态那份递给对话态） */
export interface PickedReferences { value: ComposerReference[]; set: Dispatch<SetStateAction<ComposerReference[]>> }
type Source = 'dict' | 'userDict' | 'files' | 'skills' | 'plugins'
type SourceState = { status: 'loading' | 'ready' | 'error'; rows: Candidate[]; terms?: DictEntry[] }
export function useSlashPicker(text: string, setText: (v: string) => void, onPicked?: () => void, cwd?: string, anchorRef?: RefObject<HTMLTextAreaElement | ComposerInputElement | null>, chips: readonly DictChip[] = [], options: PickerOptions = {}) {
  const t = useT()
  const attachCtx: PluginAttachCtx = options.pluginCtx ?? { mode: 'running', cli: options.cli, boundPluginIds: options.boundPluginIds ?? NO_BOUND }
  // 已接插件是数组，调用方每次渲染给的未必是同一个引用：effect 依赖用稳定键（内容相同就不重拉 @ 候选）
  const boundKey = attachCtx.boundPluginIds.join('\u0000')
  // 选过的引用和草稿文字一起放恢复状态（重载 / 重挂载后芯片还在），**接上 / 移除插件不清**——只有换目录 / 换 CLI 才去掉不再成立的那几类（keepPicked）
  const localPickedKey = useId()
  const [localPicked, setLocalPicked] = useRecoveryState<ComposerReference[]>('picked:' + (options.picked ? 'shared:' : '') + (options.pickedKey ?? localPickedKey), [], options.pickedRetained)
  const pickedReferences = options.picked?.value ?? localPicked
  const setPickedReferences = options.picked?.set ?? setLocalPicked
  const scope = useRef({ cwd, cli: options.cli })
  useEffect(() => {
    const prev = scope.current
    scope.current = { cwd, cli: options.cli }
    // 起步时 cwd / CLI 还没探测出来（空）→ 有值，不算「换」
    const changed = { cwd: !!prev.cwd && !!cwd && prev.cwd !== cwd, cli: !!prev.cli && !!options.cli && prev.cli !== options.cli }
    if (changed.cwd || changed.cli) setPickedReferences(cur => keepPicked(cur, changed))
  }, [cwd, options.cli]) // eslint-disable-line react-hooks/exhaustive-deps
  // 对话芯片完全由正文里的 `@标签` 现算（芯片以文字为载体，不靠 pickedReferences）
  // 机器芯片同样按正文里的 `@机器名` 现算（machineReferences，判据在 shared/cloudMachines.ts）；助理的 @ 只列对话，不出机器
  const machineViews = useCloudMachineViews()
  const references = useMemo(() => [...pickedReferences.filter(r => r.kind !== 'dict' && r.kind !== 'chat' && r.kind !== 'machine' && r.kind !== 'role' && !r.id.startsWith('img:')), ...imageReferences(options.imageRefs ?? []), ...chips.map(c => referenceFromCandidate({id:c.id,category:'dict',name:c.label,description:t('chat.slash.dictPrompt'),insert:'@'+c.label,chip:c})), ...(options.assistantMention ? chatReferences(text, options.assistantMention.chats) : options.roles ? roleReferences(text, options.roles) : machineReferences(text, machineViews))], [options.roles, pickedReferences, chips, t, text, options.assistantMention?.chats, options.imageRefs, machineViews])
  const [selection, setSelection] = useState<[number, number]>([text.length, text.length])
  const [focused, setFocused] = useState(false)
  // Esc 关掉的是「这一个触发」（同一个 @ / 位置）：之后接着敲字也不再弹，要删掉它或另起一个才会再弹——
  // 触发放宽到「紧贴着字的 @、句中的 /」之后，若敲一个字符就重新弹，路径、网址、邮箱里每个字符都要再按一次 Esc
  const [dismissed, setDismissed] = useState<{ mode: '@' | '/'; start: number } | null>(null)
  const [category, setCategory] = useState<Category>('all')
  const [idx, setIdx] = useState(0)
  const [retry, setRetry] = useState(0)
  const [sources, setSources] = useState<Partial<Record<Source, SourceState>>>({})
  const [browsers, setBrowsers] = useState<Candidate[]>([])
  const focusFrame = useRef(0)
  useEffect(() => () => cancelAnimationFrame(focusFrame.current), [])
  const deferFocus = (fn: () => void): void => {
    cancelAnimationFrame(focusFrame.current)
    focusFrame.current = requestAnimationFrame(fn)
  }
  const id = useId()
  const only = options.only
  const commands = useMemo(() => only ?? commandCandidates({ model: !!options.model, effort: !!options.effort, compact: !!options.compact }), [only, options.model, options.effort, !!options.compact])
  const native = useMemo(() => nativeCandidates(options.nativeSlash ?? [], commands), [options.nativeSlash, commands])
  const commandNames = useMemo(() => [...commands, ...native].map(c => c.name), [commands, native])
  const trigger = only ? commandTriggerAt(text, ...selection, commandNames, !!options.roles) : triggerAt(text, ...selection, commandNames)
  const mode = trigger?.mode
  // 助理 @ 的逐级下钻：navPath = 当前所在的一级（null = 还在起点，起点随目录刷新重算）；弹层关了就清掉，下次从起点开始
  const [navPath, setNavPath] = useState<string[] | null>(null)
  const [navDir, setNavDir] = useState<'in' | 'out' | null>(null)
  // 个人助理：@ 只列画布上的对话（不拉词典 / 文件 / 技能 / 插件，也没有分类栏）
  const chatMode = !!options.assistantMention
  const chatPick = chatMode && mode === '@'
  const dismissedHere = isDismissed(trigger, dismissed)
  const active = focused && !dismissedHere && !!trigger
  useEffect(() => { if (!active) { setNavPath(null); setNavDir(null) } }, [active])
  const tree = useMemo(() => (chatMode ? buildMentionTree(options.assistantMention!.chats, { noProject: t('assistant.mention.noProject') }) : null), [chatMode, options.assistantMention?.chats, t]) // eslint-disable-line react-hooks/exhaustive-deps
  const curPath = tree ? resolvePath(tree, navPath ?? startPath(tree)).path : []
  const query = trigger?.query ?? ''
  const searching = chatPick && query.trim() !== ''
  const syncSelection = (): void => {
    const el = anchorRef?.current
    if (el) { setSelection([el.selectionStart, el.selectionEnd]); setFocused(document.activeElement === el) }
  }
  useLayoutEffect(syncSelection, [text, anchorRef])
  // 连选 / 取消点名时正文变了但弹层还在原地：高亮留在原来那一行，别跳回第一行
  // 正文和光标是分两次更新的，所以留一小段时间窗而不是只认第一次
  const keepIdx = useRef<{ idx: number; until: number } | null>(null)
  useEffect(() => { setIdx(keepIdx.current && Date.now() < keepIdx.current.until ? keepIdx.current.idx : 0) }, [text, selection[0], selection[1]])
  // 触发没了 / 换成了另一个位置：之前 Esc 的记录作废
  useEffect(() => { if (dismissed && !dismissedHere) setDismissed(null) }, [dismissed, dismissedHere])
  useEffect(() => { setCategory('all'); setIdx(0) }, [mode, options.cli, cwd])
  // 弹层打开那一刻刷新对话目录（顺序此后冻结，不随实时活动跳行）
  useEffect(() => { if (active && chatMode) void options.assistantMention!.refresh() }, [active, chatMode]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active || (only && mode !== '@')) return
    let alive = true
    setSources({})
    if (!only) setBrowsers(browserCandidates())
    const load = (key: Source, run: () => Promise<Candidate[] | DictEntry[]>): void => {
      setSources(s => ({ ...s, [key]: { status: 'loading', rows: [] } }))
      void run().then(rows => {
        if (alive) setSources(s => ({ ...s, [key]: key === 'dict' || key === 'userDict' ? { status: 'ready', rows: [], terms: rows as DictEntry[] } : { status: 'ready', rows: rows as Candidate[] } }))
      }).catch(() => { if (alive) setSources(s => ({ ...s, [key]: { status: 'error', rows: [] } })) })
    }
    // 项目文件：先把上一次的结果顶上（首屏立刻有），同时后台刷一份，回来没变化就不换（2026-11-24，见 composerSources 的 filesCache）
    const loadFilesSwr = (): void => {
      const dir = cwd ?? ''
      const cached = peekFiles(dir)
      setSources(s => ({ ...s, files: cached ? { status: 'ready', rows: cached } : { status: 'loading', rows: [] } }))
      void loadFilesFresh(dir).then(rows => {
        if (alive) setSources(s => sameCandidateIds(s.files?.rows, rows) && s.files?.status === 'ready' ? s : { ...s, files: { status: 'ready', rows } })
      }).catch(() => { if (alive && !cached) setSources(s => ({ ...s, files: { status: 'error', rows: [] } })) })
    }
    if (!chatMode && !only) load('skills', () => loadSkills({ cli: options.cli, mode, cwd }))
    if (mode === '@' && !chatMode) { load('dict', loadDictionary); load('userDict', loadUserDictionary); loadFilesSwr(); if (!only) load('plugins', () => loadPlugins(options.cli ?? '', attachCtx)) }
    return () => { alive = false }
  }, [active, mode, cwd, options.cli, attachCtx.mode, boundKey, retry])  // chatMode 在同一个输入框的生命周期里不变（助理 / 非助理），不进依赖（chatToolbarAttachDeps.test 钉着这串）
  // 句中的 /（trigger.start > 0）只列技能：本地命令与 CLI 原生命令只在整段输入的开头才有意义
  const midSlash = mode === '/' && (trigger?.start ?? 0) > 0
  const machineCands = useMemo(() => (chatMode || only ? [] : machineCandidates(machineViews)), [chatMode, only, machineViews, t])
  // 打了字之后排在同名的文件后面：敲几个字母回车选文件是老习惯，角色不抢第一行
  const taskRoles = options.taskRoles?.list, typed = !!query
  const pool = useMemo(() => chatPick ? chatCandidates(options.assistantMention!.chats) : mode === '/' ? [...(midSlash ? [] : [...commands, ...native]), ...(sources.skills?.rows ?? [])] : [...roleCandidates(options.roles ?? []), ...(typed ? [] : roleCandidates(taskRoles ?? [])), ...(options.imageRefs ?? []).map((r): Candidate => ({ id: 'img:' + r.id, category: 'file', name: r.label, description: r.name, insert: '@' + r.label, imagePath: r.path, preloaded: true })), ...dictCandidates(chips, [...(sources.dict?.terms ?? []), ...(sources.userDict?.terms ?? [])]), ...(sources.files?.rows ?? []), ...(typed ? roleCandidates(taskRoles ?? []) : []), ...(sources.skills?.rows ?? []), ...(sources.plugins?.rows ?? []), ...browsers, ...machineCands], [mode, midSlash, commands, native, sources, chips, browsers, machineCands, options.roles, taskRoles, typed, chatPick, options.assistantMention?.chats, options.imageRefs])
  // 浏览态：当前一级的行（空间 / 项目行是下钻候选，对话行复用 chatCandidates 的唯一标签）；搜索态：跨层扁平过滤（沿用原排序）
  const browse = useMemo((): Candidate[] => {
    if (!chatPick || !tree) return []
    const byNode = new Map((pool as Candidate[]).filter(c => c.chat).map(c => [c.chat!.nodeId, c]))
    return browseRows(tree, curPath).flatMap((r: MentionRow): Candidate[] => {
      if (r.kind === 'chat') { const c = byNode.get(r.chat.nodeId); return c ? [r.pinned ? { ...c, id: 'pin:' + c.id, pinned: true } : c] : [] }
      return [{ id: 'nav:' + r.key, category: 'chat', name: r.name, description: '', insert: '', nav: { kind: r.kind, key: r.key, childCount: r.childCount, count: r.count, attention: r.attention, running: r.running } }]
    })
  }, [chatPick, tree, pool, curPath.join('\u0000')]) // eslint-disable-line react-hooks/exhaustive-deps
  const matched = useMemo(() => chatPick && !searching ? browse : filterCandidates(pool, query, category), [chatPick, searching, browse, pool, query, category])
  const hits = matched.slice(0, 200)
  const safeIdx = Math.min(idx, Math.max(0, hits.length - 1))
  // 首屏先出：一次最多 200 行，整批同一帧渲染会占住主线程；先画第一屏，其余按帧补齐（键盘选中的行一定画出来）
  const shown = useProgressiveCount(hits.length, (mode ?? '') + '|' + query + '|' + category + '|' + (active ? 1 : 0), { ensure: safeIdx + 1 })
  // R6：后台刷新回来、候选变了（正文 / 分类没变、用户也没动高亮）→ 高亮跟着原来那一个候选走，别停在原下标上换了人。
  // 用户自己按方向键 / 鼠标悬停改了高亮（safeIdx 变了）、或正文 / 分类变了，一律不干预
  const followKey = text + '\u0000' + selection[0] + ':' + selection[1] + '\u0000' + category
  const follow = useRef<{ id: string | undefined; key: string; idx: number; matched: typeof matched | null }>({ id: undefined, key: '', idx: 0, matched: null })
  useEffect(() => {
    const prev = follow.current, cur = hits[safeIdx]?.id
    if (prev.key === followKey && prev.matched !== matched && prev.idx === safeIdx && prev.id !== undefined && cur !== prev.id) {
      const j = followSelection(prev.id, hits)
      if (j !== null) { setIdx(j); follow.current = { ...prev, matched }; return }
    }
    follow.current = { id: cur, key: followKey, idx: safeIdx, matched }
  })
  // 聚焦输入框时（空闲时）预热项目文件列表：用户敲到 @ 时多半已经有了。同目录 30 秒内不重复扫，同一时刻只扫一次
  useEffect(() => {
    if (!focused || !cwd || chatMode) return
    const run = (): void => prewarmFiles(cwd)
    if (typeof requestIdleCallback === 'function') { const h = requestIdleCallback(run, { timeout: 1500 }); return () => cancelIdleCallback(h) }
    const h = setTimeout(run, 300); return () => clearTimeout(h)
  }, [focused, cwd, chatMode])
  const categories: Category[] = chatPick || only && mode !== '@' ? [] : only ? ['all', ...(options.roles?.length ? ['role' as const] : []), 'dict', 'file', 'folder'] : mode === '/' ? (midSlash ? ['all', 'skill'] : ['all', 'common', ...(native.length ? ['native' as const] : []), 'skill']) : ['all', ...(taskRoles?.length ? ['role' as const] : []), 'dict', 'file', 'folder', 'skill', 'plugin', 'app', 'browser', ...(machineCands.length ? ['machine' as const] : [])]
  const relevant: Source[] = chatPick || only && mode !== '@' || category === 'role' ? [] : only && category === 'all' ? ['dict', 'userDict', 'files'] : category === 'dict' ? ['dict', 'userDict'] : category === 'file' || category === 'folder' ? ['files'] : category === 'skill' ? ['skills'] : category === 'plugin' || category === 'app' ? ['plugins'] : category === 'browser' || category === 'machine' || category === 'common' || category === 'native' ? [] : mode === '/' ? ['skills'] : ['dict', 'userDict', 'files', 'skills', 'plugins']
  const loading = relevant.some(k => sources[k]?.status === 'loading')
  const errors = relevant.filter(k => sources[k]?.status === 'error')
  const goTo = (path: string[], dir: 'in' | 'out', focusKey?: string): void => {
    setNavPath(path); setNavDir(dir)
    const rows = tree ? browseRows(tree, path) : []
    const at = focusKey ? rows.findIndex(r => r.kind !== 'chat' && r.key === focusKey) : -1
    setIdx(Math.max(0, at))
  }
  const pickedIds = useMemo(() => new Set(references.filter(r => r.kind === 'chat').map(r => r.id.slice(5))), [references])
  const insert = (c: Candidate | undefined, keep = false): void => {
    if (!trigger || !c || c.disabled) return
    if (c.nav) { goTo([...curPath.slice(0, c.nav.kind === 'space' ? 0 : 1), c.nav.key], 'in'); return }
    // 已点名的对话再选一次 = 取消点名（弹层不关，方便接着连选）
    if (chatPick && c.chat && pickedIds.has(c.chat.nodeId)) {
      const r = removeMentionOf(text, options.assistantMention!.chats, c.chat.nodeId, trigger.end)
      keepIdx.current = { idx, until: Date.now() + 500 }
      setText(r.text); setDismissed(null)
      deferFocus(() => { anchorRef?.current?.focus(); anchorRef?.current?.setSelectionRange(r.caret, r.caret) })
      return
    }
    if (c.role && options.taskRoles) {
      const caret = trigger.start
      options.taskRoles.pick(c.role)
      setText(text.slice(0, caret) + text.slice(trigger.end)); setDismissed(null); onPicked?.()
      deferFocus(() => { anchorRef?.current?.focus(); anchorRef?.current?.setSelectionRange(caret, caret) })
      return
    }
    if (c.chip) options.onAddChip?.(c.chip)
    if (c.category !== 'common' && c.category !== 'native' && c.category !== 'machine' && c.category !== 'role') setPickedReferences(cur => [...cur.filter(r => r.id !== c.id), referenceFromCandidate(c)].slice(-PICKED_MAX))
    // 选中一个可接的插件：先把它接进对话（宿主做；失败时宿主自己在工具栏上说原因）；选中已接着的：打开 / 切到它的面板；再照常插一句引用
    if (c.attachPluginId) void options.attachPlugin?.(c.attachPluginId)
    else if (c.openPluginId) options.openPlugin?.(c.openPluginId)
    const next = insertCandidate(text, trigger, c)
    // Shift 选中：插完马上再起一个 @，弹层留在原来那一级，接着挑下一个
    if (keep && chatPick) {
      const again = next.text.slice(0, next.caret) + '@' + next.text.slice(next.caret)
      keepIdx.current = { idx, until: Date.now() + 500 }
      setText(again); setDismissed(null); onPicked?.()
      deferFocus(() => { anchorRef?.current?.focus(); anchorRef?.current?.setSelectionRange(next.caret + 1, next.caret + 1); setSelection([next.caret + 1, next.caret + 1]) })
      return
    }
    setText(next.text); setDismissed({ mode: trigger.mode, start: trigger.start }); onPicked?.()
    deferFocus(() => { anchorRef?.current?.focus(); anchorRef?.current?.setSelectionRange(next.caret, next.caret) })
  }
  const activate = (marker: '@' | '/'): void => {
    const el = anchorRef?.current
    const start = el?.selectionStart ?? text.length, end = el?.selectionEnd ?? start
    if (marker === '/' && text.trim()) { el?.focus(); return }
    const lead = marker === '@' && start > 0 && !/[\s（(，,。:：]/.test(text[start - 1]) ? ' ' : ''
    setText(text.slice(0, start) + lead + marker + text.slice(end)); setDismissed(null); setFocused(true)
    const caret = start + lead.length + 1
    deferFocus(() => { el?.focus(); el?.setSelectionRange(caret, caret); setSelection([caret, caret]) })
  }
  // Selection only fills. An explicit send invokes the existing control without a model call.
  const consumeCommand = (): boolean => {
    const match = HOST_SLASH_RE.exec(text)
    if (!match || !commands.some(c => c.name === match[1])) return false
    cancelAnimationFrame(focusFrame.current)
    const cmd = match[1]
    if (cmd === 'mention') {
      setText('@')
      deferFocus(() => { anchorRef?.current?.focus(); anchorRef?.current?.setSelectionRange(1, 1); setSelection([1, 1]); setDismissed(null) })
      return true
    }
    const root = anchorRef?.current?.closest('.ac-input-wrap, .ac-composer-box') ?? anchorRef?.current?.parentElement
    const labels = cmd === 'model' ? [t('chat.startupModel.ariaModel'), t('chat.slash.chatModelAria')] : [t('chat.slash.startupEffortAria'), t('chat.effort.aria')]
    if (cmd === 'compact') options.compact?.()
    else {
      const control = labels.map(label => root?.querySelector<HTMLElement>('[aria-label="' + label + '"]')).find(Boolean)
      if (!control) { root?.dispatchEvent(new Event('composer-settings-open')); setText(''); return true }
      control.focus()
    }
    setText(''); return true
  }
  // 菜单真的摆在屏幕上才算打开（键盘才归它）。放宽出来的触发（紧贴着字的 @、句中的 /）没有候选时不弹：
  // 邮箱、路径、网址一敲就跳个「无匹配」的框、还吞掉回车，比放宽之前更糟
  const open = active && (only && mode !== '@' ? hits.length > 0 : pickerOpens(trigger, hits.length))
  const handleKey = (e: KeyboardEvent): boolean => {
    // 输入法组字期间一个键都不抢（方向键选候选词、回车上屏）；Shift 只有「Shift+Enter 连选」一种用法
    if (!open || isImeComposing(e) || e.ctrlKey || e.metaKey || e.altKey || (e.shiftKey && !(chatPick && e.key === 'Enter'))) return false // ime-allow: 上一句先判了组字；这里的 Enter 只是放行 Shift+Enter 连选
    // Esc：只关菜单、原样保留输入（同一个触发之后不再弹，见上面的 dismissed）
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDismissed({ mode: trigger!.mode, start: trigger!.start }); return true }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setIdx(hits.length ? (safeIdx + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length : 0); return true }
    if (chatPick && tree && query === '') {
      // 浏览态：→ 进入下一级（只有空间 / 项目行能进）；← / ⌫ 回上一级（已在起点就不管，⌫ 照常删掉 @）
      if (e.key === 'ArrowRight' && hits[safeIdx]?.nav) { e.preventDefault(); insert(hits[safeIdx]); return true }
      if (e.key === 'ArrowLeft' || e.key === 'Backspace') {
        const up = upPath(tree, curPath)
        if (up) { e.preventDefault(); goTo(up, 'out', curPath[curPath.length - 1]); return true }
      }
    }
    if ((isCommitEnter(e) || e.key === 'Tab') && hits.length) { e.preventDefault(); insert(hits[safeIdx], e.shiftKey); return true }
    return false
  }
  const dismissAt = (value: string, caret: number): void => { const at = triggerAt(value, caret, caret, commandNames); if (at) setDismissed({ mode: at.mode, start: at.start }) }
  const inputProps = { 'aria-expanded': open, 'aria-controls': open ? id : undefined, 'aria-activedescendant': open && hits.length ? id + '-' + safeIdx : undefined, 'aria-autocomplete': 'list' as const, onSelect: syncSelection, onBlur: () => setFocused(false), onClick: syncSelection, onKeyUp: syncSelection }
  const crumbs = tree ? crumbsOf(tree, curPath, t('assistant.mention.root')) : []
  const announce = !chatPick || !tree ? '' : searching ? t('assistant.mention.announce.search', { n: matched.length }) : curPath.length === 0 ? t('assistant.mention.announce.root', { n: tree.spaces.length }) : curPath.length === 1 ? t('assistant.mention.announce.space', { name: crumbs[1]?.label ?? '', n: resolvePath(tree, curPath).space?.projects.length ?? 0 }) : t('assistant.mention.announce.project', { name: crumbs[2]?.label ?? '', n: hits.length })
  return { references, picked: { value: pickedReferences, set: setPickedReferences } as PickedReferences, agentName: options.agentName ?? '', open, chatMode: chatPick, hasQuery: !!trigger?.query, searching, query, crumbs, navDir, navKey: curPath.join('/'), pickedIds, announce, goTo: (path: string[]) => goTo(path, path.length < curPath.length ? 'out' : 'in'), total: matched.length, hits, shown, idx: safeIdx, setIdx, pick: (i: number, keep?: boolean) => insert(hits[i], keep), anchorRef, handleKey, category, setCategory: (c: Category) => { setCategory(c); setIdx(0) }, categories, mode, loading, errors, retry: () => setRetry(n => n + 1), close: () => { if (trigger) setDismissed({ mode: trigger.mode, start: trigger.start }) }, /** 程序放进来的字（粘贴带源数据 / ↑ 召回）落完光标正好停在 `@图片1` 后面：不是用户在找东西，这一处不弹菜单——弹了还会把接着按的 ↑ / ↓ 吃掉。用户自己打的照弹 */ dismissAt, /** ↑ 召回用：当场生效。晚一拍的话，紧跟着的回车会被还开着的菜单当成「选中这一行」 */ dismissEnd: (value: string) => flushSync(() => dismissAt(value, value.length)), id, inputProps, activate, consumeCommand, syncSelection }
}
export type SlashPickerState = ReturnType<typeof useSlashPicker>
export function SlashList(s: SlashPickerState): JSX.Element | null {
  const t = useT()
  const [present, setPresent] = useState(s.open)
  const [shown, setShown] = useState(false)
  const previous = useRef(s)
  if (s.open) previous.current = s
  const display = s.open ? s : previous.current
  const popupRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (s.open) { setPresent(true); const f = requestAnimationFrame(() => setShown(true)); return () => cancelAnimationFrame(f) }
    setShown(false); const t = setTimeout(() => setPresent(false), DUR_MED_MS); return () => clearTimeout(t)
  }, [s.open])
  useLayoutEffect(() => { if (popupRef.current) popupRef.current.inert = !s.open }, [s.open, present])
  const [pos, setPos] = useState<ReturnType<typeof popupPosition>>(null)
  const [detail, setDetail] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => setDetail(false), [s.category, s.idx])
  useLayoutEffect(() => {
    if (!s.open) return
    let frame = 0, last = ''
    const update = (): void => {
      const el = s.anchorRef?.current
      const next = el && document.activeElement === el ? popupPosition(composerFrameOf(el).getBoundingClientRect(), innerWidth, innerHeight, 420, s.chatMode ? 0 : 420) : null
      const key = JSON.stringify(next)
      if (key !== last) { last = key; setPos(next) }
      frame = requestAnimationFrame(update)
    }
    update(); return () => cancelAnimationFrame(frame)
  }, [s.anchorRef, s.open])
  // 高亮滑到当前行。键盘 / 打字换的行滚到看得见；鼠标指到的不滚 —— 指到只露半截的行，列表自己动起来会把它顶走
  const hovered = useRef(-1), litRow = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const view = listRef.current, list = view?.querySelector<HTMLElement>('[role="listbox"]')
    const row = list?.querySelector<HTMLElement>('[data-index="' + s.idx + '"]') ?? null
    const byHover = hovered.current === s.idx
    if (byHover) hovered.current = -1
    if (!s.open || !view || !list || (litRow.current === row && (!row || row.hasAttribute('data-hl')))) return
    litRow.current = row
    const slid = slideTo(list, row, { controlled: true })
    if (row && !byHover) revealRow(view, list, row, slid)
  })
  // 键盘翻页后鼠标停着不动也会收到一次「进了新行」（行滚到它底下了），不认；真动一下才接手
  const point = (i: number): void => { if (lastInput() !== 'pointer' || i === s.idx) return; hovered.current = i; s.setIdx(i) }
  const pointProps = (i: number): { onMouseEnter: () => void; onMouseMove: () => void } => ({ onMouseEnter: () => point(i), onMouseMove: () => point(i) })
  // 接不上的行为什么接不上：「{agent} 的对话接不了插件」要点名当下这家（P2c-2 任务 9），其余提示没有占位符、原样显示
  const blockedText = (key: string): string => t(key as Parameters<typeof t>[0], { agent: display.agentName })
  if (!present || !pos) return null
  const selected = display.hits[display.idx]
  if (display.chatMode) {
    const rows = display.hits
    const countText = (r: NonNullable<(typeof rows)[number]['nav']>): string => [r.kind === 'space' ? t('assistant.mention.nProj', { n: r.childCount }) : '', t('assistant.mention.nChats', { n: r.count }), r.running ? t('assistant.mention.nRunning', { n: r.running }) : ''].filter(Boolean).join(' · ')
    const crumbs = display.searching ? [{ label: t('assistant.mention.root'), path: [] as string[], clickable: false, current: false }, { label: t('assistant.mention.searchCrumb', { q: display.query }), path: [] as string[], clickable: false, current: true }] : display.crumbs
    return createPortal(<div ref={popupRef} className="ac-mentions ac-mentions-motion ac-mentions-chats" data-rp-portal="" data-open={shown && s.open} aria-hidden={!s.open} style={{ ...pos, position: 'fixed' }} onMouseDown={e => e.preventDefault()}>
      <div className="ac-mentions-head ac-mentions-crumbs">
        <nav aria-label={t('assistant.mention.crumbAria')}><ol>{crumbs.map((c, i) => <li key={i}>
          {i > 0 && <span className="ac-mentions-sep" aria-hidden="true">›</span>}
          {c.clickable ? <button type="button" onClick={() => s.goTo(c.path)}>{c.label}</button> : <span className="ac-mentions-crumb" aria-current={c.current ? 'location' : undefined}>{c.label}</span>}
        </li>)}</ol></nav>
        <button type="button" aria-label={t('chat.slash.closeAria')} onClick={s.close}>×</button>
      </div>
      <div className="ac-mentions-results" ref={listRef}>
        {!rows.length && <div className="ac-mentions-empty">{display.searching ? t('assistant.mention.noMatch') : display.crumbs.length <= 1 && !display.hasQuery && display.total === 0 ? t('assistant.mention.empty') : t('assistant.mention.emptyLevel')}</div>}
        <div role="listbox" id={display.id} aria-label={t('chat.slash.listAria')} key={display.navKey + (display.searching ? '/search' : '')} className="ac-mentions-level" data-dir={display.searching ? undefined : display.navDir ?? undefined}>{rows.map((c, i) => <div key={c.id}>
          {c.pinned && <div className="ac-mentions-group">{t('assistant.mention.pinned')}</div>}
          {c.nav ? <div role="option" id={display.id + '-' + i} data-index={i} data-nav={c.nav.kind} aria-selected={display.idx === i} aria-label={[c.name, countText(c.nav), c.nav.attention ? t(c.nav.attention === 'needsYou' ? 'assistant.mention.needsYouAria' : 'assistant.mention.runningAria') : ''].filter(Boolean).join(', ')} className={'ac-mentions-row ac-mentions-navrow' + (display.idx === i ? ' on' : '')} {...pointProps(i)} onClick={() => s.pick(i)}>
            <span className="ac-mentions-glyph" aria-hidden="true">{c.nav.kind === 'space' ? '▣' : '▤'}</span>
            <span className="ac-mentions-copy"><strong>{c.name}</strong><small>{countText(c.nav)}</small></span>
            {c.nav.attention && <span className="ac-mention-attn" data-attn={c.nav.attention} aria-hidden="true"><i /></span>}
            <span className="ac-mention-chev" aria-hidden="true">›</span>
          </div> : <div role="option" id={display.id + '-' + i} data-index={i} data-picked={c.chat && display.pickedIds.has(c.chat.nodeId) ? '' : undefined} aria-selected={display.idx === i} className={'ac-mentions-row' + (display.idx === i ? ' on' : '')} {...pointProps(i)} onClick={(e) => s.pick(i, e.shiftKey)} title={[c.chat && chatPathOf(c.chat), c.chat?.cli, c.chat?.ask].filter(Boolean).join(' · ')}>
            <span className="ac-mentions-glyph">{c.chat?.cli === 'claude' ? <ClaudeIcon size={14} /> : c.chat?.cli === 'codex' ? <CodexIcon size={14} /> : <MessageIcon size={14} />}</span>
            <span className="ac-mentions-copy">
              {(display.searching || c.pinned) && c.chat && chatPathOf(c.chat, false) && <small className="ac-mention-context">{chatPathOf(c.chat, false)}</small>}
              <strong>{c.name}</strong>
              <small>{c.description}</small>
            </span>
            {c.chat && display.pickedIds.has(c.chat.nodeId) && <span className="ac-mention-check" role="img" aria-label={t('assistant.mention.picked')}>✓</span>}
            {c.chat && <span className="ac-mention-status" data-status={c.chat.status}><i aria-hidden="true" />{t(('assistant.mention.status.' + c.chat.status) as Parameters<typeof t>[0])}</span>}
          </div>}
        </div>)}</div>
      </div>
      <div className="ac-mentions-sr" role="status" aria-live="polite">{display.announce}</div>
      <div className="ac-mentions-foot"><span>{display.searching ? t('assistant.mention.footSearch') : t('assistant.mention.footBrowse')}</span><span>{t('chat.slash.total', { n: display.total })}</span></div>
    </div>, document.body)
  }
  return createPortal(<div ref={popupRef} className="ac-mentions ac-mentions-motion" data-open={shown && s.open} aria-hidden={!s.open} style={{ ...pos, position: 'fixed' }} onMouseDown={e => e.preventDefault()}>
    <div className="ac-mentions-head"><strong>{display.mode === '@' ? t('chat.slash.headMention') : t(s.categories.length ? 'chat.slash.headCommand' : 'chat.slash.headOnlyCommand')}</strong><button type="button" aria-label={t('chat.slash.closeAria')} onClick={s.close}>×</button></div>
    <div className="ac-mentions-body">{s.categories.length > 0 && <nav aria-label={t('chat.slash.catAria')}>{display.categories.map(c => <button type="button" key={c} aria-pressed={display.category === c} onClick={() => s.setCategory(c)}>{categoryLabel(c)}</button>)}</nav>}
      <div className="ac-mentions-results" ref={listRef}>
        {(display.loading || display.errors.length > 0) && <div className="ac-mentions-status" role="status">
          <span>{display.errors.length ? t('chat.slash.srcFailed', { list: display.errors.map(k => t(({dict:'chat.slash.srcDict',userDict:'chat.slash.srcUserDict',files:'chat.slash.srcFiles',skills:'chat.slash.srcSkills',plugins:'chat.slash.srcPlugins'} as const)[k])).join(t('chat.slash.listSep')) }) : t('chat.slash.loading')}{display.errors.length > 0 && display.loading ? t('chat.slash.partialLoading') : ''}</span>
          {display.errors.length > 0 && <button type="button" onClick={s.retry}>{t('chat.slash.retry')}</button>}
        </div>}
        {!display.loading && !display.hits.length && <div className="ac-mentions-empty">{t('chat.slash.noMatch')}<small>{display.category === 'browser' ? t('chat.slash.hintBrowser') : display.category === 'file' || display.category === 'folder' ? t('chat.slash.hintFiles') : t('chat.slash.hintTry')}</small></div>}
        <div role="listbox" id={display.id} aria-label={t('chat.slash.listAria')}>{display.hits.slice(0, display.shown).map((c, i) => <div key={c.id}>
          {c.category === 'dict' && (i === 0 || display.hits[i - 1].preloaded !== c.preloaded) && <div className="ac-mentions-group">{c.preloaded ? t('chat.slash.groupPreloaded') : t('chat.slash.groupAll')}</div>}
          {display.mode === '@' ? (() => {
            // @ 候选（2026-11-19）：文件只显示文件名，第二行（路径 / 说明）悬停或键盘选中才出现；行首与右侧芯片按引用类型换图标。
            // 图标与插入后的芯片同一张表（referenceIconKind），菜单里看到什么、插进去就是什么。规则在 mentionRowModel.ts
            const kind = c.imagePath || c.id.startsWith('img:') ? 'image' : c.category
            const row = mentionRowText(c.id.startsWith('img:') ? { ...c, category: 'image-ref' } : c, display.hits, display.query)
            const icon = referenceIconKind(kind, c.imagePath ?? c.name)
            const tip = c.disabled ? blockedText(c.disabled) : c.dim ? blockedText(c.dim) : c.openPluginId ? t('chat.picker.pluginOpenTip') : c.attachPluginId ? t(c.panelOnly ? 'chat.picker.pluginOpenTip' : 'chat.picker.pluginAttachTip') : undefined
            return <div role="option" id={display.id + '-' + i} data-index={i} data-kind={kind} data-fold={row.pinned || !(c.disabled || row.more) ? undefined : ''} data-dim={c.dim ? '' : undefined} aria-selected={display.idx === i} aria-disabled={!!c.disabled} className={'ac-mentions-row' + (display.idx === i ? ' on' : '')} {...pointProps(i)} onClick={() => s.pick(i)} title={tip}>
              {c.plugin
                ? <span className="ac-mentions-glyph" data-logo="" aria-hidden="true"><PluginLogo name={c.plugin.name} iconDataUrl={c.plugin.iconDataUrl} brandColor={c.plugin.brandColor} eas={c.plugin.eas}size={26} radius={7} /></span>
                : c.role ? <span className="ac-mentions-glyph" data-logo="" aria-hidden="true"><RoleFace {...roleFaceOf(c.role)} size={24} /></span>
                : <span className="ac-mentions-glyph" aria-hidden="true"><SemanticIcon kind={icon} size={14} /></span>}
              <span className="ac-mentions-copy"><strong>{row.title}{row.hint && <span className="ac-mentions-hint"> · {row.hint}</span>}</strong>{(c.disabled || row.more) && <small className="ac-mentions-more">{c.disabled ? blockedText(c.disabled) : row.more}</small>}</span>
              <span className="ui-chip ac-mentions-type">{c.plugin ? <PluginLogo name={c.plugin.name} iconDataUrl={c.plugin.iconDataUrl} brandColor={c.plugin.brandColor} eas={c.plugin.eas}size={12} radius={3} /> : <SemanticIcon kind={icon} size={12} />}{c.preloaded ? t('chat.slash.badgeAlt') : kind === 'image' ? referenceLabel('image') : categoryLabel(c.category)}</span>
            </div>
          })() : <div role="option" id={display.id + '-' + i} data-index={i} aria-selected={display.idx === i} aria-disabled={!!c.disabled} className={'ac-mentions-row' + (display.idx === i ? ' on' : '')} {...pointProps(i)} onClick={() => s.pick(i)} title={c.disabled ? blockedText(c.disabled) : c.openPluginId ? t('chat.picker.pluginOpenTip') : c.attachPluginId ? t(c.panelOnly ? 'chat.picker.pluginOpenTip' : 'chat.picker.pluginAttachTip') : c.description}>
            <span className="ac-mentions-glyph">{c.category === 'dict' ? '▤' : c.category === 'common' || c.category === 'native' ? '/' : c.category === 'skill' ? '✧' : '@'}</span><span className="ac-mentions-copy"><strong>{c.name}</strong>{(c.category !== 'native' || c.description) && <small>{c.disabled ? blockedText(c.disabled) : c.description}</small>}</span>{s.categories.length > 0 && <span className="ac-mentions-kind">{c.preloaded ? t('chat.slash.badgeAlt') : categoryLabel(c.category)}</span>}
          </div>}
        </div>)}</div>
      </div>
    </div>
    {detail && selected?.chip && <div className="ac-mentions-detail"><strong>{selected.name}</strong><p>{selected.chip.text}</p><button type="button" onClick={() => s.pick(display.idx)}>{t('chat.slash.insertRef')}</button></div>}
    <div className="ac-mentions-foot"><span>{t('chat.slash.footKeys')}</span>{selected?.chip && <button type="button" onClick={() => setDetail(v => !v)}>{detail ? t('chat.slash.hidePreview') : t('chat.slash.showPreview')}</button>}<span>{display.total > 200 ? t('chat.slash.top200') : t('chat.slash.total', { n: display.total })}</span></div>
  </div>, document.body)
}
