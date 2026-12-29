import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../../store'
import type { AgentRole, AgentProbe, HarnessId, RoleCaps } from '../../../../shared/types'
import { capMatrix, HARNESSES, harnessLabel, capLabel, levelLabel, howText } from '../../../../shared/roleBinding'
import { isBuiltinAgentId } from '../../../../shared/agentIds'
import { chosenAcpAgents } from '../agentChat/chosenAcp.ts'
import { kindForModels, matrixColumns, openingColumns, pinnedAcp, rememberClis } from './roleEditorAgents.ts'
import { getProbe } from './agentProbe.ts'
import { CloseIcon, PencilIcon, TrashIcon, UndoIcon } from '../../ui/Icons'
import { roleContractHint } from './roleDefaults'
import { rich } from './pluginRich'
import { useT } from '../../i18n.ts'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import { isImeComposing } from '../../ui/imeEnter.ts'
import { wrapTab } from '../../ui/focusNav'
import { roleText } from '../../roleText'
import { PopExit } from '../../ui/PopExit'
import { Popover } from '../../ui/Popover'
import type { DismissReason } from '../../ui/popoverModel'
import { RoleFace } from '../../ui/mascot/RoleFace'
import { roleFaceOf } from '../../ui/mascot/roleFaceOf.ts'
import { RoleLookFields } from './RoleLookFields'
import { lookShown } from './roleLookModel.ts'

type Kind = import('../../../../shared/agentIds').BuiltinAgentId

const EFFORT_KEYS: Record<string, I18nKey> = {
  off: 'panels.role.effortOff',
  minimal: 'panels.role.effortMinimal',
  low: 'panels.role.effortLow',
  medium: 'panels.role.effortMedium',
  high: 'panels.role.effortHigh',
  xhigh: 'panels.role.effortXhigh',
  max: 'panels.role.effortMax'
}

const OMP_THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

function EditorGroup({fold,label,children}:{fold:boolean;label:string;children:React.ReactNode}):JSX.Element {
  return fold ? <details className="nrc-editor-group"><summary>{label}</summary>{children}</details> : <>{children}</>
}

/** 多于三列时，表格放进横着能滚的框里：编辑器的宽度不变，左边「哪一条」那列钉住（canvas.css）。三列就是原来那张表，外面什么都不多。
 *  真的滚得动时写上 tabIndex：能滚、里面又没有可点的东西的框，Chromium 自己就会放进 Tab 顺序，而编辑器的 Tab 循环（wrapTab）只认得写了 tabindex 的 ——
 *  不写的话焦点一停到框上，下一下 Tab 就被拉回头一个按钮，后面的全到不了。放得下、不用滚时浏览器不停，这里也不写，免得多停一下。
 *  量出来的、不按列数猜：四列平时放得下，界面放大或窗口很窄时一样要滚 */
function MatrixFrame({ wide, label, children }: { wide: boolean; label: string; children: React.ReactNode }): JSX.Element {
  const frame = useRef<HTMLDivElement>(null)
  const [scrolls, setScrolls] = useState(false)
  useLayoutEffect(() => {
    const box = frame.current
    if (!box) return
    const measure = (): void => setScrolls(box.scrollWidth > box.clientWidth)
    measure()
    const watch = new ResizeObserver(measure)
    // 框随窗口变，表随列数变，两个都看
    for (const el of [box, ...box.children]) watch.observe(el)
    return () => watch.disconnect()
  }, [wide])
  return wide ? <div ref={frame} className="re-matrix-scroll" role="region" aria-label={label} tabIndex={scrolls ? 0 : undefined}>{children}</div> : <>{children}</>
}

