// 征询卡总开关的运行时策略。零 electron：prefs 注入唯一读源，宿主与插件共用，裸 Node 可测。
// 只影响「新摆交互卡」；已有卡 / 展示卡 / 工具审批 / 付费授权都不在这里清除或放行。

export const CARD_RULE = '后续以[宿主征询卡设置]通知为准。需要用户做选择、核对信息、补几项资料或拖数值时，用卡片工具 card_choose / card_confirm / card_form / card_slider（未见先 ToolSearch 查 card_），别在正文列编号选项让用户回字；摆卡后宿主会结束本轮，不要替用户选、不要按推荐继续。删除、批量改动、不可逆或付费前，必须用 card_confirm 让用户确认（付费带 pay），不要直接执行。纯问答、开放讨论、不影响结果的小细节、用户已明确说“直接做”的，不用卡。' // i18n-allow: 发给 AI 的话
export const CARD_TEXT_RULE = '用户已在设置中关闭征询卡，后续以[宿主征询卡设置]通知为准：需要用户选择、确认或补充资料时，在正文简短询问并结束本轮，等用户明确回复；不要调用交互卡工具、不要替用户选择或把关闭当作同意。需要接入插件时请用户在输入框 @ 选择插件。权限审批与付费授权仍照常；需要新的付费口令授权时，请用户先在「设置 → AI → 征询卡」重新开启，不得用文字答应替代授权或绕过闸门。' // i18n-allow: 发给 AI 的话
export const CARD_DISABLED_REFUSAL = '征询卡已关闭，未展示卡片、未获用户同意，也不会因此暂停本轮。' + CARD_TEXT_RULE // i18n-allow: 工具返回给 AI 的话

let readEnabled: () => boolean = () => true
/** 只由主进程 prefs 注册；不是 MCP / 渲染层可写的开关。默认开，兼容没有该偏好的旧用户。 */
export function setChatCardsEnabledReader(read: () => boolean): void { readEnabled = read }
export function chatCardsEnabled(): boolean { return readEnabled() !== false }

/** 仅在真正投递到 CLI 时拼接，不改显示原文 / 队列 / 草稿。开关变化只提醒一次，不为更新策略强停进程或后台任务。
 *  首次默认开启不加字节；首次关闭也给一条明确覆盖旧会话规则的提示（resume 历史中可能仍有旧规则）。 */
export function withChatCardPreference(state: { chatCardsPreference?: boolean; rec?: { owner?: string } }, message: string): string {
  // 无人值守会话本来就不征询，不能把用户的显示偏好变成「请去问用户」。
  if (state.rec?.owner === 'schedule') return message
  // 原生斜杠命令不能拼正文；也不消耗下一条普通消息的设置提醒。
  if (message.trimStart().startsWith('/')) return message
  const enabled = chatCardsEnabled()
  const previous = state.chatCardsPreference
  if (previous === enabled) return message
  state.chatCardsPreference = enabled
  if (previous === undefined && enabled) return message
  const rule = enabled ? '用户已重新开启征询卡，之后按以下规则征询（不代表任何事项已获同意）：' + CARD_RULE : CARD_TEXT_RULE // i18n-allow: 发给 AI 的话
  return message + '\n\n[宿主征询卡设置] ' + rule // i18n-allow: 发给 AI 的话
}
