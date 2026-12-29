// 跨进程共用的类型。2026-12-13 起按域拆在 shared/types/ 下，这个文件只做转出口：
// 引用方照旧 `from '…/shared/types'`，不用改路径。
//
// 加新类型 → 写进 types/ 下对应域的文件；没有合适的域就新开一个文件，并在下面加一行转出口。
// **别在这里直接写声明**（typesBarrel.test.ts 会拦）：它原来长到 1400 行，什么都往里加、谁改都撞。
//
// 域文件一律叫 `<域>Types.ts`，别起成 `secrets.ts` / `files.ts` 这种和仓库别处重名的名字：
// 图纸索引（build-arch-index）按文件名认 10d / 03b 里的短写法，重名后那几条护栏就路由不到了。
export * from './types/agentSetupTypes.ts'
export * from './types/agentTypes.ts'
export * from './types/bizoneTypes.ts'
export * from './types/dictTypes.ts'
export * from './types/filesTypes.ts'
export * from './types/ganttTypes.ts'
export * from './types/gitTypes.ts'
export * from './types/islandTypes.ts'
export * from './types/phoneTypes.ts'
export * from './types/pluginTypes.ts'
export * from './types/projectTypes.ts'
export * from './types/secretsTypes.ts'
export * from './types/skillTypes.ts'
export * from './types/systemTypes.ts'
export * from './types/terminalTypes.ts'
export * from './types/transcriptTypes.ts'
export * from './types/updateTypes.ts'
export * from './types/wikiTypes.ts'
