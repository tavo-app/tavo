import type { ReactNode } from 'react'
import type { PermissionTier } from '../../../../shared/permissionTiers'
import './permissionTierScenes.css'

/** 一叠字行：从 (x, y) 起每 8 个单位一行 */
function Lines({ x, y, ws, far }: { x: number; y: number; ws: number[]; far?: boolean }): JSX.Element {
  return <>{ws.map((w, i) => <rect key={i} className={far ? 'pts-ln2' : 'pts-ln'} x={x} y={y + i * 8} width={w} height={3.5} rx={1.75} />)}</>
}

function Scene({ children }: { children: ReactNode }): JSX.Element {
  return <svg viewBox="0 0 300 118" preserveAspectRatio="xMidYMid slice">{children}</svg>
}

const cautious = (
  <Scene>
    <rect className="pts-doc" x={44} y={30} width={58} height={72} rx={6} transform="rotate(-7 73 66)" />
    <rect className="pts-doc" x={56} y={26} width={60} height={76} rx={6} />
    <Lines x={64} y={38} ws={[40, 30, 42, 24, 36, 30]} />
    <g className="pts-scan">
      <rect className="pts-soft" x={54} y={50} width={64} height={14} rx={3} />
      <rect className="pts-acc" x={54} y={63} width={64} height={1.4} rx={0.7} />
    </g>
    <rect className="pts-doc" x={204} y={56} width={50} height={54} rx={6} />
    <Lines x={212} y={66} ws={[32, 24, 34, 20]} far />
    <rect className="pts-doc" x={200} y={14} width={30} height={24} rx={8} />
    <path className="pts-doc pts-nostroke" d="M208 37.5 l-3 6 l8-6z" />
    <text className="pts-glyph" x={215} y={31} textAnchor="middle" fontSize={13}>?</text>
  </Scene>
)

// 围栏不画在 SVG 里：画布按 slice 裁两侧，画在里面的围栏在窄瓷片上只剩上下两条。它是一个跟着舞台四边走的虚线框
const standard = (
  <>
  <span className="pts-fence" />
  <Scene>
    <rect className="pts-doc" x={42} y={24} width={60} height={76} rx={6} />
    <rect className="pts-acc" x={48} y={37} width={3} height={3.5} rx={1} />
    <Lines x={54} y={37} ws={[34]} />
    <rect className="pts-acc" x={48} y={45} width={3} height={3.5} rx={1} />
    <rect className="pts-soft" x={54} y={45} width={40} height={3.5} rx={1.75} />
    <rect className="pts-acc" x={48} y={53} width={3} height={3.5} rx={1} />
    <rect className="pts-soft" x={54} y={53} width={28} height={3.5} rx={1.75} />
    <Lines x={54} y={61} ws={[38, 24]} />
    <rect className="pts-acc pts-write" x={54} y={77} width={32} height={3.5} rx={1.75} />
    <rect className="pts-doc" x={200} y={30} width={56} height={66} rx={6} />
    <Lines x={208} y={42} ws={[36, 28, 40, 22, 32]} far />
    <g transform="translate(234 15)">
      <path className="pts-soft" d="M7 0 L14 3 V8 C14 12.5 11 15.5 7 17 C3 15.5 0 12.5 0 8 V3 Z" />
      <path className="pts-acc-st" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" d="M4 8.5 l2.2 2.2 L10.4 6" />
    </g>
  </Scene>
  </>
)

const open = (
  <Scene>
    <rect className="pts-doc" x={30} y={20} width={72} height={54} rx={7} />
    <text className="pts-term" x={38} y={33} fontSize={9}>›_</text>
    <Lines x={38} y={40} ws={[48, 34, 54]} />
    <rect className="pts-acc" x={38} y={64} width={22} height={3.5} rx={1.75} />
    <rect className="pts-doc" x={-16} y={82} width={42} height={46} rx={6} transform="rotate(-14 5 105)" />
    <g strokeLinecap="round" strokeDasharray="60 400">
      <path className="pts-acc-st pts-stream" strokeWidth={1.2} opacity={0.75} d="M196 52 C 230 46, 262 36, 304 30" />
      <path className="pts-acc-st pts-stream" strokeWidth={1} opacity={0.5} d="M198 70 C 236 70, 266 74, 304 76" />
      <path className="pts-acc-st pts-stream" strokeWidth={1} opacity={0.35} d="M192 88 C 226 94, 262 104, 304 112" />
    </g>
    <g className="pts-fly">
      <rect className="pts-doc" x={228} y={14} width={34} height={42} rx={5} transform="rotate(10 245 35)" />
      <Lines x={235} y={24} ws={[18, 14, 20]} far />
      <circle className="pts-acc" cx={212} cy={58} r={1.8} />
      <circle className="pts-acc" cx={240} cy={66} r={1.4} />
      <circle className="pts-acc" cx={262} cy={58} r={1.6} />
      <circle className="pts-acc" cx={222} cy={92} r={1.3} />
    </g>
    <g className="pts-fly pts-fly-late">
      <rect className="pts-doc" x={262} y={66} width={40} height={48} rx={6} transform="rotate(18 282 90)" />
    </g>
  </Scene>
)

/** 每一档一幕；要暂时拿掉某一档的氛围写 null（舞台照常，只剩形象和聚光） */
export const TIER_SCENES: Record<PermissionTier, ReactNode> = { cautious, standard, open }
