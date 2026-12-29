// 字标 C 等宽格 TΛVO_（2026-12-01 定稿）。这里是小尺寸版（笔画 10.6 单位，字标高 24px 以下用），
// 和官网 site/assets/wordmark.svg 同一份形状；安装盘 tools/dmg-bg.svg 用的是大尺寸版（笔画 9）。颜色跟 currentColor 走。
// 读屏与验收脚本要的文字由调用方放（标题栏是 .sp-brand 里那段隐藏的产品名），本组件只画形状、aria-hidden。

const D = 'M7.00,18.0 h50.0 v10.6 h-50.0 Z M26.70,18.0 h10.6 V82.0 h-10.6 Z M64.00,82.00 L85.87,18.00 L94.13,18.00 L116.00,82.00 L104.80,82.00 L90.00,38.69 L75.20,82.00 Z M124.00,18.00 L145.87,82.00 L154.13,82.00 L176.00,18.00 L164.80,18.00 L150.00,61.31 L135.20,18.00 Z M205.00,18.0 H214.00 A21.0,21.0 0 0 1 235.00,39.00 V61.00 A21.0,21.0 0 0 1 214.00,82.0 H205.00 A21.0,21.0 0 0 1 184.0,61.00 V39.00 A21.0,21.0 0 0 1 205.00,18.0 Z M205.00,28.6 A10.4,10.4 0 0 0 194.6,39.00 V61.00 A10.4,10.4 0 0 0 205.00,71.4 H214.00 A10.4,10.4 0 0 0 224.40,61.00 V39.00 A10.4,10.4 0 0 0 214.00,28.6 Z'

/** height：整个字标的高（含上下各 4 单位留白；字高 = height × 64 / 72） */
export function TavoWordmark({ height = 11, className }: { height?: number; className?: string }): JSX.Element {
  return (
    <svg className={className} viewBox="-2 14 293.0 72" height={height} width={Math.round(height * 293.0 / 72 * 10) / 10} aria-hidden="true" focusable="false">
      <path d={D} fill="currentColor" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
      <rect x="248.00" y="71.40" width="40.0" height="10.6" rx="3.50" fill="currentColor" />
    </svg>
  )
}
