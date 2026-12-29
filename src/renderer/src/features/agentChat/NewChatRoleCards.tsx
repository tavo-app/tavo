import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { AgentRole } from '../../../../shared/types'
import { useT } from '../../i18n'
import { roleText } from '../../roleText'
import { useStore } from '../../store'
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, ChevronDownIcon, PlusIcon } from '../../ui/Icons'
import { Notice } from '../../ui/Notice'
import { RoleFace } from '../../ui/mascot/RoleFace'
import { roleFaceOf } from '../../ui/mascot/roleFaceOf'
import { pickFits } from '../../ui/optionTilesModel'
import { ROLE_HOVER_INTENT_MS, ROLE_WINDOW_MAX_HEIGHT, ROLE_WINDOW_WIDTH, roleCurrent, roleTileCols, roleTileKey, roleTileTab } from './newChatRoleCardsModel'
import { ComposerPopover } from './ComposerPopover'
import {RoleAccessFacts} from './RoleSafetyPanel'
import {isolationReach,roleAccessSummary} from '../../../../shared/roleAccessSummary'
import { CanvasRoleEditor } from '../canvas/CanvasRoleEditor'
import './newChatRoleCards.css'

import type { RoleParameterPatch } from '../../../../shared/roleParameterPatch'
import type { CliInfo } from '../../../../shared/agentChat'
import { bindRole, capLabel, levelLabel, howText, harnessLabel } from '../../../../shared/roleBinding'
import { PersonalRoleSessionEditor, roleSourceKeys, type PersonalRoleSessionFields, type PersonalRoleSessionChange } from './PersonalRoleSessionEditor'

const tags = {
  e2e: 'chat.roleCards.tag.e2e', scout: 'chat.roleCards.tag.scout', fetcher: 'chat.roleCards.tag.fetcher',
  builder: 'chat.roleCards.tag.builder', inspector: 'chat.roleCards.tag.inspector', merger: 'chat.roleCards.tag.merger',
  prototyper: 'chat.roleCards.tag.prototyper', writer: 'chat.roleCards.tag.writer',
  illustrator: 'chat.roleCards.tag.illustrator', runner: 'chat.roleCards.tag.runner'
} as const
const addCard = '__new__'

/** 这块网格里放得下几张瓷片：最小宽与间距读瓷片自己的令牌（样式和这里量的是同一份，见 newChatRoleCards.css） */
function measureFits(el: HTMLElement): number {
  const cs = getComputedStyle(el)
  return pickFits(el.clientWidth, parseFloat(cs.getPropertyValue('--pick-min')), parseFloat(cs.getPropertyValue('--pick-gap')) || 0)
}

