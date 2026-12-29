// 设置 › 外观 › 界面主题：暗色 / 亮色 / 跟随系统三张选项瓷片（预览形态，契约 docs/architecture/15e-选项瓷片契约.md 第四节之后的「预览形态」）。
// 以前是 SettingsPanel 里手写的三个 .cset-theme 按钮（连 aria-pressed 都没有，读屏念不出哪张选中）；
// 现在是标准单选组：整组一个 Tab 位，方向键只挪焦点（manual：选一下界面就变，扫一遍不该一路变），空格 / 回车选中。
import { getThemes, type ThemeChoice } from '../../themes'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { OptionTiles, type OptionTile } from '../../ui/OptionTiles'

export function ThemeTiles(): JSX.Element {
  const tr = useT()
  const theme = useStore((s) => s.theme)
  const setTheme = useStore((s) => s.setTheme)
  // getThemes() 是函数不是常量：主题名要跟着界面语言
  const options: OptionTile[] = getThemes().map((t) => ({
    value: t.id,
    label: t.label,
    // 色板：这一档的底色（跟随系统是一半暗一半亮的对角），里面两道示意的侧栏 / 内容条
    preview: <span className="cset-pv-theme" style={{ background: t.swatch }}><i /><i /></span>
  }))
  return (
    <OptionTiles
      variant="preview"
      activation="manual"
      options={options}
      value={theme}
      onChange={(v) => setTheme(v as ThemeChoice)}
      ariaLabel={tr('settings.theme.group')}
      hook={{ 'data-app-themes': '' }}
    />
  )
}
