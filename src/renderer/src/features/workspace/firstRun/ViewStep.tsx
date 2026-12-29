// 首启 v2 第一步「你想怎么干活？」（任务 4；demo renderOB 的 view 那段）：分屏 / 画布两张预览瓷片。
// 「几样里选一样、每样自己是个看得见的样子」→ ui/OptionTiles 的预览形态（15e「四之二」）；两张预览照 demo 的 pv-split / 画布示意用 CSS 画，不加图片。
// 不替用户选：value 没有就谁也不选中、不挂「推荐」。选中后才露出第二层：适合的 3 个场景（芯片）＋ 另一种适合什么。
// 这里只把选择交给调用方（FirstRunV2 的本地状态）；切 viewMode 是落地那一下的事。
import { OptionTiles, type OptionTile } from '../../../ui/OptionTiles'
import { useT } from '../../../i18n.ts'
import type { V2View } from '../../../../../shared/firstRunV2'

/** 迷你分屏：左侧栏几行，两块对话面板，第一块里有一行在「打字」 */
function SplitPreview(): JSX.Element {
  return (
    <span className="fr2-pv-split">
      <span className="fr2-pv-sb"><i data-on="" /><i /><i /><i /></span>
      <span className="fr2-pv-pn"><i data-u="" /><i data-w="80" /><i data-w="60" /><i data-u="" data-w="40" /><i data-ty="" /></span>
      <span className="fr2-pv-pn"><i data-u="" /><i data-w="70" /><i data-w="85" /></span>
    </span>
  )
}

/** 迷你画布：点阵底上一个框，框里几块模块轻轻浮动 */
function CanvasPreview(): JSX.Element {
  return (
    <span className="fr2-pv-canvas">
      <span className="fr2-pv-fr" />
      {(['a', 'b', 'c', 'd'] as const).map((k) => (
        <span key={k} className="fr2-pv-md" data-k={k}><i /><i data-w="70" /><i data-w="85" /></span>
      ))}
    </span>
  )
}

export function ViewStep({ value, onPick }: { value?: V2View; onPick: (v: V2View) => void }): JSX.Element {
  const tr = useT()
  const options: OptionTile[] = (['split', 'canvas'] as const).map((v) => ({
    value: v,
    label: tr(`settings.guide.view.${v}`),
    desc: tr(`settings.guide.view.${v}.d`),
    preview: v === 'split' ? <SplitPreview /> : <CanvasPreview />
  }))
  return (
    <div className="fr2-view" data-guide-view="">
      <OptionTiles
        options={options}
        value={value ?? null}
        onChange={(v) => onPick(v as V2View)}
        variant="preview"
        ariaLabel={tr('settings.guide.view.h')}
        hook={{ 'data-nudge': 'options' }}
      />
      {value && (
        <div className="fr2-reveal" key={value}>
          <span className="fr2-fit">{tr('settings.guide.view.fit')}</span>
          {([1, 2, 3] as const).map((i) => (
            <span key={i} className="ui-chip fr2-scene" title={tr(`settings.guide.${value}.s${i}d`)}>{tr(`settings.guide.${value}.s${i}`)}</span>
          ))}
          <span className="fr2-alt">{tr(`settings.guide.${value}.alt`)}</span>
        </div>
      )}
    </div>
  )
}
