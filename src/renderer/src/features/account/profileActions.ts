// 改头像、改昵称的共用逻辑：设置 › 账号里的资料编辑器与右上角「个人资料」弹窗共用这一份，别各写一套。
import { useEffect, useState } from 'react'
import type { AccountError, AccountResult, AccountStatus } from '../../../../shared/account.ts'
import { useAvatar } from './useAvatar.ts'

/** 选中的图片 → 居中裁方形、缩到 256 → PNG 字节。主进程再校验类型与大小 */
export async function toAvatarPng(file: File): Promise<Uint8Array> {
  const bmp = await createImageBitmap(file)
  const side = Math.min(bmp.width, bmp.height)
  const c = document.createElement('canvas')
  c.width = c.height = 256
  c.getContext('2d')!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256)
  bmp.close()
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'))
  if (!blob) throw new Error('encode failed')
  return new Uint8Array(await blob.arrayBuffer())
}

export interface ProfileActions {
  avatar: string | null
  name: string
  setName: (v: string) => void
  dirty: boolean
  busy: boolean
  saved: boolean
  err: AccountError | null
  saveName: () => void
  pickAvatar: (f: File | undefined) => void
}

export function useProfileActions(st: AccountStatus): ProfileActions {
  const avatar = useAvatar(st.avatarRev)
  const [name, setNameRaw] = useState(st.name ?? '')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [err, setErr] = useState<AccountError | null>(null)

  // 打开时顺手刷新一次资料（主进程有 5 分钟节流）
  useEffect(() => { void window.api.account.refreshProfile() }, [])
  useEffect(() => { setNameRaw(st.name ?? '') }, [st.name])

  const act = async (f: () => Promise<AccountResult>): Promise<void> => {
    setBusy(true); setErr(null); setSaved(false)
    try { const r = await f(); if (r.ok) setSaved(true); else setErr(r.error) } finally { setBusy(false) }
  }
  const dirty = name.trim() !== (st.name ?? '') && name.trim().length > 0

  return {
    avatar, name, dirty, busy, saved, err,
    setName: (v) => { setNameRaw(v); setSaved(false) },
    saveName: () => { if (dirty && !busy) void act(() => window.api.account.updateName(name)) },
    pickAvatar: (f) => {
      if (!f || busy) return
      void (async () => {
        let bytes: Uint8Array
        try { bytes = await toAvatarPng(f) } catch { setErr('bad-image'); return }
        await act(() => window.api.account.setAvatar(bytes, 'image/png'))
      })()
    }
  }
}
