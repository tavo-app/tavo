import { useState } from 'react'
import { isCommitEnter } from '../../ui/imeEnter.ts'

/** 一项上限：数字框。打字时只改本地草稿，失焦 / 回车才提交；提交完就丢掉草稿、照外面的值显示 ——
 *  主进程会钳到合法范围，所以超范围的输入会当场变回合法值（哪怕钳完和原来一样）。 */
export function LimitField({ id, label, unit, value, min, max, onCommit }: { id: string; label: string; unit: string; value: number; min: number; max: number; onCommit: (v: number) => Promise<void> }): JSX.Element {
  /** null = 没在改 */
  const [draft, setDraft] = useState<string | null>(null)
  const commit = (): void => {
    if (draft === null) return
    const n = Number(draft)
    if (draft.trim() === '' || !Number.isFinite(n)) { setDraft(null); return }
    // 等存好了再丢草稿，中间不闪回旧值；等的时候用户又改了，留着新的
    const done = (): void => setDraft((d) => (d === draft ? null : d))
    void onCommit(n).then(done, done)
  }
  return (
    <label className="cset-row cset-limit">
      <span className="cset-rowname">{label}</span>
      <span className="cset-limit-ctl">
        <input
          type="number"
          className="ui-input cset-limit-input"
          data-setting={`limit-${id}`}
          min={min}
          max={max}
          step={1}
          value={draft ?? String(value)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (isCommitEnter(e)) (e.target as HTMLInputElement).blur() }}
        />
        <span className="cset-limit-unit">{unit}</span>
      </span>
    </label>
  )
}
