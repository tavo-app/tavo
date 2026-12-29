// 非默认库（比如 Obsidian 库）的标签下面显示的「索引概览」：这个库的文件夹 + 篇数 + 一句话简介，只读、来自库内 manifest（wiki:overview，无绝对路径）。
// 默认本地库的标签下面仍是原来的文件树 / 收件箱 / 搜索，这里不出现。没建索引时不画（上面的提示卡会让人去建）。
import type { WikiBaseView } from '../../../../shared/wikiBases.ts'
import { useT } from '../../i18n.ts'
import { useRequest } from '../../ui/effects.ts'
import './wikiBases.css'

export function WikiBaseOverviewPanel({ base }: { base: WikiBaseView }): JSX.Element | null {
  const tr = useT()
  // 篇数 / 索引状态 / 补全进度变了就重读（补全写完简介后会变）
  const stamp = `${base.id}:${base.hasIndex}:${base.notes}:${base.indexState}:${base.indexStatus.state}:${base.indexStatus.done}`
  const read = useRequest(base.exists && base.hasIndex ? stamp : null, () => window.api.wiki.overview(base.id))
  const ov = read.data ?? (read.error ? { ok: false as const } : null)

  if (!base.exists || !base.hasIndex) return null
  return (
    <section className="wkb-ov" aria-label={tr('wikiBases.ov.cap')} data-base-id={base.id}>
      <div className="wkb-ov-cap">{tr('wikiBases.ov.cap')}</div>
      {ov === null && <div className="wkb-dim">{tr('wikiBases.ov.loading')}</div>}
      {ov?.ok && ov.rows.length > 0 && (
        <ul className="wkb-ov-list">
          {ov.rows.map((r) => (
            <li key={r.folder} className="wkb-ov-row" data-folder={r.folder}>
              <span className="wkb-ov-f">{r.folder === '.' ? tr('wikiBases.ov.root') : r.folder}</span>
              <span className={`wkb-ov-s${r.summary ? '' : ' is-empty'}`}>{r.summary || tr('wikiBases.ov.noSummary')}</span>
              <span className="wkb-ov-n">{tr('wikiBases.notes', { n: r.notes })}</span>
            </li>
          ))}
        </ul>
      )}
      {ov?.ok && ov.more > 0 && <div className="wkb-dim">{tr('wikiBases.ov.more', { n: ov.more })}</div>}
    </section>
  )
}