/** 普通新对话的轻量选择区：指到哪张只换底部那条说明；角色、工作区、CLI 的绑定仍由调用方负责。 */
export function NewChatRoleCards({ roleId, cli, accountId, authRevision, sandbox, readSession, onApplySession, onSaveDefaults, onPick, onChosen }: {
  roleId?: string
  cli: CliInfo
  accountId?: string
  authRevision?: number
  sandbox?: string
  readSession: (id:string)=>PersonalRoleSessionFields
  onApplySession: (id:string,change:PersonalRoleSessionChange)=>void|Promise<void>
  onSaveDefaults: (patch: RoleParameterPatch)=>Promise<void>
  onPick: (id: string) => void | Promise<void>
  onChosen: () => void
}): JSX.Element {
  const t = useT()
  const roles = useStore(s => s.roles)
  const cards = [undefined, ...roles, undefined]
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState<string | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const [sessionId,setSessionId]=useState<string|null>(null)
  const [applyError,setApplyError]=useState(false)
  // Select immediately after the host ACK. Only the latest intent may close the card or return focus.
  const pickIntent = useRef<{ id: string; pending: boolean } | null>(null)
  const [notice,setNotice]=useState<'session'|'template'|null>(null)
  const pendingReturn=useRef<'session'|'new'|'template'|'more'|null>(null)
  function restoreFocus(el:HTMLButtonElement|null,slot:'session'|'new'|'template'|'more'):void{
    if(!el||pendingReturn.current!==slot)return
    pendingReturn.current=null;requestAnimationFrame(()=>{if(el.isConnected)el.focus({preventScroll:true})})
  }
  const [boundCtx,setBoundCtx]=useState<{ knownMcpServers?:string[]; codexHome?:string }>({})
  useEffect(()=>{
    if(!open || detail===null)return
    let live=true
    void Promise.all([window.api.agent.codexServers(),window.api.agent.codexHome()]).then(([knownMcpServers,codexHome])=>{
      if(live)setBoundCtx({knownMcpServers,codexHome})
    }).catch(()=>{})
    return ()=>{live=false}
  },[open,detail])
  const detailRole = roles.find(r => r.id === detail)
  const anchor = useRef<HTMLButtonElement>(null)
  const selectedId = roleId || ''
  const selected = roles.find(r => r.id === selectedId)
  // 指到哪张（鼠标悬停 / 键盘焦点）。null = 没指着谁：底部那条说的是当前角色。
  // 它和「对话用哪个角色」是两个值：指到不等于选中，点击 / 空格 / 回车才选
  const [pointed,setPointed]=useState<string|null>(null)
  // 键盘焦点上次停的那张：整组唯一的 Tab 位跟它走，不跟悬停走（悬停挪 Tab 位的话，一组会出现两个停靠点；评审 2026-11-27）
  const [focused,setFocused]=useState<string|null>(null)
  // 鼠标要在一张瓷片上停一小会儿才算指到它：从第一行往底部「详细设定」直着挪，路上划过的瓷片不改写底部那一条
  const hoverTimer=useRef(0)
  const hoverAt = (id: string): void => { window.clearTimeout(hoverTimer.current); hoverTimer.current = window.setTimeout(() => setPointed(id), ROLE_HOVER_INTENT_MS) }
  const hoverOff = (): void => window.clearTimeout(hoverTimer.current)
  const focusTile = (id: string): void => { window.clearTimeout(hoverTimer.current); setPointed(id); setFocused(id) }
  useEffect(() => () => window.clearTimeout(hoverTimer.current), [])
  const baseId = 'nrc-' + useId().replace(/[^A-Za-z0-9]/g, '')
  const [grid,setGrid]=useState<HTMLDivElement|null>(null)
  // 0 = 还没量到。第一次量在画出来之前（layout effect），不会先闪一下别的列数
  const [fits,setFits]=useState(0)
  const tiles=useRef(new Map<string,HTMLButtonElement>())
  useLayoutEffect(()=>{
    if(!grid)return
    const sync=():void=>setFits(measureFits(grid))
    sync()
    const ro=new ResizeObserver(sync)
    ro.observe(grid)
    return ()=>ro.disconnect()
  },[grid])
  const ids = cards.map((role, idx) => idx === cards.length - 1 ? addCard : role?.id || '')
  const cols = roleTileCols(fits, cards.length)
  // 当前角色已经不在瓷片里（插件卸了、在别处删了）：底部那一条、对勾、Tab 位都按「没选角色」那张算，和输入区的芯片一致
  const current = roleCurrent(ids, selectedId)
  const tab = roleTileTab(ids, current, focused)
  // A new role does not remount the animating shell. Discard editor state before paint;
  // a different pane/history/CLI/account still remounts the entire chooser.
  const previousRole=useRef(selectedId)
  useLayoutEffect(()=>{
    if(previousRole.current===selectedId)return
    previousRole.current=selectedId
    if(pickIntent.current?.id!==selectedId)pickIntent.current=null
    pendingReturn.current=null
    setOpen(false);setSessionId(null);setEditId(null);setNotice(null);setApplyError(false)
  },[selectedId])
  const roleName = selected ? roleText(selected, 'name') : t('chat.roleCards.original')
  function close(): void { setOpen(false); anchor.current?.focus({ preventScroll: true }) }
  async function select(id: string): Promise<void> {
    const previous = pickIntent.current
    if (previous?.pending && previous.id === id) return
    const intent = { id, pending: true }
    pickIntent.current = intent
    setApplyError(false)
    try {
      // selectedId still shows A while B awaits host revocation. A second click on A
      // is now a real edit (cancel B), not the ordinary no-op of picking the current card.
      if (previous?.pending || id !== selectedId) await onPick(id)
      if (pickIntent.current !== intent) return
      setOpen(false)
      requestAnimationFrame(() => { if (pickIntent.current === intent) onChosen() })
    } catch {
      if (pickIntent.current === intent) setApplyError(true)
    } finally { intent.pending = false }
  }
  function openNew():void{ setOpen(false); setEditId('') }
  function openEditor(id:string):void{
    if(id!==selectedId || !detailRole || detailRole.plugin)return
    setNotice(null);setOpen(false);setSessionId(id)
  }
  const cancelTemplate=():void=>{
    // 从哪来回哪去：改已有角色是从它详情里的「编辑角色模板」进来的（详情还开着），新建是从最后那张「新建」瓷片进来的
    pendingReturn.current=editId?'template':'new';setEditId(null);setOpen(true)
  }
  function cancelSession():void{
    pendingReturn.current='session';setSessionId(null);setOpen(true)
  }
  const fields = detail!==null?readSession(detail):undefined
  const bounds = detailRole&&detail!==null?bindRole({caps:detailRole.caps,raw:detailRole.raw},cli.id,{...boundCtx}).report:[]
  // 启动前预期（估算）：折叠区整表与常驻区那一条「要你动手」的提示共用这一份
  const accessFacts = roleAccessSummary(cli.id,detailRole?{caps:detailRole.caps,raw:detailRole.raw}:undefined,{sandbox,isolated:detailRole?.isolation==='worktree'})
  const memberNames=(list?:string[]):string=>(list??[]).map(id=>roles.find(x=>x.id===id)).filter((x):x is AgentRole=>!!x).map(x=>roleText(x,'name')).join(', ')||t('chat.roleCards.none')
  // 底部那条说的是谁：指到的那张；没指着谁（或它已经不在了）就是当前角色
  const shownId = pointed !== null && ids.includes(pointed) ? pointed : current
  const shownAdd = shownId === addCard
  const shownRole = shownAdd ? undefined : roles.find(r => r.id === shownId)
  const shownName = shownAdd ? t('chat.role.newRole') : shownRole ? roleText(shownRole, 'name') : t('chat.roleCards.original')
  const shownDesc = shownAdd ? t('chat.role.newCustom') : shownRole ? roleText(shownRole, 'desc') : t('chat.roleCards.defaultDescription')

  return <>
    <button type="button" ref={anchor} className="ac-ctxbar-item as-btn nrc-trigger" data-testid="new-chat-role-trigger" aria-haspopup="dialog"
      data-default={!selected || undefined} aria-expanded={open} aria-label={t('chat.roleCards.current', { name: roleName }) + ' · ' + t('chat.roleCards.title')}
      onClick={() => { setNotice(null); if (!open) { setPointed(null); setFocused(null); setDetail(null) } setOpen(v => !v) }}>
      <RoleFace {...roleFaceOf(selected)} /><span className="ac-ctxbar-name">{roleName}</span><ChevronDownIcon className="nrc-chevron" size={10}/>
    </button>
    {/* 标题行右边那一句「当前：X」（用户选的候选稿 A1 有它）：底部那一条在你指着别的角色时说的是那一个，这一句让你随时看得到现在用的是谁。只在瓷片页 */}
    <ComposerPopover roleWindow minWidth={ROLE_WINDOW_WIDTH} maxHeight={ROLE_WINDOW_MAX_HEIGHT} open={open} anchor={anchor} onClose={close} title={detail === null ? t('chat.roleCards.title') : t('chat.role.details')}
      note={detail === null ? <span className="nrc-current" data-testid="new-chat-role-current">{t('chat.roleCards.current', { name: roleName })}</span> : undefined}>
    {/* 鼠标离开整个弹层才算「没指着谁」：从一张瓷片移到底部「详细设定」的路上（悬停要停一下才算数，路上划过的不算），说的还是那一张 */}
    {() => <section className="nrc" data-testid="new-chat-role-cards" aria-label={t('chat.roleCards.title')} onPointerLeave={() => { hoverOff(); setPointed(null) }}>
    {detail === null ? <>
    {/* 瓷片用的就是选项瓷片那套样式（.ui-pick*，契约 15e），尺寸在 newChatRoleCards.css 里换成小号。
        没有直接用 OptionTiles 组件：这里数量不封顶、形象是会眨眼的头像而不是图片、末尾还多一张「新建」 */}
    <div ref={setGrid} className="ui-pick-group ui-pick-group--neutral nrc-window" role="radiogroup" aria-label={t('chat.roleCards.title')} data-layout="grid" data-cols={cols} style={{ '--_cols': cols } as CSSProperties}>
      {cards.map((role, idx) => {
        const isAdd = idx === cards.length - 1, id = isAdd ? addCard : role?.id || '', chosen = current === id
        const nameId = baseId + '-n' + idx, tagId = baseId + '-t' + idx
        const name = isAdd ? t('chat.role.newRole') : role ? roleText(role, 'name') : t('chat.roleCards.original')
        const tagKey = role?.builtin && Object.hasOwn(tags, id) ? tags[id as keyof typeof tags] : undefined
        const tag = isAdd ? t('chat.roleCards.custom') : !role ? t('chat.roleCards.default') : tagKey ? t(tagKey) : role.desc || t('chat.roleCards.custom')
        return <div key={id} className={isAdd ? 'ui-pick nrc-cell nrc-add' : 'ui-pick nrc-cell'} data-pick={id}>
          <button ref={e => { if (e) tiles.current.set(id, e); else tiles.current.delete(id); if (isAdd) restoreFocus(e, 'new') }} type="button" role={isAdd ? 'button':'radio'} className="ui-pick-main nrc-option" data-role-id={id} data-role-index={idx}
          data-pointed={shownId === id || undefined}
          aria-checked={isAdd ? undefined : chosen} aria-setsize={isAdd ? undefined : cards.length - 1} aria-posinset={isAdd ? undefined : idx + 1}
          tabIndex={tab === id ? 0 : -1}
          // 读屏名 = 名字 + 定位，说明做成描述（15e 第六节）：不指定的话名字取按钮里的全部文字，两段字连成一串
          aria-labelledby={`${nameId} ${tagId}`}
          aria-description={isAdd ? t('chat.role.newCustom') : role ? roleText(role, 'desc') : t('chat.roleCards.defaultDescription')}
          onPointerEnter={e => { if (e.pointerType === 'mouse' || e.pointerType === 'pen') hoverAt(id) }}
          onPointerLeave={hoverOff}
          onFocus={() => focusTile(id)}
          onKeyDown={e => {
            const plan = roleTileKey(e, ids, id, cols)
            if (!plan) return
            // 接住按键：方向键不让弹层跟着滚，空格 / 回车不再合成一次点击
            e.preventDefault(); e.stopPropagation()
            if ('move' in plan) {
              setPointed(plan.move); setFocused(plan.move)
              // 自建角色多了，瓷片会比弹层高：焦点挪到看不见的那一行时把它滚进来（滚多少由样式里的 scroll-padding / scroll-margin 让出底部那条和探出的头像）
              const next = tiles.current.get(plan.move)
              next?.focus({ preventScroll: true })
              next?.parentElement?.scrollIntoView({ block: 'nearest' })
            }
            else if ('choose' in plan) { if (isAdd) openNew(); else void select(id) }
          }}
          onClick={() => { if (isAdd) openNew(); else void select(id) }}>
            <span className="ui-pick-name nrc-name" id={nameId}>{name}</span>
            <span className="ui-pick-tag nrc-tag" id={tagId}>{tag}</span>
          </button>
          {/* 形象探出瓷片上沿：角色是它的头像（哪张脸、什么颜色只由 roleFaceOf 定），「新建」是一个加号 */}
          {isAdd ? <span className="ui-pick-fig nrc-plus" aria-hidden="true"><PlusIcon size={16}/></span> : <RoleFace {...roleFaceOf(role)} size={44} className="ui-pick-fig"/>}
          {!isAdd && <CheckIcon className="ui-pick-ck" size={14} aria-hidden="true"/>}
        </div>
      })}
    </div>
    {/* 动作区（15a「带操作的卡片」）：左边是指到的那个角色的一句话，右边唯一一个按钮进它的详细设定 */}
    <footer className="nrc-foot" data-testid="new-chat-role-foot">
      <span className="nrc-foot-face" aria-hidden="true">{shownAdd ? <span className="nrc-plus nrc-plus--sm"><PlusIcon size={14}/></span> : <RoleFace {...roleFaceOf(shownRole)} size={28}/>}</span>
      {/* 选角失败的那句话也放在这条一直看得见的动作区里（原来排在它下面，吸底时得滚到底才看得到） */}
      <span className="nrc-foot-tx"><strong className="nrc-foot-name">{shownName}</strong>{applyError ? <span className="nrc-foot-desc nrc-fail" role="alert">{t('misc.common.saveFailed')}</span> : <span className="nrc-foot-desc" title={shownDesc}>{shownDesc}</span>}</span>
      {!shownAdd && <button ref={e=>restoreFocus(e,'more')} type="button" className="ui-btn ui-btn--sm nrc-more" data-role-more={shownId} aria-label={shownName+' · '+t('chat.role.details')} onClick={() => { setNotice(null); setDetail(shownId) }}>{t('chat.role.details')}<ChevronRightIcon size={12}/></button>}
    </footer>
    </> : <div data-testid="new-chat-role-details" className="nrc-details">
      {/* 返回：底部那条仍然说着刚才看的这个角色，焦点回到进来时点的「详细设定」 */}
      <button type="button" className="nrc-back ui-btn" onClick={()=>{pendingReturn.current='more';setPointed(detail);setDetail(null)}}><ChevronLeftIcon size={12}/>{t('chat.roleCards.title')}</button>
      <strong>{detailRole ? roleText(detailRole, 'name') : t('chat.roleCards.original')}</strong>
      <p className="nrc-lede">{detailRole ? roleText(detailRole, 'desc') : t('chat.roleCards.defaultDescription')}{detailRole?.when ? <><br/>{roleText(detailRole,'when')}</> : null}</p>
      <dl className="nrc-spec"><dt>{t('chat.roleCards.workspace')}</dt><dd>{detailRole?.isolation==='worktree' ? t('chat.roleCards.worktree') : t('chat.roleCards.shared')}</dd>
        {/* 用哪家、什么模型、多用力并成一行：没指定的（跟随 CLI）不占字；各自来自角色模板还是这次对话在悬停里 */}
        <dt>{t('chat.roleCards.cli')}</dt><dd tabIndex={fields?0:undefined} data-testid="role-detail-engine" data-tip={fields?[t('chat.roleCards.model')+'：'+(fields.model||t('chat.roleCards.sourceCli'))+' · '+t(roleSourceKeys[fields.modelSource]),t('chat.roleCards.effort')+'：'+(fields.effort||t('chat.roleCards.sourceCli'))+' · '+t(roleSourceKeys[fields.effortSource])].join('\n'):undefined}>{[cli.displayName,fields?.model,fields?.effort].filter(Boolean).join(' · ')}</dd>
        <dt>{t('chat.roleCards.access')}</dt><dd>{bounds.length ? bounds.map((line,i)=><div key={i}><b>{capLabel(line.cap)} · {levelLabel(line.level)}</b><br/>{howText(line)}</div>):t('chat.roleCards.noExtraLimits')}</dd>
      </dl>
      {/* 估算细项默认收在下面的折叠里；只有需要你自己动手的这一条升到常驻区（15a「五」：要你行动的状态可以破例升 L0）。
          用系统的提示条：底与边中性，色只给图标 */}
      {isolationReach(accessFacts)?.commit==='sandboxBlocked'&&<Notice tone="warn" data-testid="role-detail-commit-note">{t('chat.roleSafety.reach.commit.sandboxBlocked',{menu:t('chat.view.menuOpenTerm')})}</Notice>}
      <RoleAccessFacts facts={accessFacts}/>
      {detailRole?.caps?.requireLocalReadOnly&&cli.id!=='codex'&&<p role="status">{t('chat.roleSafety.unsupported')}</p>}
      <details><summary>{t('chat.roleCards.contract')} · {t(fields?.contractOverride!==undefined?'chat.roleCards.sourceSession':'chat.roleCards.sourceRole')}</summary>
        <pre>{(fields?.contractOverride??detailRole?.contract)||t('chat.roleCards.noContract')}</pre></details>
      {detailRole && <details><summary>{t('chat.roleCards.collaborationTitle')}</summary><dl>
        <dt>{t('chat.roleCards.preferredCli')}</dt><dd>{detailRole.kind==='auto'?t('chat.roleCards.auto'):harnessLabel(detailRole.kind)}{detailRole.fallback?' / '+harnessLabel(detailRole.fallback):''}</dd>
        <dt>{t('chat.roleCards.delegate')}</dt><dd>{memberNames(detailRole.delegates)}</dd>
        <dt>{t('chat.roleCards.handoff')}</dt><dd>{memberNames(detailRole.handoffTo)}</dd>
        <dt>{t('chat.roleCards.budget')}</dt><dd>{detailRole.budgetUsd==null?t('chat.roleCards.auto'):detailRole.budgetUsd+' USD'}</dd>
      </dl><p>{t('chat.roleCards.collaborationHint')}</p></details>}
      <div className="nrc-footer">
      {detailRole && detail===selectedId && !detailRole.plugin &&
        <button ref={e=>restoreFocus(e,'session')} type="button" className="ui-btn ui-btn--primary" data-testid="personal-role-edit" onClick={()=>openEditor(detailRole.id)}>{t('chat.roleCards.editParameters')}</button>}
      {detail!==selectedId && <button type="button" className="ui-btn" data-testid="personal-role-select" onClick={()=>void select(detail)}>{t('chat.roleCards.selectRole')}</button>}
      {/* 用户自己建的角色可以回到完整的编辑器（和「新建」同一个）：改头像、颜色、名字。内置角色的脸和名字是固定的，插件岗位由插件管，都不给 */}
      {detailRole && !detailRole.builtin && !detailRole.plugin &&
        <button ref={e=>restoreFocus(e,'template')} type="button" className="ui-btn" data-testid="custom-role-edit" onClick={()=>{setNotice(null);setOpen(false);setEditId(detailRole.id)}}>{t('chat.roleCards.editTemplate')}</button>}
      {notice &&<small role="status">{t(notice==='template'?'chat.roleCards.savedTemplate':'chat.roleCards.savedSession')}</small>}
      {applyError && <small className="nrc-fail" role="alert">{t('misc.common.saveFailed')}</small>}
      </div>
    </div>}
    </section>}
    </ComposerPopover>
    {editId!==null && <CanvasRoleEditor roleId={editId} onClose={cancelTemplate} onSaved={async(id,use)=>{
      const existed=editId!==''
      if(use && id!==selectedId)await onPick(id)
      setEditId(null)
      if(use)requestAnimationFrame(onChosen)
      else {
        setPointed(id);setDetail(id);setOpen(true)
        // 改的是已有角色：回到它的详情，说一声「模板已保存」，焦点放回进来时点的那个按钮
        if(existed){setNotice('template');pendingReturn.current='template'}
      }
    }}/>}
    {sessionId!==null && selected && !selected.plugin && sessionId===selectedId && <PersonalRoleSessionEditor key={JSON.stringify([sessionId,cli.id,accountId??'',authRevision??0])}
      role={selected} cli={cli} accountId={accountId} authRevision={authRevision} fields={readSession(sessionId)}
      onCancel={cancelSession} onApply={async change=>{
        await onApplySession(sessionId,change);setNotice('session');cancelSession()
      }} onSaveDefaults={async patch=>{
        await onSaveDefaults(patch);setNotice('template');cancelSession()
      }}/>}
  </>
}
