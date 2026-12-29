// 团队成员这一轮是不是**以向用户提问收尾**（团队面板 P1b，补 P1a 的「等你」）。
//
// 背景：产品里审批钩子恒关（改成「先问再做」写进系统提示），成员又不能摆征询卡，所以 Claude / Codex 成员
// 想问你时只会结束这一轮 —— 面板原来显示「这一轮跑完」，看不出它在等你。这里看这一轮最后一段回复：
//   · 最后一行（去掉 markdown 收尾符号）以 ? / ？ 结尾
//   · 或末尾 160 字里有明确的请求句（请确认 / 请你选 / 等你决定 / 需要你… / Should I / Do you want / please confirm…）
// **保守**：宁可漏判（显示「这一轮跑完」，用户照样会去看）也不误报（满屏黄色「等你」会被当成噪声）。
// 只读纯文本，不带任何模型判断。纯函数，node --test 直接跑。

const ASK_PATTERNS = [
  /请(你)?(确认|选择|决定|告诉我|回复|批准|给出)/,
  /(等|需要)你(来)?(确认|决定|选择|回复|拍板|点头)/,
  /(要不要|是否需要|你希望|你想要|可以吗|行吗)/,
  /\b(should i|do you want|would you like|please confirm|let me know (if|whether|which)|which (one|option) do you)\b/i
]

export function endsWithQuestion(text: string | undefined): boolean {
  if (!text) return false
  const lines = text.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  // 代码块收尾的不算（多半是贴了一段代码 / 命令输出）
  if (!lines.length || lines[lines.length - 1].startsWith('```')) return false
  const last = lines[lines.length - 1].replace(/[*_`~>\s]+$/g, '')
  if (/[?？]$/.test(last)) return true
  const tail = text.trim().slice(-160)
  return ASK_PATTERNS.some((re) => re.test(tail))
}
