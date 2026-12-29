/** Applies only to the managed, tool-less OMP transport after stable account and catalog checks.
 * A quota counter, subscription label, price estimate or received usage is never an attestation. */
export const coveredCatalogRoute=(provider:string,model:string,catalog:readonly string[])=>provider==='openrouter'&&
 /^openrouter\/(?!openrouter\/)[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*:free$/u.test(model)&&catalog.includes(model)
