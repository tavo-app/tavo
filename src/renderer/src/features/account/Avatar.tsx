// 圆形头像。有图用图（主进程给的 data URL —— 渲染层不直接去外网拉图）；没图用名字/邮箱首字母 + 固定底色。
// 底色表和取色算法照笔纵画板的 Avatar.jsx：同一个人在两个产品里没头像时也是同一种颜色（15 号图纸规矩 ⑤：表达身份的颜色不跟主题走）。
const PALETTE = ['#7c6aed', '#f97316', '#10b981', '#3b82f6', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#f59e0b', '#06b6d4']

function hashColor(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return PALETTE[h % PALETTE.length]
}

export function Avatar({ name, email, src, size = 20 }: { name: string | null; email: string | null; src: string | null; size?: number }): JSX.Element {
  const label = (name || email || '').trim()
  const initial = ([...label][0] || '?').toUpperCase()
  return (
    <span className="acct-avatar" style={{ width: size, height: size, fontSize: Math.max(10, Math.floor(size * 0.46)), background: src ? 'transparent' : hashColor(email || label) }}
          aria-hidden="true">
      {src ? <img src={src} alt="" draggable={false} /> : initial}
    </span>
  )
}

/** 显示名：昵称 > 邮箱 @ 前面那段（同笔纵） */
export function displayName(name: string | null, email: string | null): string {
  return name || (email ? email.split('@')[0] : '')
}
