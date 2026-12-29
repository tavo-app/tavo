import type { CapabilityPreferences } from '../shared/builtinCapabilities.ts'
import { wikiCatalogLine } from '../shared/charter/wikiCatalog.ts'
import { focusKeeps, workbenchAllow, type PluginFocus } from '../shared/pluginFocus.ts'
import { CARD_RULE, CARD_TEXT_RULE } from './chatCardPolicy.ts'
import { cardKindOfTool, CARD_INTERACTIVE } from '../shared/chatCard.ts'
export { CARD_RULE } from './chatCardPolicy.ts'

/** 对话征询卡的触发规则（2026-10-14 实测：没有这一行时 Sonnet 在「该摆卡」的 5 个场景里只摆了 1 次，其余在正文里列 1/2 编号让用户回字；加上后 5/5；再加「删除 / 批量 / 花钱先 card_confirm」后，删目录先摆确认卡而不是直接 rm）。
 *  卡片工具是延迟加载的，所以要点明先 ToolSearch；纯问答 / 开放讨论 / 不影响结果的小细节 / 用户已说直接做的明确排除，防过度触发。
 *  2026-10-17 把宽泛的『你自己能决定的事』改窄成『不影响结果的小细节』（spec 5.6 要的是改窄、不是删除）——原句和『按推荐继续』混在一起，模型据此跳过征询；
 *  2026-11-05 文案统一到 chatCardPolicy.ts；开关通知可更新这段设置，避免旧 system prompt 与会话中途切换冲突。 */

/** A small session-only route map. Prepared configuration is never described as a successful handshake. */
/** `assistant`：个人助理会话。它的工具清单**只列** `shared/assistantTools.ts` 的
 *  `ASSISTANT_ALLOWED_TOOLS`，里面没有 `canvas_*`、也没有生成类 —— 那个文件的注释写着
 *  `canvas_open_html`「助理没有画布节点，找不到所属 Frame，调了只会报错」，2026-10-22 起由
 *  `assistant_save_file` 代替。所以这两族的规则一个字都不该进去：提了 AI 会真去调、报错、再回退。
 *  **卡片是允许的**（`card_choose`…`card_list` 都在允许清单里），CARD_RULE 照常发。
 *  道理同下面专线那一支：只宣传本次真能用的东西。 */
