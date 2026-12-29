// Local rehearsal protocol. These digests and approval states are not production receipts,
// budget approval, worker admission, role bindings or a team ledger event.
export const BOT_REHEARSAL_LIMITS = { steps:6, parallel:2, attempts:3, rounds:4, title:72 } as const

export type BotRehearsalRole = { id:string; name:string; builtin?:boolean }
export type BotRehearsalTask = { id:string; title:string; roleId:string; requires:string[] }
export type BotRehearsalPin = { taskId:string; attempt:number; digest:string }
export type BotRehearsalEvent =
  | { type:'approve'|'advance'|'close' }
  | { type:'offer'|'retry'; taskId:string; attempt:number }
  | { type:'accept'|'return'; taskId:string; attempt:number; digest:string }
export type BotRehearsalAction = BotRehearsalEvent | { type:'save'; tasks:BotRehearsalTask[] }
export type BotRehearsalStatus = 'planned'|'waiting'|'ready'|'running'|'review'|'accepted'|'returned'|'blocked'|'stopped'
export type BotRehearsalStep = BotRehearsalTask & {
  status:BotRehearsalStatus
  attempt:number
  inputs:BotRehearsalPin[]
  output?:string
  returned:BotRehearsalPin[]
}
export type BotRehearsalRound = {
  id:string
  createdAt:number
  phase:'draft'|'approved'|'completed'|'closed'
  steps:BotRehearsalStep[]
  canAdvance:boolean
}
export type BotRehearsalView = {
  revision:string|null
  roles:BotRehearsalRole[]
  current:BotRehearsalRound|null
  previous:BotRehearsalRound[]
}
