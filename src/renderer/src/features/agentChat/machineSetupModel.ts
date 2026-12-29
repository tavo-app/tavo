import type { CloudMachine } from '../../../../shared/cloudMachines.ts'
import { isLanIp, isPrivateIp, parseServerAddress, serverAddressText, type SetupDownReason, type SetupView } from '../../../../shared/cloudMachineSetup.ts'

// 「填 IP 就能用」向导的纯判定（2026-12-21，有单测）：哪一屏、哪句话。状态机在主进程，这里只把 SetupView 翻成界面要的东西。

export type AddressCheck = 'ok' | 'bad' | 'private'
export function checkAddress(text: string): AddressCheck {
  const at = parseServerAddress(text)
  return !at ? 'bad' : isPrivateIp(at.host) ? 'private' : 'ok'
}
/** 编辑一台机器时，IP 那一格里先填什么 */
export function machineAddress(m: Pick<CloudMachine, 'transport'>): string { return serverAddressText({ host: m.transport.alias, port: m.transport.direct?.port ?? 22 }) }
/** 主进程里那份安装，是不是这个向导该照着画的：不是编辑某台时总是；编辑某台时只认改的正是它 */
export function isMine(v: Pick<SetupView, 'stage' | 'machineId'>, editing: string | undefined): boolean {
  return editing === undefined || (v.stage !== 'idle' && v.machineId === editing)
}

/** 「在哪跑」弹层底部那一行、以及芯片要不要说「安装中」 */
export function setupEntry(v: SetupView): 'none' | 'installing' | 'done' | 'resume' {
  if (v.stage === 'idle') return 'none'
  return v.stage === 'installing' ? 'installing' : v.stage === 'done' ? 'done' : 'resume'
}
/** 登录那一屏的四种样子 */
export function loginMode(v: SetupView): 'ready' | 'sudo' | 'password' | 'paste-only' {
  if (v.needs === 'none') return 'ready'
  if (v.needs === 'sudo') return 'sudo'
  return v.passwordAllowed ? 'password' : 'paste-only'
}
/** 连不上时说哪句：局域网里的机器没有安全组这回事。局域网里的「到不了」基本就是系统没允许本应用访问本地网络（macOS 15 起；没有那台机器时报的是超时） */
export function downKey(v: Pick<SetupView, 'downReason' | 'host'>): `cloud.setup.down.${SetupDownReason | 'lan.timeout' | 'lan.refused' | 'lan.unreachable'}` {
  const why = v.downReason ?? 'timeout'
  return (why === 'timeout' || why === 'refused' || why === 'unreachable') && isLanIp(v.host) ? `cloud.setup.down.lan.${why}` : `cloud.setup.down.${why}`
}
/** 各家控制台。只在用户点「打开控制台」时用内置浏览器打开，应用自己不连。 */
export const CONSOLES = { ali: 'https://ecs.console.aliyun.com/', tx: 'https://console.cloud.tencent.com/lighthouse', hw: 'https://console.huaweicloud.com/', ot: null } as const
export type Provider = keyof typeof CONSOLES | 'mac'
/** Mac 上缺东西时，让用户在那台 Mac 上自己跑的那一行 */
export const MAC_FIX = { tools: 'xcode-select --install', license: 'sudo xcodebuild -license accept' } as const