export function CanvasRoleEditor({
  roleId,
  onSaved,
  onClose
}: {
  /** 空串 = 新建 */
  roleId: string
  onSaved?: (id:string,useInChat:boolean)=>void|Promise<void>
  onClose: () => void
}): JSX.Element | null {
  const tr = useT()
  const nameInput=useRef<HTMLInputElement>(null)
  // 新建角色（没有 original）一律先把光标放进名字栏：第一件事就是起名
  useEffect(()=>{if(onSaved||!original)nameInput.current?.focus({preventScroll:true})},[])
  const effortLabel = (x: string): string => (EFFORT_KEYS[x] ? tr(EFFORT_KEYS[x]) : x)
  const roles = useStore((s) => s.roles)
  const saveRoles = useStore((s) => s.saveRoles)
  const resetRoles = useStore((s) => s.resetRoles)
  const [probe, setProbe] = useState<AgentProbe | null>(null)
  // 本机实际配了哪些 Codex MCP server —— 摆出来让用户点，别让他手打
  const [servers, setServers] = useState<string[]>([])
  // Codex 的配置目录，经 IPC 取一次——能力矩阵靠它判断 imageGen 在 Codex 上能不能升到 hard
  // （摘得掉 imagegen 系统 skill），拿不到就只能显示成 degraded
  const [codexHome, setCodexHome] = useState<string | undefined>(undefined)
  // 能力矩阵的列：内置三家，加上亲手选过的新 agent。先照上次看到的列表画，免得列表一到整张表跳高
  const [columns, setColumns] = useState<readonly HarnessId[]>(() => openingColumns(chosenAcpAgents()))
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  // 手写框默认收着 —— 点选够用了。已经写过自定义规则的角色打开就展开，否则那些规则藏着看不见
  const [showRaw, setShowRaw] = useState(false)
  // 名片上的大头像：点它弹出「头像 / 颜色」的浮层（只有自建角色的头像是按钮）
  const lookAnchor = useRef<HTMLButtonElement>(null)
  const [lookOpen, setLookOpen] = useState(false)
  const uid = useId().replace(/[^A-Za-z0-9]/g, '')
  const titleId = 're-title-' + uid, lookPopId = 're-look-pop-' + uid
  // 浮层开着时在遮罩上按下鼠标：Popover 在 pointerdown 就把浮层收了（并且已经提交），紧跟着的 mousedown 才冒到遮罩，
  // 那时 lookOpen 已经是 false，分不出「这一下是来收浮层的」（评审 2026-11-27）。被「点了外面」收起时记一笔，
  // 遮罩看到这一笔就只当这一下收了浮层 —— 和 Esc 一样分层。只管同一次按下：下一轮任务就清掉
  const lookJustClosed = useRef(false)
  const closeLook = (why: DismissReason): void => {
    if (why === 'outside') { lookJustClosed.current = true; setTimeout(() => { lookJustClosed.current = false }, 0) }
    setLookOpen(false)
  }

  const original = useMemo(
    () => roles.find((r) => r.id === roleId) ?? null,
    // 只在打开时取一次原始值：保存后 roles 会变，不该把用户正在编辑的内容冲掉
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roleId]
  )
  const [draft, setDraft] = useState<AgentRole>(
    () =>
      original ?? {
        // 新建：id 用时间戳兜底唯一；用户改名字不改 id，避免绑了这个角色的终端失联
        id: 'custom-' + Math.random().toString(36).slice(2, 8),
        name: '',
        desc: '',
        group: 'output',
        color: '#a3a3a3',
        kind: 'auto',
        model: {},
        effort: {},
        contract: ''
      }
  )
  /** 协作栏里可选的别的角色（不能选自己：自己派自己 = 无限递归） */
  const others = roles.filter((r) => r.id !== draft.id)
  /** 多选：点一下加入 / 移出；到上限后不再加入 */
  const toggle = (list: string[] | undefined, id: string, max: number): string[] => {
    const cur = list ?? []
    return cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= max ? cur : [...cur, id]
  }

  // 已经写过自定义规则的角色：打开就把手写框展开，否则那几条规则等于藏起来了
  useEffect(() => {
    if (original?.raw?.claude?.deny?.length) setShowRaw(true)
  }, [original])

  useEffect(() => {
    let live = true
    void getProbe().then((p) => live && setProbe(p))
    void window.api.agent.codexServers().then((v) => live && setServers(v))
    void window.api.agent.codexHome().then((v) => live && setCodexHome(v))
    // 矩阵要不要多出新 agent 的列：只看亲手选过的。一家都没选过就不去问列表；问不到当成一家都没有
    //（别留着上次那几列：可能是开关关掉之前的）
    const chosen = chosenAcpAgents()
    if (chosen.length) void window.api.agentChat.listClis().catch(() => []).then((list) => { rememberClis(list); if (live) setColumns(matrixColumns(list, chosen)) })
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || isImeComposing(e)) return
      e.stopPropagation()
      // 头像 / 颜色的浮层开着：这一下只收浮层，焦点回到头像上；再按一次才轮到关编辑器
      if (lookOpen) { setLookOpen(false); lookAnchor.current?.focus(); return }
      if (!busy) onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose,busy,lookOpen])

  const set = (patch: Partial<AgentRole>): void => setDraft((d) => ({ ...d, ...patch }))
  const setPer = (field: 'model' | 'effort', k: Kind, v: string): void =>
    setDraft((d) => ({ ...d, [field]: { ...(d[field] ?? {}), [k]: v || undefined } }))
  const setCap = (k: 'write' | 'shell' | 'imageGen', off: boolean): void =>
    setDraft((d) => {
      const caps = { ...(d.caps ?? {}) }
      if (off) caps[k] = false
      else delete caps[k]
      return { ...d, caps: Object.keys(caps).length ? caps : undefined }
    })
  /** 改 caps.mcp 的某一列；空了就把 mcp / caps 整个收掉，保持「缺省即允许」 */
  const withMcp = (d: AgentRole, field: 'denyServers' | 'denyTools', list: string[]): AgentRole => {
    const mcp: NonNullable<RoleCaps['mcp']> = { ...(d.caps?.mcp ?? {}) }
    if (list.length) mcp[field] = list
    else delete mcp[field]
    const caps: RoleCaps = { ...(d.caps ?? {}) }
    if (mcp.denyServers || mcp.denyTools) caps.mcp = mcp
    else delete caps.mcp
    return { ...d, caps: Object.keys(caps).length ? caps : undefined }
  }
  const setMcp = (field: 'denyServers' | 'denyTools', list: string[]): void => setDraft((d) => withMcp(d, field, list))
  const lines = (text: string): string[] => text.split('\n').map((x) => x.trim()).filter(Boolean)
  /** 点一下切换某个 server。**必须在函数式更新里读当前值**（连点两个 chip 的旧 bug） */
  const toggleServer = (name: string): void =>
    setDraft((d) => {
      const cur = d.caps?.mcp?.denyServers ?? []
      return withMcp(d, 'denyServers', cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name])
    })
  const setRawClaude = (text: string): void =>
    setDraft((d) => {
      const deny = lines(text)
      const raw = { ...(d.raw ?? {}), claude: deny.length ? { deny } : undefined }
      if (!raw.claude) delete raw.claude
      return { ...d, raw: Object.keys(raw).length ? raw : undefined }
    })

  const commit = async (next: AgentRole[], useInChat = false): Promise<void> => {
    if(busy)return
    setBusy(true)
    try {
      const problem=await saveRoles(next)
      if(problem){setErr(problem);return}
      if(onSaved)await onSaved(draft.id,useInChat)
      else onClose()
    } catch {setErr(tr('misc.common.saveFailed'))}
    finally {setBusy(false)}
  }
  const onSave = (useInChat = false): void => {
    if(!draft.name.trim()){setErr(tr('panels.role.nameEmpty'));return}
    const exists=roles.some(r=>r.id===draft.id)
    void commit(exists?roles.map(r=>r.id===draft.id?draft:r):[...roles,draft],useInChat)
  }
  const onDelete = (): void => void commit(roles.filter((r) => r.id !== draft.id))

  const rawDeny = draft.raw?.claude?.deny ?? []
  const denyServers = draft.caps?.mcp?.denyServers ?? []
  const denyTools = draft.caps?.mcp?.denyTools ?? []
  // Startup preview: never claim a guard has already been installed.
  const matrix = capMatrix({ caps: draft.caps, raw: draft.raw }, { knownMcpServers: servers, codexHome }, columns)

  const kinds: { k: HarnessId | 'auto'; label: string; note: string }[] = [
    { k: 'auto', label: tr('panels.role.kindAuto'), note: tr('panels.role.kindAutoNote') },
    { k: 'claude', label: 'Claude', note: tr('panels.role.kindPinned') },
    { k: 'codex', label: 'Codex', note: tr('panels.role.kindPinned') },
    { k: 'omp', label: tr('panels.role.nativeHarness'), note: tr('panels.role.kindPinnedOmp') }
  ]
  /** 备选：钉的那家没装 / 没登录时退到哪。没钉（auto）时不需要 */
  const fallbacks: { v: HarnessId | undefined; label: string; note?: string }[] = [
    { v: undefined, label: tr('panels.role.fallbackNone') },
    ...(['claude', 'codex', 'omp'] as const)
      .filter((h) => h !== draft.kind)
      .map((h) => ({ v: h, label: h === 'omp' ? tr('panels.role.nativeHarness') : h === 'claude' ? 'Claude' : 'Codex' }))
  ]
  // 打开时卡上就写着新 agent：只把那一项补在末尾（看得见、存得住，换掉了也还能点回来），并说明派活不会派给它。
  // 别的新 agent 不加进来：这一栏管的是 AI 角色协作派给谁，那里只派内置三家（见 roleEditorAgents.ts）
  const notFor = (names: string[]): string => tr('panels.role.kindNotAssigned', { name: names.join(tr('chat.acp.listSep')) })
  const wasKind = pinnedAcp(original?.kind), wasFallback = draft.kind === 'auto' ? null : pinnedAcp(original?.fallback)
  if (wasKind) kinds.push({ k: wasKind, label: harnessLabel(wasKind), note: notFor([harnessLabel(wasKind)]) })
  if (wasFallback && wasFallback !== draft.kind) fallbacks.push({ v: wasFallback, label: harnessLabel(wasFallback), note: notFor([harnessLabel(wasFallback)]) })
  const outside = [...new Set([wasKind, wasFallback])].filter((h): h is HarnessId => h !== null)
  const notAssigned = outside.length ? notFor(outside.map(harnessLabel)) : ''

  const pinned = kindForModels(draft.kind)
  const perKind = (k: Kind): JSX.Element => {
    const disabled = pinned !== 'auto' && pinned !== k
    if (k === 'omp') {
      return (
        <div className={`re-kind${disabled ? ' off' : ''}`} key={k}>
          <div className="re-kind-name">{tr('panels.role.nativeHarness')}</div>
          <input
            value={draft.model?.omp ?? ''}
            onChange={(e) => setPer('model', 'omp', e.target.value)}
            placeholder={tr('panels.role.ompModelPh')}
            disabled={disabled}
          />
          <select
            value={draft.effort?.omp ?? ''}
            onChange={(e) => setPer('effort', 'omp', e.target.value)}
            disabled={disabled}
          >
            <option value="">{tr('panels.role.defaultEffort')}</option>
            {OMP_THINKING.map((x) => (
              <option key={x} value={x}>
                {effortLabel(x)}
              </option>
            ))}
          </select>
        </div>
      )
    }
    const models = probe?.[k].models ?? []
    const efforts = probe?.[k].efforts ?? []
    return (
      <div className={`re-kind${disabled ? ' off' : ''}`} key={k}>
        <div className="re-kind-name">{{ claude: 'Claude', codex: 'Codex', omp: tr('panels.role.nativeHarness') }[k]}</div>
        <select
          value={draft.model?.[k] ?? ''}
          onChange={(e) => setPer('model', k, e.target.value)}
          disabled={disabled}
        >
          <option value="">{tr('panels.role.defaultModel')}</option>
          {models.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select
          value={draft.effort?.[k] ?? ''}
          onChange={(e) => setPer('effort', k, e.target.value)}
          disabled={disabled}
        >
          <option value="">{tr('panels.role.defaultEffort')}</option>
          {efforts.map((x) => (
            <option key={x} value={x}>
              {effortLabel(x)}
            </option>
          ))}
        </select>
      </div>
    )
  }

  // 名片上头像后面那圈很淡的光：用的是头像在这套主题下真正显示的颜色（和浮层里的色相滑杆同一份）
  const shown = lookShown(draft.color)
  const faceVars = { '--_c-d': shown.dark, '--_c-l': shown.light } as CSSProperties

  return createPortal(
    <>
    <PopExit><div className="re-mask" data-esc-claim="" onMouseDown={()=>{if(lookJustClosed.current){lookJustClosed.current=false;return}if(!busy)onClose()}}>
      {/* 浮层挂在 body 下、在这个模态面板外面：读屏会把模态外的东西当背景藏掉，所以开着时用 aria-owns 认领它 */}
      <div className="re-panel" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-owns={lookOpen ? lookPopId : undefined} data-testid="role-template-editor" onKeyDown={e=>{if(e.key==='Tab')wrapTab(e,e.currentTarget)}} onMouseDown={(e) => e.stopPropagation()}>
        <div className="re-head">
          <strong className="re-title" id={titleId}>{original ? tr('chat.roleCards.editTemplate') : tr('chat.role.newRole')}</strong>
          {draft.builtin && <span className="re-badge">{tr('panels.role.builtin')}</span>}
          <button aria-label={tr('panels.common.cancel')} disabled={busy} className="re-x ui-btn ui-btn--icon ui-btn--sm" onClick={onClose}>
            <CloseIcon size={14} />
          </button>
        </div>

        <div className="re-body">
          {/* 名片：大头像 + 名字 + 一句话说明。头像和颜色不摊在这里（渐进式披露）：自建角色点头像才弹出两页的浮层；
              内置角色的脸和颜色是固定的，头像不是按钮 */}
          <div className="re-id">
            {draft.builtin ? (
              <span className="re-id-face" style={faceVars}><RoleFace {...roleFaceOf(draft)} size={52} /></span>
            ) : (
              <button ref={lookAnchor} type="button" className="re-id-face" style={faceVars} data-testid="role-look-open" disabled={busy} aria-haspopup="dialog" aria-expanded={lookOpen} aria-label={tr('panels.role.lookChange')} data-tip={lookOpen ? undefined : tr('panels.role.lookChange')} onClick={() => setLookOpen((v) => !v)}>
                <RoleFace {...roleFaceOf(draft)} size={52} />
                <span className="re-id-edit" aria-hidden="true"><PencilIcon size={12} /></span>
              </button>
            )}
            <div className="re-id-fields">
              <input
                ref={nameInput} className="re-name"
                value={draft.name}
                onChange={(e) => set({ name: e.target.value })}
                placeholder={tr('panels.role.namePh')}
                aria-label={tr('panels.role.namePh')} data-testid="role-editor-name"
              />
              <input
                className="re-id-desc"
                value={draft.desc}
                onChange={(e) => set({ desc: e.target.value })}
                placeholder={tr('panels.role.descInlinePh')}
                aria-label={tr('panels.role.descLabel')} data-testid="role-editor-desc"
              />
            </div>
          </div>

          <label className="re-field">
            <span className="re-label">{tr('panels.role.whenLabel')}</span>
            <input
              value={draft.when ?? ''}
              maxLength={120}
              onChange={(e) => set({ when: e.target.value || undefined })}
              placeholder={tr('panels.role.whenPh')}
            />
          </label>

          <div className="re-field re-grow">
            <span className="re-label">{tr('panels.role.contract')}</span>
            <textarea
              className="re-contract"
              value={draft.contract}
              onChange={(e) => set({ contract: e.target.value })}
              placeholder={roleContractHint()}
              spellCheck={false}
            />
            <span className="re-hint">{rich(tr('panels.role.contractHint'))}</span>
          </div>

          {/* 起会话时隔离到哪。**只有两档，而且不推断** —— 沿用 team_spawn 的纪律：
              系统不替你判断这个角色写不写代码，不选就是主工作区。
              存的值只有 'worktree' 与 undefined；老配置里的 'none' 按主工作区显示。 */}
          <div className="re-field">
            <span className="re-label">{tr('panels.role.sessionStart')}</span>
            <div className="re-seg">
              {([
                { v: undefined, label: tr('panels.role.isoMain'), note: tr('panels.role.isoMainNote') },
                {
                  v: 'worktree',
                  label: tr('panels.role.isoWorktree'),
                  note: tr('panels.role.isoWorktreeNote')
                }
              ] as const).map((x) => (
                <button
                  key={String(x.v)}
                  className={(draft.isolation === 'worktree' ? 'worktree' : undefined) === x.v ? 'on' : ''}
                  onClick={() => set({ isolation: x.v })}
                  data-tip={x.note}
                >
                  {x.label}
                </button>
              ))}
            </div>
            <span className="re-hint">{tr('panels.role.isoHint')}</span>
          </div>

          <EditorGroup fold={!!onSaved} label={tr('chat.roleCards.advanced')}>
          <div className="re-field">
            <span className="re-label">{tr('panels.role.modelEffort')}</span>
            <div className="re-kinds">
              {perKind('claude')}
              {perKind('codex')}
              {perKind('omp')}
            </div>
            <span className="re-hint">{rich(tr('panels.role.modelHint'))}</span>
          </div>

          <div className="re-field">
            <span className="re-label">{tr('panels.role.caps')}</span>
            <div className="re-caps">
              {(
                [
                  { k: 'write', label: capLabel('write') },
                  { k: 'shell', label: capLabel('shell') },
                  { k: 'imageGen', label: capLabel('imageGen') }
                ] as const
              ).map((it) => {
                const on = draft.caps?.[it.k] === false
                return (
                  <button key={it.k} disabled={it.k==='write'&&draft.caps?.requireLocalReadOnly===true} className={`re-chip re-cap${on ? ' on' : ''}`} onClick={() => setCap(it.k, !on)}>
                    {it.label}
                  </button>
                )
              })}
            </div>
            <label className="re-hint"><input type="checkbox" data-testid="role-strict-local" checked={draft.caps?.requireLocalReadOnly===true} onChange={e=>{const caps={...draft.caps};if(e.target.checked){caps.requireLocalReadOnly=true;caps.write=false}else delete caps.requireLocalReadOnly;set({caps})}}/> {tr('chat.roleSafety.strict')}</label>
            {/* 各家怎么落：**全部由绑定层现算**，这里一句落法都不手写。
                未点亮的行按「假设点亮」预览并压暗，用户不用先点再看。 */}
            <MatrixFrame wide={columns.length > HARNESSES.length} label={tr('panels.role.caps')}>
            <table className="re-matrix">
              <thead>
                <tr>
                  <th />
                  {columns.map((h) => (
                    <th key={h}>{harnessLabel(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.map((row) => (
                  <tr key={row.cap} className={row.active ? '' : 'off'}>
                    <th>{capLabel(row.cap)}</th>
                    {columns.map((h) => {
                      const c = row.cells[h]
                      return (
                        <td key={h}>
                          {c ? (
                            <>
                              <span className={`re-lv re-lv-${c.level}`}>{levelLabel(c.level)}</span>
                              <span className="re-how">{howText(c)}</span>
                            </>
                          ) : (
                            // 绑定层对这家没有这一条（手写规则只给写的那一家）：新 agent 的列写明「不适用」，内置的照旧
                            <span className="re-lv re-lv-none">{isBuiltinAgentId(h) ? '—' : tr('panels.role.cellNa')}</span>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            </MatrixFrame>
            <span className="re-hint">{rich(tr('panels.role.capsHint'))}</span>
            <span className="re-hint warn">{rich(tr('panels.role.capsWarn'))}</span>

            <button className="re-raw-toggle" onClick={() => setShowRaw((v) => !v)}>
              {showRaw ? tr('panels.role.rawCollapse') : tr('panels.role.rawToggle')}
              <em>{rawDeny.length ? tr('panels.role.rawCount', { n: rawDeny.length }) : tr('panels.role.rawNone')}</em>
            </button>
            {showRaw && (
              <textarea
                className="re-list"
                value={rawDeny.join('\n')}
                onChange={(e) => setRawClaude(e.target.value)}
                placeholder={tr('panels.role.rawPh')}
                spellCheck={false}
              />
            )}
          </div>

          <div className="re-field">
            <span className="re-label">{rich(tr('panels.role.denyTools'))}</span>
            <textarea
              className="re-list re-list-sm"
              value={denyTools.join('\n')}
              onChange={(e) => setMcp('denyTools', lines(e.target.value))}
              placeholder={tr('panels.role.denyToolsPh')}
              spellCheck={false}
            />
            <span className="re-hint">{rich(tr('panels.role.denyToolsHint'))}</span>
          </div>

          <div className="re-field">
            <span className="re-label">{tr('panels.role.denyServers')}</span>
            <textarea
              className="re-list re-list-sm"
              value={denyServers.join('\n')}
              onChange={(e) => setMcp('denyServers', lines(e.target.value))}
              placeholder={tr('panels.role.denyServersPh')}
              spellCheck={false}
            />
            {!!servers.length && (
              <div className="re-chips">
                <span className="re-chips-k">{tr('panels.role.configured')}</span>
                {servers.map((n) => {
                  const on = denyServers.includes(n)
                  return (
                    <button
                      key={n}
                      className={`re-chip${on ? ' on' : ''}`}
                      onClick={() => toggleServer(n)}
                    >
                      {n}
                    </button>
                  )
                })}
              </div>
            )}
            <span className="re-hint">{tr('panels.role.denyServersHint')}</span>
            <span className="re-hint warn">{rich(tr('panels.role.denyServersWarn'))}</span>
          </div>
          </EditorGroup>
          <EditorGroup fold={!!onSaved} label={tr('chat.roleCards.collaborationTitle')}>
          <p className="re-hint">{tr('chat.roleCards.collaborationHint')}</p>
          <div className="re-field">
            <span className="re-label">{tr('panels.role.cliLabel')}</span>
            <div className="re-seg">
              {kinds.map((x) => (
                <button
                  key={x.k}
                  className={draft.kind === x.k ? 'on' : ''}
                  // 换钉的那家时，备选若和它撞了就清掉（同一家当备选没有意义）
                  onClick={() => set({ kind: x.k, ...(draft.fallback === x.k ? { fallback: undefined } : {}) })}
                  data-tip={x.note}
                >
                  {x.label}
                </button>
              ))}
            </div>
            {draft.kind !== 'auto' && (
              <div className="re-seg">
                <span className="re-hint">{tr('panels.role.fallbackLabel')}</span>
                {fallbacks.map((x) => (
                  <button
                    key={String(x.v)}
                    className={draft.fallback === x.v ? 'on' : ''}
                    onClick={() => set({ fallback: x.v })}
                    data-tip={x.note ?? tr('panels.role.fallbackNote')}
                  >
                    {x.label}
                  </button>
                ))}
              </div>
            )}
            {notAssigned && <span className="re-hint">{notAssigned}</span>}
          </div>

          {/* 协作（P2b）：能往下派谁、交活被验收后自动叫谁、单次预算。没填 = 不下派、不自动叫人、按岗位默认估价。
              岗位名走 roleText：内置岗位的名字是中文数据，英文界面要按词条显示（2026-10-21 发版前审查） */}
          <div className="re-field" data-testid="re-team">
            <span className="re-label">{tr('panels.role.delegatesLabel')}</span>
            <div className="re-seg re-wrap">
              {others.map((o) => (
                <button key={o.id} className={draft.delegates?.includes(o.id) ? 'on' : ''} onClick={() => set({ delegates: toggle(draft.delegates, o.id, 4) })}>
                  {roleText(o, 'name')}
                </button>
              ))}
            </div>
            <span className="re-hint">{tr('panels.role.delegatesHint')}</span>
            <span className="re-label">{tr('panels.role.handoffLabel')}</span>
            <div className="re-seg re-wrap">
              {others.map((o) => (
                <button key={o.id} className={draft.handoffTo?.includes(o.id) ? 'on' : ''} onClick={() => set({ handoffTo: toggle(draft.handoffTo, o.id, 2) })}>
                  {roleText(o, 'name')}
                </button>
              ))}
            </div>
            <span className="re-hint">{tr('panels.role.handoffHint')}</span>
            <label className="re-inline">
              <span className="re-label">{tr('panels.role.budgetLabel')}</span>
              <input
                type="number"
                min={0}
                max={20}
                step={0.5}
                value={draft.budgetUsd ?? ''}
                placeholder={tr('panels.role.budgetPh')}
                onChange={(e) => { const n = Number(e.target.value); set({ budgetUsd: e.target.value && n > 0 && n <= 20 ? n : undefined }) }}
              />
            </label>
          </div>

          </EditorGroup>
        </div>

        {!!err && <div className="re-err">{err}</div>}

        <div className="re-foot">
          {onSaved ? <small>{tr('chat.roleCards.templateNote')}</small> : draft.builtin ? (
            <button
              className="re-ghost ui-btn"
              disabled={busy}
              data-tip={tr('panels.role.resetTip')}
              onClick={() => void resetRoles().then(onClose).catch(() => setErr(tr('misc.common.saveFailed')))}
            >
              <UndoIcon size={12} /> {tr('panels.role.reset')}
            </button>
          ) : roles.some((r) => r.id === draft.id) ? (
            <button className="re-ghost danger ui-btn" disabled={busy} onClick={onDelete}>
              <TrashIcon size={12} /> {tr('panels.role.delete')}
            </button>
          ) : null}
          <span className="re-spacer" />
          <button data-testid="role-template-cancel" className="re-ghost ui-btn" disabled={busy} onClick={onClose}>
            {tr('panels.common.cancel')}
          </button>
          <button data-testid="role-template-save" className={onSaved ? "re-ghost ui-btn" : "re-primary ui-btn ui-btn--primary"} disabled={busy} onClick={()=>onSave(false)}>
            {busy ? tr('panels.common.saving') : onSaved ? tr('chat.roleCards.saveRole') : tr('panels.common.save')}
          </button>
          {onSaved && <button data-testid="role-template-save-use" type="button" className="re-primary ui-btn ui-btn--primary" disabled={busy} onClick={()=>onSave(true)}>{tr('chat.roleCards.saveAndUse')}</button>}
        </div>
      </div>
    </div></PopExit>
    {/* 头像 / 颜色的浮层和遮罩并排、不写在它里面：React 的事件顺着组件树往上冒，写在里面的话，在浮层里按下鼠标会被遮罩当成
        「点了外面」关掉整个编辑器，在浮层里按 Tab 会被面板的焦点圈拉回去。里面要敲色号，所以切到别的应用再回来不收（keepOnWindowBlur） */}
    {!draft.builtin && <Popover anchor={lookAnchor} open={lookOpen} onClose={closeLook} side="bottom" keepOnWindowBlur className="re-look-pop" ariaLabel={tr('panels.role.lookChange')} portalAttrs={{ id: lookPopId }}>
      <RoleLookFields face={draft.face} color={draft.color} onChange={set} />
    </Popover>}
    </>,
    document.body
  )
}
