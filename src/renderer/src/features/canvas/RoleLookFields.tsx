// 角色编辑器里选头像和颜色的那一块：放在点名片上的大头像弹出来的浮层里（CanvasRoleEditor 管开合），分「头像」「颜色」两页。
// 只给自建角色：内置角色的脸和颜色是固定的，身份靠它认（由调用方决定出不出这个入口）。
// 选中哪一格、存什么、色号框和色相滑杆怎么跟颜色对上，都在 roleLookModel.ts（有测试）；这里只接线。
// 格子用共享的色板格（ui/SwatchGrid），里面画的是不带定时器的那一帧 —— 十几张一起眨眼太闹，会动的只留名片上那一个。
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { SwatchGrid } from '../../ui/SwatchGrid'
import { Segmented } from '../../ui/Segmented'
import { HelpTip } from '../../ui/HelpTip'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { RoleFaceFrame } from '../../ui/mascot/RoleFace'
import { ROLE_FACE_PRESETS } from '../../ui/mascot/roleFaceShapes.ts'
import { ROLE_FACE_COLORS, normalizeRoleColor, roleColorFromHue } from '../../ui/mascot/roleFaceShade.ts'
import { useT } from '../../i18n.ts'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { LOOK_COLOR_NAMES, LOOK_FACE_NAMES, lookColorPreset, lookFacePatch, lookFaceValue, lookHexInput, lookHueFor, lookHueTrack, lookShown } from './roleLookModel.ts'
import './roleLook.css'

/** 新角色的灰没有色相：滑杆先停在天蓝附近，一拖就从这里起 */
const HUE_START = 230

type LookPage = 'face' | 'color'

