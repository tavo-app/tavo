// 知识库连接引导的状态（2026-11-25）：只记「用户点过什么」，不记路径、不记库名——授权本身在宿主那边，插件拿不到也不存。
// 另开一个文件（assistant-kb-guide.json），不碰别的数据文件：回退到旧版插件时旧版不认识它、也不会误伤它。
// 只有用户在面板里点才会改（panel/grant，带 by）；AI 的工具面里没有这条路，AI 没法替用户「跳过」或「看过」。
import { createJsonStore } from './jsonstore.mjs'

const fail = (message, code = 'INVALID_INPUT') => { throw Object.assign(new Error(message), { code }) }
const KEYS = ['dismissed', 'started', 'resultSeen']

const store = createJsonStore({
  name: 'assistant-kb-guide',
  empty: () => ({ schema: 1, version: 0, dismissed: false, started: false, resultSeen: false }),
  validate: (db) => { if (db.schema !== 1 || KEYS.some((k) => typeof db[k] !== 'boolean')) fail('自媒体助手引导数据损坏') }
})
const view = (db) => ({ dismissed: db.dismissed, started: db.started, resultSeen: db.resultSeen })

export async function kbGuideState() { return view(await store.read()) }

/** 引导卡现在该显示哪一张：
 *  intro   没连知识库、也没点过「先不用」→ 邀请连接；
 *  result  连上了、而且是从引导里点的连接（started）、还没点过「就用这个」→ 告诉用户读到了什么；
 *  none    其余情况都不打扰（包括引导上线前就已经连着的老用户：他们从没点过引导，不会突然冒出一张卡）。 */
export function guideStage({ connected, dismissed, started, resultSeen }) {
  if (connected) return started && !resultSeen ? 'result' : 'none'
  return dismissed ? 'none' : 'intro'
}

const ACTIONS = ['dismiss', 'start', 'result_seen', 'reset']
export async function kbGuideGrant(params) {
  if (!params || typeof params !== 'object' || typeof params.by !== 'string' || !params.by) fail('这个操作只能在自媒体助手面板里由用户点击完成')
  const { action } = params
  if (!ACTIONS.includes(action)) fail('未知操作：' + String(action))
  return store.mutate((db) => {
    if (action === 'dismiss') db.dismissed = true
    // 点了「连接知识库…」或「换一个」：之后连上了要给结果卡；之前点过「先不用」也作废
    if (action === 'start') { db.started = true; db.dismissed = false; db.resultSeen = false }
    if (action === 'result_seen') db.resultSeen = true
    // 「重新看引导」：回到从没看过的样子
    if (action === 'reset') { db.dismissed = false; db.started = false; db.resultSeen = false }
    return view(db)
  })
}
