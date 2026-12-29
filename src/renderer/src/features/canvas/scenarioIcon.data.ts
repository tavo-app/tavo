/** List of all icon ids that ScenarioIcon recognizes and handles via switch cases.
 *  Used to validate that DOMAINS and SCENARIOS in scenarioTaxonomy.ts don't use
 *  unknown icon ids.
 *
 *  This data is exported from a separate .ts file so tests can import it without
 *  needing to import JSX/TSX. The component file (scenarioIcon.tsx) re-exports this. */
export const SCENARIO_ICON_IDS: readonly string[] = [
  'search',
  'gauge',
  'globe',
  'message',
  'design',
  'palette',
  'plan',
  'sparkle',
  'camera',
  'check',
  'gitbranch',
  'board',
  'pencil',
  'image',
  'files',
  'clock',
  'cube',
  'folderOpen',
  'gear',
  'pen',
  'dev',
  'media'
]
