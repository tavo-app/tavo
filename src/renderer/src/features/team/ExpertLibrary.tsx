// Legacy collaboration keeps its own drop contract; Bot only shares the role catalog and card renderer.
import { useT } from '../../i18n.ts'
import { ROLE_MIME } from './teamDnd'
import { TeamFace } from './TeamFace'
import { ExpertRoleLibrary, useExpertRoles } from './ExpertRoleLibrary'

export function ExpertLibrary():JSX.Element{
 const tr=useT(),roles=useExpertRoles()
 return <ExpertRoleLibrary roles={roles} title={tr('teamUi.lib.title')} hint={tr('teamUi.lib.hint')} mime={ROLE_MIME} portrait={r=><TeamFace card={r}/>}/>
}
