// 中文词典汇总。文案按区域拆在 dict/<区域>.zh.ts —— 多人 / 多代理并行迁移时各改各的，不在同一个文件上撞车。
// 加区域：新建 dict/<区域>.zh.ts + .en.ts，再在这里和 en.ts 各加一行。键名冲突会被 i18n.test.ts 拦下。
import { appZh } from './dict/app.zh.ts'
import { cloudZh } from './dict/cloud.zh.ts'
import { chatZh } from './dict/chat.zh.ts'
import { canvasZh } from './dict/canvas.zh.ts'
import { settingsZh } from './dict/settings.zh.ts'
import { islandZh } from './dict/island.zh.ts'
import { phoneZh } from './dict/phone.zh.ts'
import { accountZh } from './dict/account.zh.ts'
import { statusZh } from './dict/status.zh.ts'
import { dialogsZh } from './dict/dialogs.zh.ts'
import { panelsZh } from './dict/panels.zh.ts'
import { shellZh } from './dict/shell.zh.ts'
import { webZh } from './dict/web.zh.ts'
import { terminalZh } from './dict/terminal.zh.ts'
import { viewerZh } from './dict/viewer.zh.ts'
import { gitZh } from './dict/git.zh.ts'
import { rolesZh } from './dict/roles.zh.ts'
import { spacesZh } from './dict/spaces.zh.ts'
import { errPluginZh } from './dict/errPlugin.zh.ts'
import { errCoreZh } from './dict/errCore.zh.ts'
import { accountsZh } from './dict/accounts.zh.ts'
import { codegraphZh } from './dict/codegraph.zh.ts'
import { ganttZh } from './dict/gantt.zh.ts'
import { desktopZh } from './dict/desktop.zh.ts'
import { wikiUiZh } from './dict/wikiUi.zh.ts'
import { boardZh } from './dict/board.zh.ts'
import {botInspectorZh} from './dict/botInspector.zh.ts'
import {botWorkflowZh} from './dict/botWorkflow.zh.ts'
import {botRehearsalZh} from './dict/botRehearsal.zh.ts'
import {botUsageZh} from './dict/botUsage.zh.ts'
import {projectBotMemoryZh} from './dict/projectBotMemory.zh.ts'
import { teamUiZh } from './dict/teamUi.zh.ts'
import { pluginShellZh } from './dict/pluginShell.zh.ts'
import { miscZh } from './dict/misc.zh.ts'
import { dictUiZh } from './dict/dictUi.zh.ts'
import { jevZh } from './dict/jev.zh.ts'
import { scheduleZh } from './dict/schedule.zh.ts'
import { wikiBasesZh } from './dict/wikiBases.zh.ts'
import { assistantZh } from './dict/assistant.zh.ts'
import { teamspaceZh } from './dict/teamspace.zh.ts'
import { teamCardsZh } from './dict/teamCards.zh.ts'
import { teamTasksZh } from './dict/teamTasks.zh.ts'
import { scenarioPacksZh } from './dict/scenarioPacks.zh.ts'

import { vectorZh } from './dict/vector.zh.ts'

export const zh = {
  ...cloudZh,
  ...vectorZh,
  ...appZh,
  ...chatZh,
  ...canvasZh,
  ...settingsZh,
  ...islandZh,
  ...phoneZh,
  ...accountZh,
  ...statusZh,
  ...dialogsZh,
  ...panelsZh,
  ...shellZh,
  ...webZh,
  ...terminalZh,
  ...viewerZh,
  ...gitZh,
  ...rolesZh,
  ...spacesZh,
  ...errPluginZh,
  ...errCoreZh,
  ...accountsZh,
  ...codegraphZh,
  ...ganttZh,
  ...desktopZh,
  ...wikiUiZh,
  ...boardZh,
  ...botInspectorZh,
  ...botWorkflowZh,
  ...botRehearsalZh,
  ...botUsageZh,
  ...projectBotMemoryZh,
  ...teamUiZh,
  ...pluginShellZh,
  ...miscZh,
  ...dictUiZh,
  ...jevZh,
  ...scheduleZh,
  ...wikiBasesZh,
  ...assistantZh,
  ...teamspaceZh,
  ...teamCardsZh,
  ...teamTasksZh,
  ...scenarioPacksZh
} as const
