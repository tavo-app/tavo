
import type { CliInfo } from '../../../../shared/agentChat'

export const START_ORDER = ['claude', 'codex', 'omp'] as const

/** 「更多 AI」里的那几家：新 agent，装没装都在，先后照列表。一家都没有 = 没有这个入口 */
export function moreAgents(clis: readonly CliInfo[]): CliInfo[] {
  return clis.filter((c) => c.acp)
}

/** 一颗按钮该长什么样。 */
export interface StartChoice {
  cli: CliInfo
  state: 'ready' | 'need-install' | 'need-setup'
}

/**
 * 排出这排按钮。
 *
 * @param clis   `listClis()` 的原样返回。**不过滤没装的** —— 用户第一次打开软件时
 *               一个都没装，那时候恰恰最需要看见「有哪些可选」（同 CliInfo.available 的注释）。
 * @param setUp  这个 CLI 配好了没有。只有调用方知道：claude/codex 看登录态，
 *               随包那个（omp）看它自己的四档配置状态机（`nextStepOf`）。
 *               返回 `undefined` = 还没探出来，按「就绪」显示，别在加载中吓唬人。
 */
export function startChoices(
  clis: readonly CliInfo[],
  setUp: (cli: CliInfo) => boolean | undefined
): StartChoice[] {
  const rank = (id: string): number => {
    const i = START_ORDER.indexOf(id as (typeof START_ORDER)[number])
    return i < 0 ? START_ORDER.length : i
  }
  return [...clis]
    // 不支持在这儿跑会话的不进来（装了也选不了，列出来只会让人点了发现没用）；新 agent 归「更多 AI」
    .filter((c) => c.chatSupported && !c.acp)
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map((cli) => {
      if (!cli.available) return { cli, state: 'need-install' as const }
      // 探测还没回来时不压暗：那一瞬间的「没配好」是假的
      if (setUp(cli) === false) return { cli, state: 'need-setup' as const }
      return { cli, state: 'ready' as const }
    })
}
