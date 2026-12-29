// 场景种类判断。放在引擎目录里是因为面板把 engine/ 打包进 iframe（bundle.mjs），而 schema.mjs 不在包里。
// 缺省 kind = 动效场景；'footage' = 实拍场景（3b）。全仓只在这里定义一次（打包后所有导出共用一个命名空间，重名会被 bundle 测试拦）。
export const isFootage = (s) => s?.kind === 'footage'
