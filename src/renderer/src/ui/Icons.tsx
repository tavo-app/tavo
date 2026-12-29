// 极简线条图标集（Lucide 风格）：统一 1.6 描边、圆角端点、currentColor
import type { SVGProps } from 'react'

interface IconProps extends SVGProps<SVGSVGElement> {
  size?: number
}

function Svg({ size = 16, children, ...rest }: IconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...rest}
    >
      {children}
    </svg>
  )
}

export const TerminalIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <polyline points="4 17 10 11 4 5" />
    <line x1="12" y1="19" x2="20" y2="19" />
  </Svg>
)

export const CodeIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <polyline points="16 18 22 12 16 6" />
    <polyline points="8 6 2 12 8 18" />
  </Svg>
)

export const ImageIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="3" y="3" width="18" height="18" rx="4" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <path d="m21 15-4.35-4.35a1.5 1.5 0 0 0-2.12 0L5 20" />
  </Svg>
)

export const FolderIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
  </Svg>
)

export const FolderOpenIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="m6 14 1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.93a2 2 0 0 1 1.66.9l.82 1.2a2 2 0 0 0 1.66.9H18a2 2 0 0 1 2 2v2" />
  </Svg>
)

export const FileIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
  </Svg>
)

export const ChevronRightIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <polyline points="9 18 15 12 9 6" />
  </Svg>
)

export const ChevronLeftIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <polyline points="15 18 9 12 15 6" />
  </Svg>
)

export const ChevronDownIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <polyline points="6 9 12 15 18 9" />
  </Svg>
)

export const PlusIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </Svg>
)

/* 新建文件 / 新建文件夹。用「带加号的文件/文件夹」而不是一个光秃秃的 +，
   是照 IDE 的惯例：文件树头部两个图标各自说清建的是什么，不用点开菜单再选一次 */
export const PaperclipIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
  </Svg>
)

/** 输入框工具组用：@ 与 / 画成线条图标（原先是文字字符，和旁边的线条图标风格不统一） */
export const AtSignIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" />
  </Svg>
)

export const SlashIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M16 4 8 20" />
  </Svg>
)

export const EyeIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
  </Svg>
)

export const FilePlusIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
    <line x1="12" y1="12" x2="12" y2="18" />
    <line x1="9" y1="15" x2="15" y2="15" />
  </Svg>
)

export const FolderPlusIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
    <line x1="12" y1="10" x2="12" y2="16" />
    <line x1="9" y1="13" x2="15" y2="13" />
  </Svg>
)

/** 图钉：把内容模块钉在画板上（不受 5 个上限约束、不被自动清理） */
export const PinIcon = ({ size = 12 }: { size?: number }): JSX.Element => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 17v5" />
    <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
  </svg>
)

export const CloseIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <line x1="6" y1="6" x2="18" y2="18" />
    <line x1="18" y1="6" x2="6" y2="18" />
  </Svg>
)

export const RefreshIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
    <polyline points="21 3 21 9 15 9" />
  </Svg>
)

/** ⓘ：把次要说明收进悬停提示时用（如团队专家库 / 批量派活的提示、对话统计徽标、项目 Bot 面板） */
export const InfoIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <line x1="12" y1="11" x2="12" y2="16" />
    <line x1="12" y1="7.6" x2="12.01" y2="7.6" />
  </Svg>
)

export const SplitHIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="16" rx="4" />
    <line x1="12" y1="4" x2="12" y2="20" />
  </Svg>
)

export const SplitVIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="16" rx="4" />
    <line x1="3" y1="12" x2="21" y2="12" />
  </Svg>
)

export const CheckIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <polyline points="20 6 9 17 4 12" />
  </Svg>
)

export const CanvasIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="3" y="3" width="7" height="7" rx="1.5" />
    <rect x="14" y="3" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
    <rect x="14" y="14" width="7" height="7" rx="1.5" />
  </Svg>
)

export const GlobeIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18" />
    <path d="M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
  </Svg>
)

export const PlayIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <polygon points="6 3 20 12 6 21 6 3" />
  </Svg>
)

export const MusicIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M9 18V5l12-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="18" cy="16" r="3" />
  </Svg>
)

export const CubeIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
    <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
    <line x1="12" y1="22.08" x2="12" y2="12" />
  </Svg>
)

export const PencilIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
  </Svg>
)

export const TrashIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M3 6h18" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </Svg>
)

export const PaletteIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <circle cx="13.5" cy="6.5" r="0.8" />
    <circle cx="17.5" cy="10.5" r="0.8" />
    <circle cx="8.5" cy="7.5" r="0.8" />
    <circle cx="6.5" cy="12.5" r="0.8" />
    <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.74 1.65-1.67 0-.43-.16-.81-.43-1.11a1.65 1.65 0 0 1 1.24-2.74H16a6 6 0 0 0 6-6c0-4.97-4.5-8.48-10-8.48Z" />
  </Svg>
)

export const SearchIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="7" />
    <line x1="21" y1="21" x2="16.5" y2="16.5" />
  </Svg>
)

export const CopyIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="9" y="9" width="13" height="13" rx="3" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </Svg>
)

