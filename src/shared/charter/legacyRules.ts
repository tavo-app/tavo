// 旧拼装文字里的每一条规则 + 探针。影子模式靠它回答「旧文字有的，新纲领丢了没有」。
// 探针匹配的是**语义关键词**而不是整句：新纲领可以改写措辞，但关键词必须还在。
// 规则来源：capabilityGuidance.ts（能力指引）、shared/agentChat.ts（OUTPUT_STYLE_PROMPT / ASK_FIRST_PROMPT）、
// executionPlanGuidance.ts、timelineRuntime.ts 的 timelineGuidance、pluginRouteGuidance.ts 的 ROUTE_HEAD（plugin-routes 探针）。改那几处文字时回来对一遍 —— legacyRules.test.ts 会拿真实旧文字验证探针。
// 以下全是发给 AI 的探针正则，不是界面文字。// i18n-allow: AI 面向文本

export interface LegacyRule {
  id: string
  label: string
  test: RegExp
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function legacyRules(ctx: { guidanceDir: string }): LegacyRule[] {
  return [
    { id: 'style-emoji', label: '输出风格：不用 emoji', test: /emoji/ },
    { id: 'style-headings', label: '输出风格：标题最多三级', test: /三级/ },
    { id: 'style-hr', label: '输出风格：不用分隔线', test: /分隔线/ },
    { id: 'style-inline-code', label: '输出风格：文件名路径命令用行内代码', test: /行内代码/ },
    { id: 'ask-first', label: '先问再做', test: /停下等我回复/ },
    { id: 'guidance-dir', label: '指引目录路径', test: new RegExp(esc(ctx.guidanceDir)) },
    { id: 'no-assume-connected', label: '是否已连接以实际工具清单和调用结果为准', test: /实际工具清单/ },
    { id: 'canvas-frame', label: '报告/图片/预览放进所属 Frame（canvas.md）', test: /canvas\.md/ },
    { id: 'skill-boundary', label: '操作画布遵守 SKILL.md 的边界', test: /SKILL\.md/ },
    { id: 'secrets-file', label: '缺凭证读 secrets.md', test: /secrets\.md/ },
    { id: 'secrets-not-in-chat', label: '密钥不进对话', test: /密钥.{0,6}(聊天|对话)/ },
    { id: 'bizone-generate-file', label: '笔纵读 generate.md', test: /generate\.md/ },
    { id: 'bizone-quote-first', label: '生成前先报价再确认', test: /先报价/ },
    { id: 'bizone-no-regenerate', label: '断线不重复生成', test: /不重复生成/ },
    { id: 'bizone-attach', label: '笔纵按需载入先调 bizone_attach', test: /bizone_attach/ },
    { id: 'bizone-missing', label: '笔纵未找到时不宣称可生成', test: /未找到/ },
    { id: 'workbench-off', label: '工作台模块已禁用，不恢复不绕过', test: /工作台模块已禁用/ },
    { id: 'bizone-off', label: '笔纵模块已禁用，不自动启用', test: /笔纵模块已禁用/ },
    { id: 'design-file', label: '做界面先读 design.md 立设计系统', test: /design\.md/ },
    { id: 'process-cleanup', label: '起的实例 / 开发服务器用完即关；验证默认静默不抢前台', test: /用完即关/ },
    { id: 'plugins-file', label: '外部服务先看插件（plugins.md）', test: /plugins\.md/ },
    { id: 'plugin-routes', label: '插件路由（征询卡一键接入）', test: /插件路由：[^\n]*card_choose/ },
    { id: 'user-rules-continue', label: '用户与项目原有规则继续适用', test: /原有规则继续适用/ },
    { id: 'plan-create', label: '多步骤任务动手前 plan_create', test: /plan_create/ },
    { id: 'plan-done', label: '完成并验证后 step_update reported_done', test: /reported_done/ },
    { id: 'timeline-record', label: '绑定时间线插件时交付成果用 timeline_record', test: /timeline_record/ }
  ]
}

export const LEGACY_RULE_IDS: string[] = legacyRules({ guidanceDir: '/x' }).map((r) => r.id)

export interface CoverageReport {
  /** 旧文字里出现、新纲领里没有的规则 —— 必须为空才能切到 on */
  missing: { id: string; label: string }[]
  /** 新纲领里有、旧文字里没有的规则（登记为 origin:'new' 的行，供用户决定留不留） */
  added: { id: string; label: string }[]
  /** 两边都有的规则数 */
  kept: number
}

export function coverage(legacyText: string, charterText: string, ctx: { guidanceDir: string }): CoverageReport {
  const report: CoverageReport = { missing: [], added: [], kept: 0 }
  for (const rule of legacyRules(ctx)) {
    const inLegacy = rule.test.test(legacyText)
    const inCharter = rule.test.test(charterText)
    if (inLegacy && inCharter) report.kept++
    else if (inLegacy) report.missing.push({ id: rule.id, label: rule.label })
    else if (inCharter) report.added.push({ id: rule.id, label: rule.label })
  }
  return report
}
