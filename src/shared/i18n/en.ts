// English dictionary aggregate. The type forces every key in zh.ts to exist here.
import type { zh } from './zh.ts'
import { cloudEn } from './dict/cloud.en.ts'
import { appEn } from './dict/app.en.ts'
import { chatEn } from './dict/chat.en.ts'
import { canvasEn } from './dict/canvas.en.ts'
import { settingsEn } from './dict/settings.en.ts'
import { islandEn } from './dict/island.en.ts'
import { phoneEn } from './dict/phone.en.ts'
import { accountEn } from './dict/account.en.ts'
import { statusEn } from './dict/status.en.ts'
import { dialogsEn } from './dict/dialogs.en.ts'
import { panelsEn } from './dict/panels.en.ts'
import { shellEn } from './dict/shell.en.ts'
import { webEn } from './dict/web.en.ts'
import { terminalEn } from './dict/terminal.en.ts'
import { viewerEn } from './dict/viewer.en.ts'
import { gitEn } from './dict/git.en.ts'
import { rolesEn } from './dict/roles.en.ts'
import { spacesEn } from './dict/spaces.en.ts'
import { errPluginEn } from './dict/errPlugin.en.ts'
import { errCoreEn } from './dict/errCore.en.ts'
import { accountsEn } from './dict/accounts.en.ts'
import { codegraphEn } from './dict/codegraph.en.ts'
import { ganttEn } from './dict/gantt.en.ts'
import { desktopEn } from './dict/desktop.en.ts'
import { wikiUiEn } from './dict/wikiUi.en.ts'
import { boardEn } from './dict/board.en.ts'
import {botInspectorEn} from './dict/botInspector.en.ts'
import {botWorkflowEn} from './dict/botWorkflow.en.ts'
import {botRehearsalEn} from './dict/botRehearsal.en.ts'
import {botUsageEn} from './dict/botUsage.en.ts'
import {projectBotMemoryEn} from './dict/projectBotMemory.en.ts'
import { teamUiEn } from './dict/teamUi.en.ts'
import { pluginShellEn } from './dict/pluginShell.en.ts'
import { miscEn } from './dict/misc.en.ts'
import { dictUiEn } from './dict/dictUi.en.ts'
import { jevEn } from './dict/jev.en.ts'
import { scheduleEn } from './dict/schedule.en.ts'
import { wikiBasesEn } from './dict/wikiBases.en.ts'
import { assistantEn } from './dict/assistant.en.ts'
import { teamspaceEn } from './dict/teamspace.en.ts'
import { teamCardsEn } from './dict/teamCards.en.ts'
import { teamTasksEn } from './dict/teamTasks.en.ts'
import { scenarioPacksEn } from './dict/scenarioPacks.en.ts'

import { vectorEn } from './dict/vector.en.ts'

export const en: Record<keyof typeof zh, string> = {
  ...cloudEn,
  ...vectorEn,
  ...appEn,
  ...chatEn,
  ...canvasEn,
  ...settingsEn,
  ...islandEn,
  ...phoneEn,
  ...accountEn,
  ...statusEn,
  ...dialogsEn,
  ...panelsEn,
  ...shellEn,
  ...webEn,
  ...terminalEn,
  ...viewerEn,
  ...gitEn,
  ...rolesEn,
  ...spacesEn,
  ...errPluginEn,
  ...errCoreEn,
  ...accountsEn,
  ...codegraphEn,
  ...ganttEn,
  ...desktopEn,
  ...wikiUiEn,
  ...boardEn,
  ...botInspectorEn,
  ...botWorkflowEn,
  ...botRehearsalEn,
  ...botUsageEn,
  ...projectBotMemoryEn,
  ...teamUiEn,
  ...pluginShellEn,
  ...miscEn,
  ...dictUiEn,
  ...jevEn,
  ...scheduleEn,
  ...wikiBasesEn,
  ...assistantEn,
  ...teamspaceEn,
  ...teamCardsEn,
  ...teamTasksEn,
  ...scenarioPacksEn
}
