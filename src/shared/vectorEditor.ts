export const VECTOR_ENTRY = 'easvector://verify/'
export const VECTOR_MAX_BYTES = 8 * 1024 * 1024
export const VECTOR_GESTURE_PROFILE_NAME = 'vector-gesture-profile.txt'
export const VECTOR_GESTURE_PROFILE_TEXT = 'tavo-native-bounded-gesture/1\n'
export const VECTOR_RECOVERY_PROFILE_NAME = 'vector-recovery-profile.txt'
export const VECTOR_RECOVERY_PROFILE_TEXT = 'tavo-native-workspace-recovery/1\n'
export const VECTOR_TOOLS = ['select', 'pan', 'rect', 'ellipse', 'pen', 'text', 'gradient'] as const
export type VectorTool = typeof VECTOR_TOOLS[number]
export type VectorTheme = 'dark' | 'light'
export type VectorFormat = 'native' | 'svg' | 'png'
// Separate from the legacy capture IPC: the native profile owns the additional codecs.
export const VECTOR_EXPORT_FORMATS = ['svg', 'png', 'jpg', 'webp', 'tiff', 'bmp', 'tga', 'ico'] as const
export type VectorOutputFormat = 'native' | typeof VECTOR_EXPORT_FORMATS[number]
export const VECTOR_OUTPUT_DIR = 'vector-exports'
export type VectorOutputReceipt = { kind: 'copy' | 'export'; fileName: string }
export type VectorRevision = { documentId: string; revision: string; format: VectorFormat; size: number; sha256: string }
export type VectorResourceIssue = { kind: 'font' | 'image' | 'resource'; label: string }
export type VectorResourceState = VectorResourceIssue | { kind: 'pending' }
export type VectorWorkspaceSave = true | 'partial'
export type VectorStatus = { ready: boolean; dirty: boolean; error: boolean; recovery?: 'retry' | 'reopen'; locationProblem?: true; output?: VectorOutputReceipt;
  resourceIssue?: VectorResourceIssue; saveAvailability?: 'partial' | 'blocked'; saveWaiting?: true }
export type VectorSessionView = { id: string; partition: string; entry: string; profile?: 'native' }
export type VectorFailureCode = 'unavailable' | 'busy' | 'engine' | 'disk' | 'dirty' | 'location' | 'missingWorkspace' | 'saveChanged'
export type VectorResult<T> = { ok: true; value: T } | { ok: false; code: VectorFailureCode }
export type VectorOpen = { projectId: string; nodeId: string; ref?: VectorRevision; expectWorkspace?: boolean; lang: 'zh' | 'en' }
