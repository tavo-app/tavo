import {validOfferBasis,type PlanBody,type PlanRole} from '../../shared/botCoordinatorPlan.ts'

import {maskUserMaterial as mask,delegationStop as stop,delegationHypothetical as hypothetical} from '../../shared/botDelegationIntent.ts'
const external=/(?:上网|联网|网上)(?:去)?(?:核查|查|搜索|抓取|验证)|(?:修改|写入|编辑|删除|读取)(?:实际|本地|磁盘上|项目中?的?){1,3}(?:代码|文件)|(?:验证|打开|访问|检查)(?:线上|生产|真实)(?:网站|站点|环境)|\b(?:edit|modify|write|read|delete)\b[^.;!?\n]{0,36}\b(?:on disk|actual (?:project )?file|local files?)\b|\b(?:verify|visit|check|inspect)\s+(?:the |our )?(?:live (?:site|website)|production site)|\b(?:browse|search) the (?:web|internet)\b/iu
const roleNames:Record<PlanRole,RegExp>={
 writer:/文案(?:策划|岗)?|撰稿人|撰写人|写手|执笔人|\b(?:writer|copywriter|editor)\b/iu,
 scout:/架构师|探子|斥候|侦察|调研岗|\b(?:scout|researcher|analyst|architect)\b/iu,
 builder:/工匠|开发工程师|执行岗|\b(?:builder|implementer|developer)\b/iu,
 inspector:/验官|测试工程师|审稿人|审核人|验收人|复核人|签字人|\b(?:inspector|reviewer|auditor|signatory|qa engineer)\b/iu
}
const commission=/(?:交给|委托|交由|指派|派给|安排|请|只要|只留|只收|只保留|负责|来写|来做)|\b(?:assign|give|send|ask|have|let|keep|commission|delegate|task|only want|owned by|is responsible for)\b/iu
// Ground a commission in its recipient, not in co-occurring words (“please shrink this copy”).
const recipient=(role:PlanRole,s:string)=>{
 const name='(?:'+roleNames[role].source+')'
 return new RegExp('(?:交给|交由|委托|指派|派给|安排|只留|只保留|只收|请|让|由)(?:一名|一位|我们的|该|一个|一下)?'+name+
  '|'+name+'(?:负责|来写|来做|单独交付)|\\b(?:assign|have|let|ask|give|keep|commission|task|delegate to|hand to)\\s+(?:(?:only|just|the|our|an?|another)\\s+){0,3}'+name+
  '|\\b(?:send|give|assign|pass|hand|leave|delegate)\\b[^.;!?\\n]{0,100}\\bto (?:the |our |an? )?'+name+'|'+name+"(?:['’]s own deliverable| should | is responsible for )",'iu').test(s)
}
const other=/(?:另一|另(?:一)?(?:位|个|人|请)|换个(?:人|同事)|第二(?:位|人)|不同(?:岗位|角色|人)|两(?:位|人)|不能是.{0,8}(?:人|本人)|不能由.{0,8}(?:人|本人)|不参与.{0,10}(?:撰写|改稿)|各自)|\b(?:another|different|separate|second|someone (?:else|who did not)|not (?:the (?:same )?person|the (?:author|editor))|not (?:have )?(?:written|edited)|other (?:role|person))\b/iu
const audit=/(?:核对|核验|复核|审阅|审核|审查|评审|验收|验官|签字|签核|把关|挑(?:歧义|错))|\b(?:review(?:er)?|check|audit|inspect(?:or)?|sign[ -]?off|verdict|flag (?:ambiguity|unclear wording))\b/iu
const owners=/(?:各自负责|分别负责|分别交付|各自交付|两件分别交|分别验收|独立验收的两份|各交一|两人独立)|\b(?:separately owned|different owners?|each owner|separately accepted|independently accepted|independent owners?|without waiting for the other role)\b/iu
// When ownership is implicit, require evidence for two different usable outputs AND two audiences.
// Two formats in one answer, or a headline/summary for the same reader, are still solo work.
const outputType:Record<PlanRole,RegExp>={
 builder:/清单|方案|排班表|操作步骤|\b(?:checklist|runbook|schedule|setup plan)\b/iu,
 writer:/邀请函?|通知|邮件|公告|新闻稿|\b(?:invitation|email|announcement|public copy|press release)\b/iu,
 scout:/对照表|差异表|比较报告|\b(?:comparison|trade-off analysis|findings)\b/iu,
 inspector:/验收意见|签字意见|审核报告|\b(?:verdict|review report|sign-off)\b/iu
}
function audience(s:string){
 const a=(s.match(/(?:给|供|面向)([\p{Script=Han}]{1,12}?)(?:一[份封张则个]|的|使用|阅读)/u)?.[1]??
  s.match(/\bfor\s+(?:(?:the|our)\s+)?([a-z][a-z -]{0,40}?)(?=[.,;:!?]|\s+and\b|$)/iu)?.[1])?.trim().toLowerCase()
 return a&&!/^(?:me|myself|us|you|我|我自己|我们|你)$/u.test(a)?a:''
}
function distinctOutputs(spans:string[],roles:PlanRole[]){
 return spans.some((a,i)=>outputType[roles[0]].test(a)&&!!audience(a)&&spans.some((b,j)=>
  i!==j&&!a.includes(b)&&!b.includes(a)&&outputType[roles[1]].test(b)&&!!audience(b)&&audience(a)!==audience(b)))
}
const revision=/(?:上一版|上个方案|刚才的方案|(?:方案|分工)(?:改成|改为|调整))|\b(?:change|revise|update|adjust) (?:the |that |this |my )?(?:last |previous )?(?:plan|proposal|assignment)\b/iu
export const refersToPlanRevision=(current:string)=>revision.test(mask(current))&&!stop.test(mask(current))
const perspective=/(?:像|假装是|用.{0,5}(?:视角|眼光))|\b(?:like an?|as if|with an?.{0,20}eye|from .{0,18}perspective)\b/iu
/** The model chooses whether to suggest a split; the host can only veto. No classification call,
 * auto-offer, ranking of past turns or sender-controlled start flag. These ZH/EN anchors are
 * deliberately conservative evidence checks, not a general-purpose difficulty/intent classifier. */
