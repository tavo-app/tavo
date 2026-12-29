// TeamConfirm 的纯逻辑（团队任务 UI b1）。零 import。
/** 主色确认框打开后多久内的键盘激活不算：「全部确认（n）」上按住回车，对话框一开默认焦点就在主色「确认」上，键盘重复会直接确认 n 条 */
export const CONFIRM_ARM_MS = 300
/** 这次点击算不算：鼠标（detail > 0）随时算；键盘激活（detail === 0）要等打开满 CONFIRM_ARM_MS */
export const okIntent = (detail: number, sinceOpenMs: number): boolean => detail > 0 || sinceOpenMs >= CONFIRM_ARM_MS
/** 按住回车 / 空格时的键盘自动重复：系统重复起始延迟常有几百 ms，第一次重复可能落在 CONFIRM_ARM_MS 之后、okIntent 挡不住，
 *  所以在对话框的 window capture keydown 里见到 repeat 的 Enter / Space 就 preventDefault（按钮不会被这次按键激活）。首次按下不挡 */
export const isKeyRepeatActivation = (e: { key: string; repeat: boolean }): boolean => e.repeat && (e.key === 'Enter' || e.key === ' ') // ime-allow: 确认框按钮的键盘激活，不是文本输入
