import { createHash } from 'node:crypto'
import { animalCatalog } from './animalCatalog.generated.ts'
import { isBotAvatarPreset, type BotAvatarPreset } from '../../shared/botAvatar.ts'
import { fail } from './ownedFiles.ts'
// Additive only: the regular v1 overlay and PNG files stay readable by prior releases.
// Recognise our bundled bytes by digest, never an upload's file name, path, or provenance.
const aliases = new Map<string, BotAvatarPreset>()
for (const id of Object.keys(animalCatalog))
  if (isBotAvatarPreset(id))
    aliases.set(createHash('sha256').update(Buffer.from(animalCatalog[id], 'base64')).digest('hex'), id)
export function presetBytes(id: unknown, upload: unknown): Uint8Array | undefined {
  if (id === undefined) return undefined
  if (upload !== undefined || !isBotAvatarPreset(id)) return fail('invalid-avatar')
  return Buffer.from(animalCatalog[id], 'base64')
}
export const presetForVersion = (v: string | null) => (v ? aliases.get(v) : undefined)
