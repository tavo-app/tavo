/** The read-only snapshot is shareable; cancellation is not. */
export function canCancelTask(task:{cli:string;taskId?:number;windowId?:number},cli:unknown,taskId:unknown,windowId:number):boolean {
 return task.cli===cli&&typeof taskId==='number'&&task.taskId===taskId&&task.windowId===windowId
}
/** 「换一种装法再试」用哪条：按方案表的顺序挑这一轮还没试过的第一条；都试过了 → null（不再给这颗按钮，免得在两条之间来回跳）。
 *  首启 C 期任务 5 修订 1，调用方 workspace/firstRun/ConnectProgress.tsx */
export function nextUntriedOption<T extends { cmd: string }>(options: readonly T[], tried: readonly string[]): T | null {
 return options.find((o) => !tried.includes(o.cmd)) ?? null
}
export function restoreInstallSnapshot(phase:string,from:'install'|'login',installed:boolean):boolean {
 return !(phase==='done'&&from==='install'&&!installed)
}
