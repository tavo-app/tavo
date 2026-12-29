// 技能库面板（2026-12-21 整页重排）。挂在 CanvasWikiDrawer 里，切到「技能库」时整个换成它。
// 这里只管壳：五个分页、目录选择、右键菜单、灯箱与改简介弹窗、底部提示。各页在 skillLibrary/，数据与动作在 useSkillLibrary。
// 分类只影响「怎么看」，不动硬盘、不影响 AI 用哪个；禁用只在本软件里生效；真正管 AI 用不用的是「AI 自动发现」。
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { CanvasContextMenu, menuBelow, type CanvasMenuItem, type MenuPoint } from '../../ui/CanvasContextMenu'
import { CheckIcon, ChevronDownIcon, PlusIcon } from '../../ui/Icons'
import { Segmented } from '../../ui/Segmented'
import { useT } from '../../i18n.ts'
import { FileLightbox } from './FileLightbox'
import { SkillMetaEditModal } from './SkillMetaEditModal'
import { useOpenInCanvas, viewportCenter } from './useOpenInCanvas'
import { SkillConflictTab, type ConflictFocus } from './skillLibrary/SkillConflictTab'
import { SkillListTab, type CatEdit } from './skillLibrary/SkillListTab'
import { SkillMapTab } from './skillLibrary/SkillMapTab'
import { SkillSceneTab } from './skillLibrary/SkillSceneTab'
import { SkillUsageTab } from './skillLibrary/SkillUsageTab'
import { skillMenu } from './skillLibrary/skillMenu'
import { useSkillLibrary, type SkillTab } from './skillLibrary/useSkillLibrary'
import './skillLibrary/skill-library.css'

type OpenMenu = MenuPoint & { items: CanvasMenuItem[]; host: HTMLElement }

