import { useRootMark } from './effects.ts'

/** 放进一张卡 / 一条浮层里：它在场时 <html> 上有 data-on-<name>，别处的样式据此让位。不画任何东西 */
export function RootMark({ name, value }: { name: string; value?: string }): null {
  useRootMark(name, value)
  return null
}
