import yaml from 'js-yaml'

/** pi-utils 的 frontmatter 只需要 Bun.YAML 的 parse/stringify */
export const YAML = {
  parse(source) { return yaml.load(source) },
  stringify(value) { return yaml.dump(value) }
}

function unsupported() { throw new Error('This Bun API is outside the Mnemopi runtime') }
export const $ = unsupported
export class Cookie { constructor() { unsupported() } }
export class CookieMap { constructor() { unsupported() } }
