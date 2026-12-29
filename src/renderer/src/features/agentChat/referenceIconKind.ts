import { fileIconKind } from '../../ui/semanticIconKinds.ts'
import type { SemanticIconKind } from '../../ui/SemanticIcons'

const BY_KIND: Record<string, SemanticIconKind> = {
  folder: 'folder', skill: 'skill', plugin: 'integration', app: 'integration', browser: 'search', dict: 'read', chat: 'read', machine: 'terminal', role: 'person'
}

/** `kind` 是引用的类别（file / image / folder / dict / skill / plugin / app / browser / chat）；
 *  `name` 优先给路径（有扩展名才认得出类型），没有就给显示名。 */
export function referenceIconKind(kind: string, name?: string): SemanticIconKind {
  const mapped = BY_KIND[kind]
  if (mapped) return mapped
  // file / image / 以及将来新增的类别：按文件名判，判不出就是 generic（与文件树同口径）
  return fileIconKind(name ?? '')
}
