import { useId, useRef, useState, useLayoutEffect } from 'react'
import {
  BOT_ANIMALS,
  BOT_TINTS,
  ANIMAL_TINT,
  DEFAULT_BOT_PICTURE,
  botPictureParts,
  type BotAnimal,
  type BotTint,
  type BotAvatarPreset
} from '../../../../shared/botAvatar'
import type { BotIdentity } from '../../../../shared/projectBot'
import { useT } from '../../i18n'
import { ChevronLeftIcon, ChevronRightIcon, PencilIcon, CheckIcon, PlusIcon } from '../../ui/Icons'
import { usePopOrigin } from '../../ui/popOrigin.ts'
import { AnimalPicture } from './AnimalPicture'
import { BotPortrait } from './BotPortrait'
type Props = {
  projectId: string
  bot?: BotIdentity
  preset?: BotAvatarPreset
  preview?: string
  disabled: boolean
  onSelect: (id: BotAvatarPreset) => void
  onFile: (f?: File) => void
}
export function BotPicturePicker({ projectId, bot, preset, preview, disabled, onSelect, onFile }: Props) {
  const t = useT(),
    id = useId(),
    trigger = useRef<HTMLButtonElement>(null),
    box = useRef<HTMLDivElement>(null),
    track = useRef<HTMLDivElement>(null),
    file = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false),
    [explicit, setExplicit] = useState<BotTint | undefined>(),
    [compare, setCompare] = useState(false)
  const custom = !preset && (!!preview || (!!bot?.avatarVersion && !bot?.avatarPreset))
  const [animal, tint] = botPictureParts(preset ?? bot?.avatarPreset ?? DEFAULT_BOT_PICTURE)
  const idx = custom ? -1 : BOT_ANIMALS.indexOf(animal)
  const ptr = useRef<{ id: number; x: number; y: number } | null>(null),
    skip = useRef(0)
  const pick = (n: number) => {
    if (disabled) return
    const a = BOT_ANIMALS[(n + BOT_ANIMALS.length) % BOT_ANIMALS.length]
    onSelect(`${a}~${explicit ?? ANIMAL_TINT[a]}`)
  }
  const move = (d: number) => pick(idx < 0 ? (d < 0 ? BOT_ANIMALS.length - 1 : 0) : idx + d)
  const hue = (v: BotTint) => {
    if (disabled) return
    setExplicit(v)
    onSelect(`${animal}~${v}`)
  }
  useLayoutEffect(() => {
    const b = box.current,
      opener = trigger.current
    if (!b || !opener) return
    b.setAttribute('popover', 'auto')
    // Native light-dismiss and the opener must agree even when the user clicks it twice.
    opener.popoverTargetElement = b
    const toggle = () => setOpen(b.matches(':popover-open'))
    b.addEventListener('toggle', toggle)
    return () => {
      b.removeEventListener('toggle', toggle)
      opener.popoverTargetElement = null
    }
  }, [])
  const close = () => {
    box.current?.hidePopover()
    trigger.current?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    if (!open) return
    const pos = () => {
      const b = box.current,
        r = trigger.current?.getBoundingClientRect()
      if (!b || !r) return
      const h = b.offsetHeight,
        w = b.offsetWidth,
        l = Math.max(8, Math.min(innerWidth - w - 8, r.left)),
        top =
          r.bottom + 6 + h <= innerHeight - 8
            ? r.bottom + 6
            : r.top - h - 6 >= 8
              ? r.top - h - 6
              : Math.max(8, Math.min(innerHeight - h - 8, r.bottom + 6))
      b.style.left = l + 'px'
      b.style.top = top + 'px'
    }
    pos()
    track.current?.focus({ preventScroll: true })
    const ro = new ResizeObserver(pos)
    if (box.current) ro.observe(box.current)
    window.addEventListener('resize', pos)
    document.addEventListener('scroll', pos, true)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', pos)
      document.removeEventListener('scroll', pos, true)
    }
  }, [open])
  usePopOrigin(box, open)
  function animalTile(a: BotAnimal, offset: number) {
    const shade = explicit ?? (offset === 0 && !custom ? tint : ANIMAL_TINT[a])
    return (
      <button
        type="button"
        className="ba-tile"
        key={a}
        tabIndex={-1}
        aria-hidden="true"
        disabled={Math.abs(offset) > 1}
        data-offset={Math.abs(offset) > 1 ? 'away' : offset}
        onClick={() => {
          if (performance.now() >= skip.current && offset !== 0) pick(BOT_ANIMALS.indexOf(a))
          track.current?.focus({ preventScroll: true })
        }}
      >
        <AnimalPicture preset={`${a}~${shade}`} />
      </button>
    )
  }
  return (
    <div className="ba-picker">
      <button
        ref={trigger}
        type="button"
        className="ba-trigger"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        aria-label={t('teamUi.bot.picture.change')}
        data-bot-picture-trigger
        onClick={(e) => {
          e.preventDefault()
          const b = box.current
          if (!b) return
          if (b.matches(':popover-open')) close()
          else {
            setExplicit(!custom && tint !== ANIMAL_TINT[animal] ? tint : undefined)
            setCompare(false)
            b.showPopover()
          }
        }}
      >
        <BotPortrait projectId={projectId} bot={bot} preview={preview} preset={preset} />
        <span className="ba-pencil">
          <PencilIcon size={12} />
        </span>
      </button>
      <div
        ref={box}
        id={id}
        role="dialog"
        aria-label={t('teamUi.bot.picture.change')}
        className="ba-pop"
        data-pop=""
        data-bot-picture-pop
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            e.preventDefault()
            close()
          }
        }}
      >
        <div className="ba-line">
          <strong>{t('teamUi.bot.picture.title')}</strong>
          <button className="ui-btn ui-btn--sm ui-btn--ghost" type="button" onClick={close}>
            {t('teamUi.bot.picture.done')}
          </button>
        </div>
        <div
          ref={track}
          className="ba-carousel"
          role="group"
          tabIndex={0}
          aria-label={t('teamUi.bot.picture.title')}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              move(e.key === 'ArrowLeft' ? -1 : 1)
            } else if (e.key === 'Home' || e.key === 'End') {
              e.preventDefault()
              pick(e.key === 'Home' ? 0 : 5)
            }
          }}
        >
          <button
            type="button"
            className="ui-btn ui-btn--icon ui-btn--ghost"
            data-picture-prev
            onClick={() => move(-1)}
            aria-label={t('teamUi.bot.picture.prev')}
          >
            <ChevronLeftIcon size={16} />
          </button>
          <div
            className="ba-track"
            onPointerDown={(e) => {
              ptr.current = e.isPrimary && e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null
            }}
            onPointerCancel={() => {
              ptr.current = null
            }}
            onPointerUp={(e) => {
              const p = ptr.current
              ptr.current = null
              if (!p || p.id !== e.pointerId) return
              const dx = e.clientX - p.x
              if (Math.abs(dx) > 24 && Math.abs(dx) > 1.45 * Math.abs(e.clientY - p.y)) {
                skip.current = performance.now() + 340
                move(dx < 0 ? 1 : -1)
              }
            }}
          >
            {BOT_ANIMALS.map((a, i) => {
              let d = custom ? (i === 0 ? 1 : i === 5 ? -1 : 3) : (i - idx + 6) % 6
              if (d > 3) d -= 6
              return animalTile(a, d)
            })}
            {custom && (
              <span className="ba-tile" data-offset="0">
                <BotPortrait projectId={projectId} bot={bot} preview={preview} />
              </span>
            )}
          </div>
          <button
            type="button"
            className="ui-btn ui-btn--icon ui-btn--ghost"
            data-picture-next
            onClick={() => move(1)}
            aria-label={t('teamUi.bot.picture.next')}
          >
            <ChevronRightIcon size={16} />
          </button>
        </div>
        <div className="ba-dots" aria-hidden="true">
          {BOT_ANIMALS.map((a, i) => (
            <i key={a} data-on={i === idx} />
          ))}
        </div>
        {!custom && (
          <div className="ba-swatches" role="group" aria-label={t('teamUi.bot.picture.colour')}>
            {BOT_TINTS.map((v) => (
              <button
                type="button"
                key={v}
                data-tint={v}
                aria-label={t(`teamUi.bot.picture.${v}`)}
                aria-pressed={v === tint}
                onClick={() => hue(v)}
              >
                {v === tint && <CheckIcon size={14} />}
              </button>
            ))}
          </div>
        )}
        <div className="ba-foot">
          <button
            type="button"
            disabled={disabled}
            className="ui-btn ui-btn--sm ui-btn--ghost"
            onClick={() => file.current?.click()}
          >
            <PlusIcon size={12} />
            {t('teamUi.bot.upload')}
          </button>
          <button
            type="button"
            className="ui-btn ui-btn--sm ui-btn--ghost"
            aria-expanded={compare}
            onClick={() => setCompare(!compare)}
          >
            {t('teamUi.bot.picture.size')}
          </button>
        </div>
        {compare && (
          <div className="ba-size" data-picture-size>
            {BOT_ANIMALS.map((a) => (
              <AnimalPicture key={a} preset={`${a}~${explicit ?? ANIMAL_TINT[a]}`} />
            ))}
          </div>
        )}
        <span className="ba-sr" role="status">
          {custom ? t('teamUi.bot.picture.custom') : t(`teamUi.bot.picture.${animal}`)}
        </span>
      </div>
      <input
        ref={file}
        type="file"
        hidden
        data-bot-identity-file
        accept="image/png,image/jpeg,image/webp"
        disabled={disabled}
        aria-label={t('teamUi.bot.upload')}
        onChange={(e) => {
          const f = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          onFile(f)
        }}
      />
    </div>
  )
}
