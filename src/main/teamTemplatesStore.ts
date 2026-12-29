// 自建编排模板的落盘（协作面板 P3 T36）：`~/.eas/team-templates.json`，读写都过 shared/teamTemplates.ts 的清洗。
// 只在界面里用（「存为模板」「从模板开始」）；AI 用的仍是内置两个 —— team_spawn 的参数说明是静态的，不随用户增减而涨。
// 写失败只报回界面，不抛（模板是便利，不是前提）。

import fs from 'node:fs'
import path from 'node:path'
import { applicationHome } from './appHome.ts'
import { sanitizeUserTemplates, type TeamTemplate } from '../shared/teamTemplates.ts'

const file = (): string => path.join(applicationHome(), '.eas', 'team-templates.json')

export function loadUserTemplates(): TeamTemplate[] {
  try { return sanitizeUserTemplates(JSON.parse(fs.readFileSync(file(), 'utf8'))) } catch { return [] }
}

export function saveUserTemplates(raw: unknown): { ok: boolean; templates: TeamTemplate[]; error?: string } {
  const templates = sanitizeUserTemplates({ templates: raw })
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true })
    const tmp = `${file()}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, templates }, null, 2) + '\n')
    fs.renameSync(tmp, file())
    return { ok: true, templates }
  } catch (e) {
    return { ok: false, templates: loadUserTemplates(), error: String(e) }
  }
}
