import { useRef, useState, type JSX, type ReactNode } from 'react'
import { useT } from '../../i18n.ts'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { RollingNumber } from '../../ui/motion/RollingNumber'
import { ConvStatusChip } from '../../ui/ConversationRow'
import { statusTagOf } from '../status/statusTag.ts'
import { useRunningCap } from './runningCap'
import { shownTile, tileChoiceOf, TILE_KEY, type StatusTile, type TileChoice } from './statusTileModel.ts'

export interface TileContent { count: number; rows: ReactNode }

const SPEC = { waiting: statusTagOf('approval', 0), running: statusTagOf('running', 0) }

function TileList({ count, rows }: TileContent): JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  useRunningCap(box, count)
  return <div className="split-status-scroll" ref={box}>{rows}</div>
}

export function StatusTiles(props: Record<StatusTile, TileContent>): JSX.Element {
  const tr = useT()
  const [choice, setChoice] = useState<TileChoice>(() => {
    try { return tileChoiceOf(localStorage.getItem(TILE_KEY)) } catch { return 'running' }
  })
  const shown = shownTile(choice, { waiting: props.waiting.count, running: props.running.count })
  const pick = (k: StatusTile): void => {
    const next: TileChoice = shown === k ? 'none' : k
    setChoice(next)
    try { localStorage.setItem(TILE_KEY, next) } catch { /* 存不进去不影响本次 */ }
  }
  const label = { waiting: tr('status.sidebar.waiting'), running: tr('settings.sidebar.runningChats') }
  const keys: StatusTile[] = ['waiting', 'running']
  return (
    <section className="split-status">
      <div className="split-status-tiles">
        {keys.map((k) => (
          <button key={k} type="button" className="split-status-tile" data-status-tile={k} disabled={props[k].count === 0}
            aria-expanded={shown === k} aria-controls={`split-status-${k}`} onClick={() => pick(k)}>
            <span className="conv-row-status" aria-hidden="true"><ConvStatusChip status={SPEC[k]} /></span>
            <span className="split-status-tile-n"><RollingNumber text={String(props[k].count)} /></span>
            <span className="split-status-tile-label">{label[k]}</span>
          </button>
        ))}
      </div>
      {keys.map((k) => (
        <MotionDisclosure key={k} open={shown === k} id={`split-status-${k}`}>
          <TileList {...props[k]} />
        </MotionDisclosure>
      ))}
    </section>
  )
}
