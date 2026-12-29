import { useEffect, useState } from 'react'
import { readSavedPicture, useRowIdentity } from './botAppearanceCache'
import { DEFAULT_BOT_PICTURE, type BotAvatarPreset } from '../../../../shared/botAvatar'
import { AnimalPicture } from './AnimalPicture'
import { UsersIcon } from '../../ui/Icons'
import { useT } from '../../i18n'
import './botAnimals.css'
import type { BotIdentity } from '../../../../shared/projectBot'
/** Only the scoped avatar IPC may read saved bytes; never turn a user string into an image URL. */
export function BotPortrait({
  projectId,
  bot,
  preview,
  preset,
  loading = false
}: {
  projectId: string
  bot?: BotIdentity
  preset?: BotAvatarPreset
  loading?: boolean
  preview?: string
}): JSX.Element {
  const id = bot?.id,
    version = bot?.avatarVersion
  const [saved, setSaved] = useState<{ projectId: string; id: string; version: string; url: string } | null>(null)
  useEffect(() => {
    if (!id || !version || bot?.avatarPreset) return
    let dead = false
    readSavedPicture(projectId, id, version)
      .then((url) => {
        if (dead) return
        if (url) setSaved({ projectId, id, version, url })
      })
      .catch(() => {})
    return () => {
      dead = true
    }
  }, [id, projectId, version, bot?.avatarPreset])
  const pick = preset ?? (!preview ? bot?.avatarPreset : undefined)
  const src =
    preview ?? (saved?.projectId === projectId && saved.id === id && saved.version === version ? saved.url : null)
  return (
    <span className="pbot-face" aria-hidden="true">
      {!pick && src ? (
        <img src={src} alt="" />
      ) : loading || (!pick && version && !src) ? (
        <UsersIcon size={16} />
      ) : (
        <AnimalPicture preset={pick ?? DEFAULT_BOT_PICTURE} />
      )}
    </span>
  )
}
export function BotBadge() {
  const t = useT()
  return (
    <span className="bot-kind-mark" data-bot-badge>
      {t('teamUi.bot.picture.badge')}
    </span>
  )
}
export function BotIdentityMark({ projectId, botId, showName = false,showBadge = true,framePortrait }: { projectId: string; botId: string; showName?: boolean;showBadge?: boolean;framePortrait?:(face:JSX.Element)=>JSX.Element }) {
  const bot = useRowIdentity(projectId, botId)
  const t = useT()
  const face=<BotPortrait projectId={projectId} bot={bot} loading={!bot}/>
  return (
    <span className="bot-identity-mark" data-bot-mark={botId} data-named={showName || undefined} aria-label={showName ? undefined : bot?.name}>
      {framePortrait?framePortrait(face):face}
      {showName && <strong className="pbot-title-name" dir="auto">{bot?.name ?? t('teamUi.bot.coordinator')}</strong>}
      {showBadge && <BotBadge />}
    </span>
  )
}
export async function localPortrait(file: File): Promise<Uint8Array> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024 || !file.size)
    throw Error('avatar')
  const im = await createImageBitmap(file)
  try {
    const size = Math.min(im.width, im.height)
    const c = document.createElement('canvas')
    c.width = c.height = 192
    const ctx = c.getContext('2d')
    if (!ctx || !size || im.width * im.height > 18000000) throw Error('avatar')
    ctx.drawImage(im, (im.width - size) / 2, (im.height - size) / 2, size, size, 0, 0, 192, 192)
    const png = await new Promise<Blob>((resolve, reject) =>
      c.toBlob((b) => (b ? resolve(b) : reject(Error('avatar'))), 'image/png')
    )
    return new Uint8Array(await png.arrayBuffer())
  } finally {
    im.close()
  }
}
