import { CloudError, type CloudNode } from '../../shared/cloudExecution.ts'

/** Provider allocation/auth is separate from transport; neither changes job/result semantics. */
export type CloudRpc = (node: CloudNode, body: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>
export function createCloudRpc(adapters: Partial<Record<CloudNode['transport']['kind'], CloudRpc>>): CloudRpc {
  return async (node, body, signal) => {
    const adapter = node.transport?.kind && Object.hasOwn(adapters, node.transport.kind) ? adapters[node.transport.kind] : undefined
    if (!adapter) throw new CloudError('unsupported')
    return adapter(node, body, signal)
  }
}
