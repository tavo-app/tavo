// 「扩展能力」总账：这软件在本机写过的配置足迹；旧 rules/MCP 只读待迁移。
// 内置能力（BuiltinCapabilitiesCard）的开关 2026-09-30 起只在设置 › MCP 接入 ›「核心连接」，这里不再内嵌，
// 隐私页只放一个跳过去的链接——两个开关入口会让人不知道哪个算数。
//
// 为什么要有这个：之前技能包的开关在标题栏、知识钩子的开关在词典里、
// 知识库规则的开关在知识库抽屉里，MCP 条目干脆没有开关（静默写入）。
// 分散的开关等于没有开关 —— 用户没法回答「这软件到底动了我什么」。
//
// 这份清单同时是写隐私策略的依据：策略里写什么，就以这里显示什么为准，
// 不要写一份和实际行为脱节的模板。
import { useCallback, useEffect, useState } from 'react'
import type { Footprint } from '../../../../shared/types'
import { useT } from '../../i18n.ts'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import { CheckIcon, FilesIcon, FolderOpenIcon, GitBranchIcon, InfoIcon, PlugIcon } from '../../ui/Icons'

/** 足迹条目的身份图标：MCP 接入 / 使用指引 / 提交即复盘钩子 / 知识库 */
const FP_ICON: Record<string, JSX.Element> = {
  mcp: <PlugIcon size={14} />,
  rules: <InfoIcon size={14} />,
  hook: <GitBranchIcon size={14} />,
  wiki: <FilesIcon size={14} />
}

/** 绝对路径缩成 ~/… ，全路径太长而且含用户名 */
function short(p: string): string {
  const i = p.indexOf('/.')
  if (i > 0) return '~' + p.slice(i)
  const j = p.lastIndexOf('/')
  return j > 0 ? '…' + p.slice(j) : p
}

/** 旧 rules/MCP 只展示已存在的待迁移足迹；不再提供全局注入入口。
 * 默认的历史标题栏实例保持空，不再读取状态或弹旧安装提示。 */
