// 改进计划（统计带随机设备编号，默认关）在渲染层的几个动作。状态只在主进程一份（main/diagnostics/telemetry.ts），这里不另存。
import { publishPrefs } from '../../prefsLive'
import { getLang } from '../../i18n.ts'

export type ImproveState = Awaited<ReturnType<Window['api']['telemetry']['improve']>>

const syncPrefs = async (): Promise<void> => { publishPrefs(await window.api.prefs.get()) }

/** 加入 / 不加入。失败会抛，由使用处说「没能保存」 */
export async function setImprove(on: boolean): Promise<ImproveState> {
  const s = await window.api.telemetry.improve('set', on)
  await syncPrefs().catch(() => {})
  return s
}

/** 首启引导是中途离开的（没走到最后那一步）：按不加入记下，以后也不再弹 */
export async function settleImprove(): Promise<void> {
  if (!(await window.api.telemetry.improve('state')).asked) await setImprove(false)
}

export function openPrivacyPage(): void {
  void window.api.shell.openExternal(`https://eas.biily.top/${getLang() === 'en' ? 'en/' : ''}privacy.html`)
}