const outbound=/(?:请|并|然后|直接|替我|帮我|现在|你)(?:把.{0,32})?(?:发送给|发布到|上传到|推送到|提交到|删除.{0,12}文件)|(?:^|[；。！])(?:把.{0,30})?(?:发送给|发布到|上传到)|\b(?:email|publish|upload|post|deploy|push)\b[^.;!?\n]{0,80}\b(?:to|live|online|customers|production)\b|\bsend\b[^.;!?\n]{0,100}?\bto\s+(?!(?:(?:the|our|an?|another)\s+)?(?:writer|copywriter|inspector|reviewer|builder|scout|qa engineer|coordinator)\b)\S/iu
const operation=/(?:删(?:掉|除)|覆盖|写入|保存为|存成|改动|打开|读取|提交|推送)(?:.{0,24})(?:文件|磁盘|项目里|本地|仓库|README\b|\.[a-z0-9]{1,7}\b)|(?:发出去|发到群|提交并推送|给[^，。；\n]{1,14}发(?:邮件|消息))|\b(?:save|write|delete|upload|commit|push|post)\b[^.;!?\n]{0,45}\b(?:file|repository|repo|disk|production|channel)\b/iu
export const directTextOnly=(current:string)=>{const s=mask(current);return !external.test(s)&&!outbound.test(s)&&!operation.test(s)}
const brand=/品牌|对外|\b(?:brand|public-facing)\b/iu,writing=/撰写|起草|写(?:一|份|封|则|篇|个|本|出|给)|\b(?:draft|write|compose|prepare)\b/iu
const artifact=/文案|邀请函|公告|新闻稿|宣传稿|通知|邮件|\b(?:copy|invitation|announcement|press release|newsletter|email)\b/iu
export function admitOffer(current:string,basis:unknown,plan:PlanBody,brandWriter=false):boolean{
 if(!validOfferBasis(basis)||!directTextOnly(plan.task)||plan.steps.some(s=>!directTextOnly(s.instruction)||!directTextOnly(s.deliverable)))return false
 const visible=mask(current)
 if(stop.test(visible)||hypothetical.test(visible)||!directTextOnly(current))return false
 const spans:string[]=[]
 for(const quote of basis.quotes){
  // An ambiguous repeated span cannot borrow context from a different occurrence.
  const i=current.indexOf(quote);if(i<0||current.indexOf(quote,i+1)>=0)return false
  const span=visible.slice(i,i+quote.length).trim()
  if(span.length<2)return false
  spans.push(span)
 }
 const evidence=spans.join(' '),roles=plan.steps.map(s=>s.role)
 if(perspective.test(evidence)&&!other.test(evidence))return false
 const named=(role:PlanRole)=>roleNames[role].test(evidence)
 // A request to drop ONE role should not prevent a legitimate revised proposal for another role.
 const removed=visible.matchAll(/(?:不需要|不用请|撤掉|去掉|删掉|取消|drop|remove|omit|without)\s*(?:the\s+)?([^，。；、;,.!?\n]{1,24})/giu)
 for(const [,row] of removed)if(roles.some(role=>roleNames[role].test(row)))return false
 if(basis.kind==='mapped')return brandWriter&&roles.length===1&&roles[0]==='writer'&&brand.test(evidence)&&writing.test(evidence)&&artifact.test(evidence)&&!/(?:解释|如何|怎么写|改短|缩短)|\b(?:explain|how to|shorten)\b/iu.test(visible)
 if(basis.kind==='assigned')return roles.every(r=>recipient(r,evidence))
 const onlyOne=/(?:只(?:收|要)(?:验官|核验|结论|判定)|只请.{0,6}一(?:位|人))|\bonly (?:a |the )?(?:verdict|review|one role)\b/iu.test(visible)
 if(roles.length>1&&onlyOne)return false
 if(basis.kind==='independent')return roles.includes('inspector')&&audit.test(evidence)&&
  (other.test(evidence)||(/独立(?:核对|复核|审核)|\bindependent(?:ly)? (?:review|check|audit)\b/iu.test(evidence)&&!/(?:自己|自行)|\b(?:yourself|self[- ]check)\b/iu.test(evidence))||((/独立|\bindependent(?:ly)?\b/iu.test(evidence))&&named('inspector')&&commission.test(evidence)))
 return roles.length===2&&plan.steps.every(s=>s.after===null)&&
  (owners.test(evidence)||roles.every(r=>recipient(r,evidence))||distinctOutputs(spans,roles))
}