export function FootprintPanel({ mode }: { mode?: 'inline' } = {}): JSX.Element | null {
  const tr = useT()
  // 这四条的名称 / 说明 / 备注是主进程（agentRules.ts）按中文返回的；显示层按 id 换成词典文案，
  // 没有对应键的（未知 id 或旧数据）仍用主进程给的原文。
  const fpText = (it: Footprint, field: 'name' | 'desc' | 'note'): string => {
    const key = `shell.footprint.${it.id}.${field}`
    const out = tr(key as I18nKey)
    return out === key ? it[field] ?? '' : out
  }
  const [items, setItems] = useState<Footprint[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState('')
  /** 开 / 关知识钩子失败时主进程给的原因（已按界面语言，比如配置文件不是合法 JSON、这次没改它）。以前结果直接丢掉，失败了界面上什么都看不到 */
  const [hookError, setHookError] = useState('')
  /** 哪几张卡片展开了。**默认全收起** —— 这个面板一共四条，每条都把「写了哪些文件」
   *  和整段说明铺开的话，一屏塞满，人反而找不到自己要看的那一条。
   *  默认层只留「这是什么 + 开没开 + 能怎么操作」，位置和解释点开才看。 */
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const toggle = (id: string): void =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const refresh = useCallback(async (): Promise<void> => {
    try { setItems(await window.api.footprint.list()); setFailed(false) } catch { setFailed(true) }
  }, [])

  useEffect(() => {
    if (mode === 'inline') void refresh()
  }, [mode, refresh])

  const act = async (fn: () => Promise<{ ok?: boolean; error?: string } | unknown>, label: string): Promise<void> => {
    setBusy(label)
    setHookError('')
    try {
      const r = (await fn()) as { ok?: boolean; error?: string } | undefined
      if (r && r.ok === false && r.error) setHookError(r.error)
    } catch { setHookError(tr('settings.secrets.error.generic')) }
    await refresh() // 失败了也重读：写到一半的，界面要照实际显示
    setBusy('')
  }

  if (mode !== 'inline') return null
  if (!items) return failed ? <div className="fp-note" role="alert">{tr('viewer.image.loadFailed')}</div> : null
  const legacy = (id: string): boolean => id === 'mcp' || id === 'rules'
  const visibleItems = items.filter(it => !legacy(it.id) || it.installed)

  const body = (
    <>
            <div className="fp-head">
              <span>{tr('settings.footprint.head')}</span>
              <em>{tr('settings.footprint.headNote')}</em>
            </div>

            {visibleItems.map((it) => (
              <div
                key={it.id}
                className={`fp-row${it.installed && !legacy(it.id) ? ' on' : ''}${expanded.has(it.id) ? ' open' : ''}`}
              >
                {/* 头部整块可点展开。按钮在它里面，靠 stopPropagation 各管各的 ——
                    做成独立的展开箭头也行，但那样点击目标只有 11px 宽，
                    而这个面板本来就是「想看细节才打开」的地方，整行可点更顺手 */}
                <div
                  className="fp-row-h"
                  role="button"
                  tabIndex={0}
                  aria-expanded={expanded.has(it.id)}
                  onClick={() => toggle(it.id)}
                  onKeyDown={(e) => {
                    // **只认落在这一行本身的按键。** 不加这道守卫，焦点在行内按钮上
                    // 按 Enter 会冒泡到这里、被下面的 preventDefault 掐掉 ——
                    // 而 Enter 激活 <button> 正是 keydown 的默认行为，于是纯键盘用户
                    // 一颗按钮都点不动，按下去只会把卡片展开/收起。
                    // onClick 那侧的 stopPropagation 管不到键盘这条路，两边要各加各的。
                    if (e.target !== e.currentTarget) return
                    if (e.key === 'Enter' || e.key === ' ') {  // ime-allow: 卡片的键盘激活，焦点不在文本输入框
                      e.preventDefault()
                      toggle(it.id)
                    }
                  }}
                >
                  <span className="fp-chev" aria-hidden />
                  {/* 条目名前的身份图标（和「MCP 接入」页核心连接同一套，2026-11-02 设置页图标第二批）；认不出的 id 不放图标 */}
                  <span className="fp-name">{FP_ICON[it.id] && <span className="fp-ic" aria-hidden="true">{FP_ICON[it.id]}</span>}{legacy(it.id) ? tr('settings.footprint.legacyName', { name: fpText(it, 'name') }) : fpText(it, 'name')}</span>
                  <span className={`fp-tag ${it.installed && !legacy(it.id) ? 'ok' : 'off'}`}>
                    {it.installed && !legacy(it.id) ? <CheckIcon size={10} /> : null}
                    {legacy(it.id) ? tr('settings.footprint.pendingMigrate') : it.installed ? tr('settings.footprint.on') : tr('settings.footprint.off')}
                  </span>
                  {it.id === 'hook' && (
                    <button
                      className="fp-mini ui-btn ui-btn--sm"
                      disabled={!!busy}
                      onClick={(e) => {
                        e.stopPropagation()
                        void act(
                          () =>
                            it.installed
                              ? window.api.hook.uninstall(['claude', 'codex'])
                              : window.api.hook.install(['claude', 'codex']),
                          it.installed ? tr('settings.footprint.closing') : tr('settings.footprint.opening')
                        )
                      }}
                    >
                      {it.installed ? tr('settings.footprint.turnOff') : tr('settings.footprint.turnOn')}
                    </button>
                  )}
                  {it.id === 'wiki' && it.installed && (
                    <button
                      className="fp-mini ui-btn ui-btn--sm"
                      onClick={(e) => {
                        e.stopPropagation()
                        void window.api.wiki.reveal()
                      }}
                    >
                      <FolderOpenIcon size={12} />
                    </button>
                  )}
                </div>
                {/* desc 是「这一条是什么」，留在默认层 —— 收起来的话卡片就只剩一个名字，
                    人得逐个点开才知道哪条是哪条，那不是渐进式披露，是把信息藏起来 */}
                <div className="fp-desc">{legacy(it.id) ? tr('settings.footprint.legacyDesc') : fpText(it, 'desc')}</div>
                {it.id === 'hook' && !!hookError && <div className="fp-note" role="alert">{hookError}</div>}
                {expanded.has(it.id) && (
                  <div className="fp-more">
                    {!!it.files.length && (
                      <div className="fp-files">
                        {it.files.map((f) => (
                          <code key={f} title={f}>
                            {short(f)}
                          </code>
                        ))}
                      </div>
                    )}
                    {!legacy(it.id) && !!it.note && <div className="fp-note">{fpText(it, 'note')}</div>}
                  </div>
                )}
              </div>
            ))}

            <div className="fp-foot">
              {tr('settings.footprint.footA')}<code>.eas-backup</code>{tr('settings.footprint.footB')}
            </div>
      {!!busy && <div className="fp-busy">{busy}</div>}
    </>
  )

  return <div className="fp-inline">{body}</div>
}
