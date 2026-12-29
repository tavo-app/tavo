import type { VoiceModelState } from '../../../../shared/voiceModel.ts'

/** 和 CLI 更新卡用同一组名字，图标颜色直接复用 .cliupd-ic[data-kind] */
export type VoiceModelKind = 'available' | 'downloading' | 'ready' | 'failed'

/** 通知卡此刻是哪种样子；asked = 用户在这个窗口点过麦克风 */
export function voiceModelKind(s: VoiceModelState, asked: boolean): VoiceModelKind | null {
  if (s.phase === 'downloading' || s.phase === 'failed') return s.phase
  if (s.phase === 'ready') return s.fresh ? 'ready' : null
  return asked ? 'available' : null
}
