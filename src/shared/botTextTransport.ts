// Only these two implemented text-only protocols have an account-bound target. An ordinary
// ACP adapter, a newly registered agent, or a string from a renderer is not a transport grant.
const protocols = {claude:'messages-oneshot', omp:'broker-oneshot'} as const
export type BotTextEngine = keyof typeof protocols
// The reviewed two-worker capability, not every agent capable of ordinary text chat.
export const TEXT_PAIR_ENGINE:BotTextEngine='omp'
export const supportsTextPair=(id:unknown):id is typeof TEXT_PAIR_ENGINE=>id===TEXT_PAIR_ENGINE&&botTextTransport(id)==='broker-oneshot'
export function botTextTransport(id:string) {
  return Object.hasOwn(protocols,id) ? protocols[id as BotTextEngine] : undefined
}
