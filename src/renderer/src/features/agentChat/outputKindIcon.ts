// 产出物种类 → 图标：「会话文件」目录 / 每次回复末尾的文件链接（TurnOutputsButton.tsx）和征询卡上 `files` 的快速打开按钮（CardView.tsx）共用这一张，
// 免得两处各抄一份、加了新种类只改一边。单独成文件是因为从 .tsx 里导出带推断类型的图标表会撞 TS4023（IconProps 没导出，没法在声明里命名）。
import type { ComponentType } from 'react'
import type { OutputKind } from '../../../../shared/turnOutput.ts'
import { ImageIcon, PlayIcon, MusicIcon, CubeIcon, GlobeIcon, FileIcon, CodeIcon } from '../../ui/Icons'

export const KIND_ICON: Record<OutputKind, ComponentType<{ size?: number }>> = { image: ImageIcon, video: PlayIcon, audio: MusicIcon, model: CubeIcon, html: GlobeIcon, md: CodeIcon, file: FileIcon }
