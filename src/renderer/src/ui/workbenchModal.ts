// Opt-in for body-portaled modals that must sit below the shared discard confirmation.
// Exit ghosts are visual only and may not keep the workbench's shortcuts blocked.
export const WORKBENCH_MODAL_REGION='[data-workbench-modal]:not([data-pop-ghost], [data-pop-ghost] *)'

export function workbenchModalOpen(root:ParentNode=document):boolean {
 return !!root.querySelector(WORKBENCH_MODAL_REGION)
}
