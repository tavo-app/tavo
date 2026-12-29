import type {BotConversationTurn} from '../../../../shared/botConversation'
import {composerHistory} from '../agentChat/composerAssist.ts'
/** Text only, from the currently loaded transcript; no old recipient, reference or approval. */
export const botComposerHistory=(turns:readonly BotConversationTurn[])=>composerHistory(turns.filter(t=>!t.work).map(t=>({role:'user',text:t.text})))
