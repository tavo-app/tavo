import {forwardRef,type HTMLAttributes,type ReactNode} from 'react'
/** Presentational only. The calling conversation owns its draft, capabilities and execution. */
export const ComposerFrame=forwardRef<HTMLDivElement,{shelf?:ReactNode;boxClassName?:string;boxProps?:HTMLAttributes<HTMLDivElement>&Record<string,unknown>;children:ReactNode}>(function ComposerFrame({shelf,boxClassName,boxProps,children},ref){
 return <div className="ac-composer-stack" ref={ref}>{shelf}<div {...boxProps} className={['ac-composer-box',boxClassName].filter(Boolean).join(' ')}>{children}</div></div>
})
export function ComposerBar({lead,model,actions}:{lead?:ReactNode;model?:ReactNode;actions:ReactNode}){
 return <div className="ac-composer-bar">{lead}{model}<div className="ac-message-actions">{actions}</div></div>
}
