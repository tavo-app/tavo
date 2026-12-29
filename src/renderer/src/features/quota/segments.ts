// 纯逻辑已搬到 shared/quotaSegments.ts（手机额度动作在主进程也要用同一份口径）。这里 re-export，渲染层现有引用不变。
export * from '../../../../shared/quotaSegments.ts'
