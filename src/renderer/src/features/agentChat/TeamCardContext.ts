import {createContext} from 'react'
import type {legacyCardAction} from '../projectBot/collaborationRoute.ts'
export interface TeamCardCtx {
  available:boolean
  mode:ReturnType<typeof legacyCardAction>
  open:(goal?:string)=>void
}
export const TeamCardContext=createContext<TeamCardCtx>({available:false,mode:'open-bot',open(){}})