export const GitBranchIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <line x1="6" y1="3" x2="6" y2="15" />
    <circle cx="18" cy="6" r="3" />
    <circle cx="6" cy="18" r="3" />
    <path d="M18 9a9 9 0 0 1-9 9" />
  </Svg>
)

export const MinusIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <line x1="5" y1="12" x2="19" y2="12" />
  </Svg>
)

/** 两份之间互通：一来一回两支箭头 */
export const SyncIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M4 8h14M14 4l4 4-4 4" />
    <path d="M20 16H6M10 12l-4 4 4 4" />
  </Svg>
)

export const UndoIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M3 7v6h6" />
    <path d="M3 13a9 9 0 1 0 3-7.7L3 8" />
  </Svg>
)

export const SparkleIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
    <path d="M18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z" />
  </Svg>
)

/* 两个 CLI 的品牌标识。**是按各自视觉特征手绘的几何近似，不是官方商标文件** ——
   官方 SVG 有商标约束，而这里只需要「一眼分得出是哪个」。
   两个都用 fill 而不是 stroke：这个尺寸（13px）下描边图形会糊成一团。 */

/** Claude：Anthropic 那个放射星芒。12 条辐条，长短交替 */
export const ClaudeIcon = ({ size = 16, ...rest }: IconProps): JSX.Element => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" {...rest}>
    {Array.from({ length: 12 }, (_, i) => {
      const a = (i * Math.PI) / 6
      // 长短交替：全等长会变成一个圆盘，认不出是星芒
      const r = i % 2 ? 6.4 : 9.2
      const w = i % 2 ? 1.15 : 1.4
      const [cx, cy] = [12 + Math.cos(a) * r * 0.55, 12 + Math.sin(a) * r * 0.55]
      return (
        <rect
          key={i}
          x={cx - w / 2}
          y={cy - r / 2}
          width={w}
          height={r}
          rx={w / 2}
          transform={`rotate(${(i * 30 + 90) % 360} ${cx} ${cy})`}
        />
      )
    })}
  </svg>
)

/** Codex：OpenAI 那个六重对称的花结。三个椭圆各转 60°，只描边 */
export const CodexIcon = ({ size = 16, ...rest }: IconProps): JSX.Element => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    {...rest}
  >
    {[0, 60, 120].map((d) => (
      <ellipse key={d} cx="12" cy="12" rx="4" ry="9.2" transform={`rotate(${d} 12 12)`} />
    ))}
  </svg>
)

export const BoardIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="3" y="4" width="5" height="16" rx="1.5" />
    <rect x="9.5" y="4" width="5" height="10" rx="1.5" />
    <rect x="16" y="4" width="5" height="13" rx="1.5" />
  </Svg>
)

export const GanttIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="3" y="5" width="10" height="3" rx="1.5" />
    <rect x="7" y="10.5" width="12" height="3" rx="1.5" />
    <rect x="5" y="16" width="8" height="3" rx="1.5" />
  </Svg>
)

export const ClockIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <polyline points="12 7 12 12 15 14" />
  </Svg>
)

export const FilesIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
  </Svg>
)

export const MessageIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
  </Svg>
)

export const DictIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M12 6.5A2.5 2.5 0 0 0 9.5 4H3v14h6a2 2 0 0 1 2 2M12 6.5A2.5 2.5 0 0 1 14.5 4H21v14h-6a2 2 0 0 0-2 2M12 6.5V21" />
  </Svg>
)

/** 「最小化」：一条横线（右下角通知卡共用） */
export const MinimizeIcon = (): JSX.Element => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M2.5 6h7" /></svg>
)

export const MicIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="9" y="2" width="6" height="12" rx="3" />
    <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
    <line x1="12" y1="19" x2="12" y2="22" />
  </Svg>
)

/** 发送。用向上箭头而不是纸飞机——对话输入框里这是现在的通用语言，
 *  而且在 15px 这个尺寸上箭头比纸飞机清楚得多。 */
export const SendIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <line x1="12" y1="19" x2="12" y2="5" />
    <polyline points="5 12 12 5 19 12" />
  </Svg>
)

/** 实心方块 —— 「停下正在跑的这一轮」。用填充而不是描边：
 *  它和旁边的发送箭头是同一个位置上的两种状态，必须一眼分得出来。 */
export const StopIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none" />
  </Svg>
)

export const BellIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
  </Svg>
)

/** 手机：设置 · 手机连接的身份图标（2026-11-02） */
export const PhoneIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="7" y="3" width="10" height="18" rx="2" />
    <path d="M11 18h2" />
  </Svg>
)

export const TidyIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="3" y="3" width="8" height="6" rx="1.5" />
    <rect x="13" y="3" width="8" height="6" rx="1.5" />
    <rect x="3" y="13" width="8" height="8" rx="1.5" />
    <rect x="13" y="13" width="8" height="5" rx="1.5" />
  </Svg>
)

export const MaximizeIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M4 9V4h5M20 15v5h-5M15 4h5v5M9 20H4v-5" />
  </Svg>
)

