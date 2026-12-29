/** Windows 可选硬件探测的占位；Node/Electron 没有 Bun FFI，调用方已有 shell 探测降级 */
export const FFIType = { u32: 'u32', i32: 'i32', u64: 'u64', ptr: 'ptr' }
export function ptr() { return 0n }
export function dlopen() { throw new Error('Bun FFI is unavailable in this runtime') }
