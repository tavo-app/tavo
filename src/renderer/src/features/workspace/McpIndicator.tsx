// MCP 调用记录（设置 › MCP 接入那一段）。
//
// ── 2026-08-31：记录和开关搬进了设置，标题栏只留一盏会闪的灯 ──────────
// ── 2026-09-14：那盏灯也拆了 ──────────────────────────────────────────
// 用户要标题栏不常驻任何运行态入口。「MCP 关着却有调用被拒」这种真需要当场知道的事，
// 由 TitlebarAlert.tsx 的临时提示承接（有事才出现）；平时的调用记录来这里看。
// 文件名没改：SettingsPanel 引的是这里的 McpBody。
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { CheckIcon, CloseIcon } from '../../ui/Icons'
import { Switch } from '../../ui/Switch'

function ago(ts: number): string {
  const d = Math.floor((Date.now() - ts) / 1000)
  if (d < 60) return `${d}s`
  if (d < 3600) return `${Math.floor(d / 60)}m`
  return `${Math.floor(d / 3600)}h`
}

/** 设置 →「AI 对话」里那一段：总开关 + 调用记录。
 *  **不带自己的弹层容器** —— 它现在长在设置的分区里，外壳由那边给。 */
export function McpBody(): JSX.Element {
  const tr = useT()
  const mcpLog = useStore((s) => s.mcpLog)
  const mcpEnabled = useStore((s) => s.mcpEnabled)
  const setMcpEnabled = useStore((s) => s.setMcpEnabled)
  const clearMcpLog = useStore((s) => s.clearMcpLog)
  return (
    <>
      {/* 总开关：和设置页别处同一种行 + 同一种拨杆（2026-11-19；原来是原生蓝勾 +「已开启 / 已关闭」，拨杆本身就是状态，不再跟一个字） */}
      <label className="cset-row" data-setting-row="mcp-enabled">
        <Switch data-setting="mcp-enabled" checked={mcpEnabled} onChange={(e) => setMcpEnabled(e.target.checked)} />
        <span className="cset-rowname">{tr('settings.nav.mcp.label')}</span>
      </label>
      {/* 关掉之后的后果（settings.mcp.note）在设置分组标题的「?」里（2026-11-02 说明收进「?」） */}
      <div className="mcp-pop-list in-settings">
        {mcpLog.length ? (
          mcpLog.map((e) => (
            <div key={e.id} className={`mcp-row${e.ok ? '' : ' bad'}`}>
              {/* 成功 / 失败用勾 / 叉，不只靠工具名变色（2026-11-02 设置页图标与文案第一批） */}
              <span className="mcp-row-ic" aria-hidden="true">{e.ok ? <CheckIcon size={12} /> : <CloseIcon size={12} />}</span>
              <span className="mcp-row-tool">{e.tool}</span>
              <span className="mcp-row-detail">{e.detail}</span>
              <span className="mcp-row-at">{ago(e.at)}</span>
            </div>
          ))
        ) : (
          <div className="mcp-empty">{tr('settings.mcp.empty')}</div>
        )}
      </div>
      {!!mcpLog.length && (
        <button className="cset-btn ui-btn" onClick={clearMcpLog}>
          {tr('settings.mcp.clear')}
        </button>
      )}
    </>
  )
}