export const RestoreIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M9 4v5H4M15 20v-5h5M20 9h-5V4M4 15h5v5" />
  </Svg>
)

export const DesignIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="3" y="3" width="9" height="9" rx="2" />
    <circle cx="16.5" cy="16.5" r="4.5" />
  </Svg>
)

/** MCP 接入指示：插头 —— 表示「外部 AI 接进来了」 */
export const GearIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </Svg>
)

// 团队（两个人）：空间菜单里「加入团队」的图标（Lucide users）
export const UsersIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </Svg>
)

export const PlugIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M9 3v5" />
    <path d="M15 3v5" />
    <path d="M6 8h12v3a6 6 0 0 1-12 0z" />
    <path d="M12 17v4" />
  </Svg>
)

/** 钥匙：密钥柜 */
export const KeyIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <circle cx="7.5" cy="15.5" r="4.5" />
    <path d="M10.7 12.3 20 3" />
    <path d="M17 6l3 3" />
  </Svg>
)

/** 挂锁（锁着）：密钥柜锁定态 */
export const LockIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="4" y="10" width="16" height="11" rx="2" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3" />
  </Svg>
)

// ── Agent 命令条用的几个（沿用上面的 Svg 基座：24 viewBox / 1.6 描边 / round 端点）──

/** 压缩上下文：上下两条边界向中间收 */
export const CompressIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <line x1="4" y1="12" x2="20" y2="12" />
    <polyline points="9 6 12 9 15 6" />
    <polyline points="9 18 12 15 15 18" />
  </Svg>
)

/** 上下文占用：方格 —— Claude 的 /context 画出来就是一张彩色方格图 */
export const GridIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
    <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
    <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
    <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />
  </Svg>
)

/** 计划模式：清单 + 勾 */
export const PlanIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <line x1="10" y1="6" x2="20" y2="6" />
    <line x1="10" y1="12" x2="20" y2="12" />
    <line x1="10" y1="18" x2="20" y2="18" />
    <polyline points="3 6 4.5 7.5 7 5" />
    <polyline points="3 12 4.5 13.5 7 11" />
  </Svg>
)

/** 列表：三条横线 + 行首圆点（工具调用摘要行，同手机端 ICON.list） */
export const ListIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
  </Svg>
)

/** 筛选：三条渐短的线 */
export const FilterIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M4 7h16M7 12h10M10 17h4" />
  </Svg>
)

/** 用量：仪表盘指针 */
export const GaugeIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M4 18a8 8 0 1 1 16 0" />
    <line x1="12" y1="18" x2="16" y2="11" />
  </Svg>
)

/** 更多（二级命令菜单入口） */
export const MoreIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <circle cx="5" cy="12" r="1.2" />
    <circle cx="12" cy="12" r="1.2" />
    <circle cx="19" cy="12" r="1.2" />
  </Svg>
)

/** 机器：设置 ·「机器」页的行首图标（两层机架） */
export const ServerIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="4" y="4" width="16" height="7" rx="1.6" />
    <rect x="4" y="13" width="16" height="7" rx="1.6" />
    <path d="M8 7.5h.01M8 16.5h.01" />
  </Svg>
)

/** 本机：输入框「在哪跑」弹层里「本机」那一行（显示器） */
export const MonitorIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="12" rx="1.8" />
    <path d="M9 20h6M12 16v4" />
  </Svg>
)

/** 操作电脑：窗口上的指针（显示器留给「在哪跑 · 本机」，别混用） */
export const ComputerUseIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M20 10V6.5A2.5 2.5 0 0 0 17.5 4h-11A2.5 2.5 0 0 0 4 6.5v9A2.5 2.5 0 0 0 6.5 18H10" />
    <path d="M12.5 11.5l8 3-3.5 1.6-1.6 3.5z" />
  </Svg>
)

/** 换模型：芯片 */
export const ChipIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="7" y="7" width="10" height="10" rx="2" />
    <path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4" />
  </Svg>
)

/** 相机：画板快照按钮 */
export const CameraIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z" />
    <circle cx="12" cy="13" r="3" />
  </Svg>
)

/** 移入当前画布：开口方框 + 指向框内的箭头（双击菜单里「移到这里」，2026-10-17） */
export const MoveInIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
    <polyline points="9 8 13 12 9 16" />
    <line x1="3" y1="12" x2="13" y2="12" />
  </Svg>
)

/** 派活：交给谁 */
export const ArrowRightIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <line x1="5" y1="12" x2="19" y2="12" />
    <polyline points="13 6 19 12 13 18" />
  </Svg>
)

/** 交付：东西放进托盘 */
export const HandInIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M4 13v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" />
    <polyline points="8 9 12 13 16 9" />
    <line x1="12" y1="3" x2="12" y2="13" />
  </Svg>
)

export const WarnIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="M12 4 2.8 20h18.4Z" />
    <line x1="12" y1="10" x2="12" y2="14.5" />
    <line x1="12" y1="17.4" x2="12.01" y2="17.4" />
  </Svg>
)

export const StarIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9Z" />
  </Svg>
)

export const BriefcaseIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <rect x="3" y="7" width="18" height="13" rx="2" />
    <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </Svg>
)
