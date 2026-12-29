// Limit applies only to a chat override, never to existing role templates.
export const MAX_PERSONAL_ROLE_CONTRACT_BYTES = 32 * 1024
const utf8 = new TextEncoder()
export const validPersonalRoleContract = (value: unknown): value is string =>
  typeof value === 'string' && !value.includes('\0') && value.length <= MAX_PERSONAL_ROLE_CONTRACT_BYTES && utf8.encode(value).byteLength <= MAX_PERSONAL_ROLE_CONTRACT_BYTES
