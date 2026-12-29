// 自己的头像图：右上角头像菜单与资料编辑器共用这一份，别各写一套。
import { useEffect, useState } from 'react'

/** 上一次取到的头像（模块级）：头像按钮重新挂载时先用它，免得闪一下首字母 */
let last: { rev: number; src: string | null } | null = null

/** rev = 头像版本号，0 = 没登录或没头像。只在版本变了时取一次；换版本、退出登录、卸载之后才到的旧图丢掉 */
export function useAvatar(rev: number): string | null {
  const [src, setSrc] = useState<string | null>(() => (rev && last?.rev === rev ? last.src : null))
  useEffect(() => {
    if (!rev) { last = null; setSrc(null); return }
    let live = true
    void window.api.account.avatar().then((got) => {
      if (!live) return
      last = { rev, src: got }
      setSrc(got)
    })
    return () => { live = false }
  }, [rev])
  return src
}
