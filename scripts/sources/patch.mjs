import { asOfYear } from '../history/schema.mjs';

// Patch geometry is read by the orchestrator after source merging. This empty
// adapter lets the attribution source obey the same registry contract.
export async function normalize({ year, workdir }) {
  void workdir;
  return { as_of: asOfYear(year), entities: [] };
}