export function CanvasSkillPanel(): JSX.Element {
  const t = useT()
  const lib = useSkillLibrary()
  const [tab, setTab] = useState<SkillTab>('list')
  const [edit, setEdit] = useState<CatEdit>(null)
  const [focus, setFocus] = useState<ConflictFocus | null>(null)
  const [menu, setMenu] = useState<OpenMenu | null>(null)
  const [file, setFile] = useState<{ path: string; readOnly: boolean } | null>(null)
  const [meta, setMeta] = useState<string | null>(null)
  const fixBody = useRef<HTMLDivElement>(null)
  // 这些文件不在项目根里，保存走 skillLibrary 自己那条窄边界的写入口
  const { openInCanvas, startFileDrag, htmlChoice, canPlace } = useOpenInCanvas({ readOnly: false, writeVia: 'skill' })

  // 菜单开着时，被点的那一行留着底色
  useEffect(() => {
    if (!menu) return
    menu.host.dataset.menuOpen = ''
    return () => { delete menu.host.dataset.menuOpen }
  }, [menu])

  const openMenu = (e: MouseEvent, items: CanvasMenuItem[]): void => {
    const host = e.currentTarget as HTMLElement
    // 输入框里留给系统的剪切 / 粘贴菜单
    if (e.type === 'contextmenu' && (e.target as HTMLElement).closest('input, select, textarea')) return
    e.preventDefault(); e.stopPropagation()
    if (!items.length) return
    const r = host.getBoundingClientRect()
    // 键盘唤出的右键菜单没有坐标，放在这一行上
    const p = e.type === 'click' ? menuBelow(host) : e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.x + 24, y: r.y + 24 }
    setMenu({ ...p, items, host })
  }
  const openFile = (skillPath: string): void => setFile({ path: `${skillPath}/SKILL.md`, readOnly: lib.plugins.has(skillPath) })
  const goConflicts = (path: string): void => {
    setFocus((f) => ({ paths: [path], seq: (f?.seq ?? 0) + 1 })); setTab('fix')
    fixBody.current?.scrollTo({ top: 0 })
  }
  const items = (path: string, map = false): CanvasMenuItem[] => {
    const s = lib.byPath.get(path) ?? lib.plugins.get(path)
    return s ? skillMenu(s, { t, lib, openFile, editMeta: setMeta, goConflicts, newCategoryFor: (p) => { setTab('list'); setEdit({ mode: 'new', assign: p }) } }, { map }) : []
  }
  const dirItems = (): CanvasMenuItem[] => [
    ...lib.dirs.map((d) => ({ label: d.label, hint: d.builtin ? undefined : t('panels.skill.custom'), icon: d.id === lib.dir?.id ? <CheckIcon size={12} /> : undefined, onClick: () => lib.setDirId(d.id) })),
    { label: '', sep: true, onClick: () => undefined },
    { label: t('panels.skill.addDir'), icon: <PlusIcon size={12} />, onClick: () => void lib.act.addDir() },
    ...(lib.dir && !lib.dir.builtin ? [{ label: t('panels.skill.removeDir', { name: lib.dir.label }), hint: t('panels.skill.keepFiles'), danger: true, onClick: () => void lib.act.removeDir(lib.dir!.id) }] : [])
  ]
  const editing = meta ? lib.byPath.get(meta) : undefined

  return (
    <div className="sl-panel">
      <div className="wk-head wk-head--skill">
        <span className="wk-title">{t('panels.more.skill')}</span>
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost sl-dir" data-tip={lib.dir?.path} aria-label={t('panels.skill.dirAria', { name: lib.dir?.label ?? '' })} onClick={(e) => openMenu(e, dirItems())}>
          <span>{lib.dir?.label ?? t('panels.skill.pickDir')}</span><ChevronDownIcon size={10} />
        </button>
      </div>
      <div className="sl-tabs">
        <Segmented<SkillTab> label={t('panels.skill.tab.aria')} value={tab} onPick={setTab} options={[
          { value: 'list', label: t('panels.skill.usage.viewList') },
          { value: 'usage', label: t('panels.skill.usage.viewUsage') },
          { value: 'fix', label: <>{t('panels.skill.tab.fix')}{lib.world.high > 0 && <span className="sl-count">{lib.world.high}</span>}</> },
          { value: 'scene', label: t('panels.skill.tab.scene') },
          { value: 'map', label: t('panels.skill.tab.map') }
        ]} />
      </div>
      {lib.loadErr && !lib.snap ? (
        <div className="sl-view"><div className="sl-body"><div className="sl-box sl-empty" role="alert"><span>{t('panels.skill.noticeReadFailTitle')}</span><button type="button" className="ui-btn ui-btn--sm" onClick={() => void lib.reload()}>{t('panels.skill.usage.retry')}</button></div></div></div>
      ) : !lib.snap ? <div className="sl-view"><div className="sl-body"><p className="sl-none">{t('panels.skill.loading')}</p></div></div> : <>
        {/* 列表不卸载：切回来时搜索、折叠、展开都还在 */}
        <div className="sl-pane" hidden={tab !== 'list'}><SkillListTab lib={lib} edit={edit} setEdit={setEdit} openMenu={openMenu} skillItems={(s) => items(s.path)} onHits={goConflicts} startFileDrag={startFileDrag} onFile={(f) => setFile({ path: f, readOnly: false })} /></div>
        {tab === 'usage' && <SkillUsageTab lib={lib} openMenu={openMenu} skillItems={items} />}
        {tab === 'fix' && <SkillConflictTab lib={lib} focus={focus} clearFocus={() => setFocus(null)} openMenu={openMenu} skillItems={items} bodyRef={fixBody} />}
        {tab === 'scene' && <SkillSceneTab lib={lib} openMenu={openMenu} skillItems={items} onFile={openFile} />}
        {tab === 'map' && <SkillMapTab lib={lib} openMenu={openMenu} skillItems={items} onFile={openFile} onHits={goConflicts} />}
      </>}
      {lib.notice && <div className={`sl-toast${lib.notice.bad ? ' is-bad' : ''}`} role={lib.notice.bad ? 'alert' : 'status'}>{lib.notice.text}</div>}
      {menu && <CanvasContextMenu {...menu} onClose={() => setMenu(null)} />}
      {htmlChoice}
      {file && <FileLightbox filePath={file.path} readOnly={file.readOnly} onClose={() => { setFile(null); void lib.reload() }} saveVia={window.api.skillLibrary.writeFile}
        onSendToCanvas={canPlace && !file.readOnly ? (fp) => { const { wx, wy } = viewportCenter(); openInCanvas(fp, wx - 90, wy - 15) } : undefined} />}
      {editing && <SkillMetaEditModal path={`${editing.path}/SKILL.md`} initialName={editing.name} initialDescription={editing.description} onClose={() => setMeta(null)}
        onSaved={() => { setMeta(null); lib.say(t('scenarioPacks.editSkillSaved', { name: editing.name })); void lib.reload() }} />}
    </div>
  )
}