export function RoleLookFields({ face, color, onChange }: {
  face: string | undefined
  color: string
  onChange: (patch: { face?: string | undefined; color?: string }) => void
}): JSX.Element {
  const tr = useT()
  const [page, setPage] = useState<LookPage>('face')
  const [hue, setHue] = useState(() => lookHueFor(color, HUE_START))
  /** 色号框里该摆什么：当前颜色规整后的写法；存档里的颜色认不出（手改成了 red 这类）就空着，只显示占位字 */
  const shownHex = (c: string): string => normalizeRoleColor(c) ?? ''
  const [hex, setHex] = useState(() => shownHex(color))

  // 颜色被别处改了（点了预设色、拖了滑杆、填了色号）：滑杆和色号框跟过去。
  // 正在敲的色号只要已经等于当前颜色就不动它（敲 #FB923C 时不把它改写成小写）
  useEffect(() => {
    const now = normalizeRoleColor(color)
    setHue((h) => lookHueFor(color, h))
    setHex((text) => (now !== null && lookHexInput(text, true) === now ? text : now ?? ''))
  }, [color])

  /** 色号敲完了（离开输入框 / 按回车）：这时才认三位简写；没写完的放回当前的颜色，不留半截 */
  const commitHex = (): void => {
    const next = lookHexInput(hex, true)
    if (next && next !== normalizeRoleColor(color)) onChange({ color: next })
    setHex(next ?? shownHex(color))
  }

  // 浮层被点外面（或直接点「保存」）收起时，Popover 在按下鼠标的那一刻就把自己卸掉了，比「焦点移走 → 输入框失焦」早，
  // 还没认的三位简写来不及经过 onBlur 就丢了（评审 2026-11-27）。卸载时拿最后一次提交的值补认一次，规则和失焦时一样
  const latest = useRef({ hex, color, onChange })
  useLayoutEffect(() => { latest.current = { hex, color, onChange } })
  useLayoutEffect(() => () => {
    const { hex: text, color: now, onChange: emit } = latest.current
    const next = lookHexInput(text, true)
    if (next && next !== normalizeRoleColor(now)) emit({ color: next })
  }, [])
  const customId = 're-look-custom-' + useId().replace(/[^A-Za-z0-9]/g, '')

  const shown = lookShown(color)
  const track = lookHueTrack()
  const vars = { '--_c-d': shown.dark, '--_c-l': shown.light, '--_track-d': track.dark, '--_track-l': track.light } as CSSProperties
  /** 选中的是哪张脸（团子 = 不给 face，和 RoleFace 的约定一样） */
  const picked = lookFaceValue(face)
  const faceArg = (id: string): string | undefined => (id === 'dango' ? undefined : id)

  return (
    <div className="re-look">
      <Segmented
        className="re-look-tabs"
        label={tr('panels.role.lookChange')}
        value={page}
        options={[{ value: 'face', label: tr('panels.role.faceLabel') }, { value: 'color', label: tr('panels.role.colorLabel') }]}
        onPick={setPage}
      />

      {/* 两页的格子一样高（都是两行），一直挂着、只藏起一页，换页时浮层不变；「自定义」那一行单独放在展开区里，只在颜色页展开 ——
          浮层的高度只差这一行，跟着它的展开 / 收起过渡，不是一下跳过去（15a「宽高不许硬切」）。
          色号和滑杆的位置记在这个组件自己身上：展开区收起时卸掉输入框也不丢，回到颜色页还是原来的样子 */}
      <div className="re-look-body">
      <div className="re-look-page" data-testid="role-look-face" hidden={page !== 'face'}>
        <SwatchGrid
          size="lg"
          cols={8}
          ariaLabel={tr('panels.role.faceLabel')}
          options={ROLE_FACE_PRESETS.map((id) => ({
            value: id,
            label: tr(LOOK_FACE_NAMES[id]),
            swatch: <RoleFaceFrame face={faceArg(id)} color={color} size={24} />
          }))}
          value={picked}
          onChange={(v) => onChange(lookFacePatch(v))}
        />
      </div>

      <div className="re-look-page" data-testid="role-look-color" hidden={page !== 'color'}>
        {/* 每个色块画的是「你选的那张脸换成这个颜色」：选的就是看到的，不用在色点和头像之间来回对 */}
        <SwatchGrid
          size="lg"
          cols={6}
          ariaLabel={tr('panels.role.colorLabel')}
          options={ROLE_FACE_COLORS.map((c) => ({ value: c, label: tr(LOOK_COLOR_NAMES[c]), swatch: <RoleFaceFrame face={faceArg(picked)} color={c} size={24} /> }))}
          value={lookColorPreset(color)}
          onChange={(c) => onChange({ color: c })}
        />
      </div>

      <MotionDisclosure open={page === 'color'} id={customId} className="re-look-more">
        <div className="re-field">
          <div className="re-look-custom" style={vars} data-testid="role-look-custom">
            <span className="re-hint">{tr('panels.role.colorCustom')}</span>
            <HelpTip text={tr('panels.role.lookHint')} label={tr('panels.role.colorCustom')} />
            <input
              type="range"
              className="re-look-hue"
              min={0}
              max={359}
              step={1}
              value={hue}
              aria-label={tr('panels.role.colorHue')}
              aria-valuetext={`${hue}°`}
              data-testid="role-look-hue"
              onChange={(e) => {
                const next = Number(e.target.value)
                setHue(next)
                onChange({ color: roleColorFromHue(next) })
              }}
            />
            <input
              type="text"
              className="re-look-hex"
              value={hex}
              maxLength={7}
              spellCheck={false}
              autoComplete="off"
              placeholder="#rrggbb"
              aria-label={tr('panels.role.colorHex')}
              data-testid="role-look-hex"
              onChange={(e) => {
                setHex(e.target.value)
                // 正在敲：只认写满的六位（敲到 #fb9 时不当成三位简写，见 lookHexInput）
                const next = lookHexInput(e.target.value)
                if (next) onChange({ color: next })
              }}
              onBlur={commitHex}
              onKeyDown={(e) => {
                if (!isCommitEnter(e)) return
                e.preventDefault()
                commitHex()
              }}
            />
          </div>
        </div>
      </MotionDisclosure>
      </div>
    </div>
  )
}
