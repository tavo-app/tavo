import type {CliInfo} from '../../../../shared/agentChat'
import type {ChatView} from '../../../../shared/chatReduce.ts'
import {AcpSetupPanel,type AcpCli} from './AcpSetupPanel'
import {CliSetupPanel,type CliSetupProps} from './CliSetupPanel'
import {OmpSetupPanel} from './OmpSetupPanel'

/** One presentation router; authorization, installation and progress remain in the existing panels.
 *  新 agent（`cli.acp`）先分出去，有自己的面板（P2c-2 任务 5）：绝不进 CliSetupPanel——那里只认 claude / codex，对别的 id 一开就抛。
 *  `sessionId` / `authNeed` 只给它：从会话里打开时，先走会话自己的登录，登好替它重连（会话换了就是另一个面板）；
 *  内置的两个面板收到的和原来一样 */
export function EngineSetupPanel({cli,from,accountId,autoStart,adding,sessionId,authNeed,onDone,onCancel}:{
 cli:CliInfo;from:'install'|'login';accountId?:string;autoStart?:boolean
 /** 给不登录也能用的新 agent 加自己的账号，见 AcpSetupPanel */
 adding?:boolean
 sessionId?:string;authNeed?:ChatView['authNeed']
 onDone:(selector?:string)=>void;onCancel:()=>void
}):JSX.Element {
 if(cli.acp)return <AcpSetupPanel key={sessionId??''} cli={cli as AcpCli} adding={adding} sessionId={sessionId} authNeed={authNeed} onDone={()=>onDone()} onCancel={onCancel}/>
 return cli.auth==='provider-key'
  ? <OmpSetupPanel cli={cli} onDone={(_ok,selector)=>onDone(selector)} onCancel={onCancel}/>
  : <CliSetupPanel cliId={cli.id as CliSetupProps['cliId']} accountId={accountId} displayName={cli.displayName}
      installCmd={cli.installCmd} from={from} autoStart={autoStart} onDone={()=>onDone()} onCancel={onCancel}/>
}