export function buildCapabilityGuidance(options: { preferences: CapabilityPreferences; directory: string; version: string; bizoneInstalled: boolean; bizoneOnDemand?: boolean; focus?: PluginFocus; wikiBaseNames?: string[]; cards?: boolean; chatCards?: boolean; assistant?: boolean; noImage?: boolean }): string {
  if (!options.preferences.guidance) return ''
  const link = (file: string): string => '`' + file + '`'
  // 2026-11-18 瘦身：删掉两句元描述（「下列文件名均相对此目录」「以下是本次受管会话的能力装配」）——
  // 前者在每个文件名都带反引号、registry 又只收单个 .md 名的前提下是废话；后者是对后文的自我介绍，
  // 不改变 AI 任何决策。省下的 27 字用来付下面三条限定条款，能力块净增 ≤ 0（测试钉着 783）。
  const lines = ['## TAVO 内置能力（' + options.version + '）', '指引目录：`' + options.directory + '`。', '是否已连接，以实际工具清单和调用结果为准。']
  const focus = options.focus
  if (options.preferences.workbench && focus) {
    // 专线：宿主工具只剩 focus 点名的几个，只说这几个，别提已经不在清单里的（提了模型会去调、被拒、白绕一圈）
    const allow = [...workbenchAllow(focus)]
    const advertised = options.chatCards === false ? allow.filter((name) => { const kind = cardKindOfTool(name); return !kind || !CARD_INTERACTIVE[kind] }) : allow
    lines.push('本对话是插件专线：宿主工具只保留 ' + advertised.join('、') + '；其余画布/页面工具本次不可用，不要尝试绕过；已接插件的任务优先用插件自己的工具。')
    if (allow.includes('card_choose') && options.cards !== false) lines.push(options.chatCards === false ? CARD_TEXT_RULE : CARD_RULE)
    if (allow.includes('canvas_open_file')) lines.push('把项目内文件放到所属 Frame 用 canvas_open_file，按需读 ' + link('canvas.md') + '。')
    if (allow.includes('request_secret') || allow.includes('secret_check')) lines.push('缺凭证时读 ' + link('secrets.md') + '，不要让用户把密钥发到聊天里。')
  } else if (options.preferences.workbench && options.assistant) {
    // 助理：卡片能用，照发；画布那两行不发（canvas_* 不在它的允许清单里，调了只会报错）。
    // 「别让密钥进对话」仍要说 —— secret_check 是允许的，而这条红线任何会话都作数。
    if (options.cards !== false) lines.push(options.chatCards === false ? CARD_TEXT_RULE : CARD_RULE)
    lines.push('缺凭证时读 ' + link('secrets.md') + '，不要让用户把密钥发到聊天里。')
  } else if (options.preferences.workbench) {
    if (options.cards !== false) lines.push(options.chatCards === false ? CARD_TEXT_RULE : CARD_RULE)
    // 「最终回复前」「用户明说不要就不放」原来只在按需读的 SKILL.md:52 里，固定注入面只有无限定的祈使句
    lines.push('报告和要对比着看的，最终回复前放入所属 Frame（用户明说不要就不放）；其余新增、修改的文件回复末尾自动列链接。按需读 ' + link('canvas.md') + '。')
    lines.push('操作画布前遵守 ' + link('SKILL.md') + ' 的边界与分寸；缺凭证时读 ' + link('secrets.md') + '，不要让用户把密钥发到聊天里。')
  } else lines.push('工作台模块已禁用，不要尝试恢复或绕过。')
  if (options.assistant) {
    // 助理：生成类不在它的允许清单里，不提笔纵（也不说「已禁用」—— 用户并没禁用，只是这个会话没有）
  } else if (options.noImage) {
    // 角色勾了「不许生图」（定时任务同样）：笔纵这次整个没接。说明白是不许、不是没连上 —— 否则它会让用户去排查连接，或者照用户自己的规则另找一条生图的路
    lines.push('本会话不许生成图片和视频，笔纵没有接入；用户要出图出视频时直说这里做不了、要换别的角色或对话来做，不要另找生成途径。')
  } else if (options.preferences.bizone && !focusKeeps(focus, 'bizone-canvas')) {
    // 专线里没留笔纵：不说「已禁用」（用户并没禁用），也不提生成流程
  } else if (options.preferences.bizone) {
    lines.push(options.bizoneInstalled
      // 「点名了别的生成 skill 就让路」原来只在托管区和按需的 generate.md 里，chat 会话的固定注入面没有 →
      // AI 会把用户明确指定的别的生成 skill 拽回笔纵
      ? '笔纵连接器依赖已找到；生成前检查实际连接与账号状态，先报价再确认。用户点名了别的生成 skill 就用那个。按需读 ' + link('generate.md') + '。提交后断线不重复生成，结果未知时核对原任务。'
        + (options.bizoneOnDemand ? '本会话笔纵工具按需载入：要生成或编辑图片、视频时先调用 bizone-canvas 的 bizone_attach，载入后再用笔纵工具。' : '')
      : '笔纵应用或 MCP 依赖未找到，当前不能据此宣称可生成。')
  } else lines.push('笔纵模块已禁用，不要尝试自动启用。')
  // 连了知识库才有这一句（用法只在 wiki_list 的工具说明里写一处）；专线里宿主工具被收窄，不提
  if (options.preferences.workbench && !options.focus) { const wiki = wikiCatalogLine(options.wikiBaseNames ?? []); if (wiki) lines.push(wiki) }
  // 专线里也带这一行（2026-10-18）：绑了插件的对话同样可能被要求做界面；只多约 83 token
  lines.push('做网页或应用界面、改版、统一风格前先读 ' + link('design.md') + '：沿用项目现成规范，没有再立，再画页面；改控件、修 bug、做海报不用；用户说快也先读，里面有不提问的轻档做法。')
  lines.push('外部服务优先使用可用 MCP；插件查询与接入说明：' + link('plugins.md') + '。起的实例 / 开发服务器用完即关；验证不抢用户前台，要前台须用户先提出。用户与项目原有规则继续适用。')
  return lines.join('\n')
}
