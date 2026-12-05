// Reads existing Apify runs only. Never imports/calls startGroceryRun.
// Stop the API before using this script to avoid competing cache writes.
import {readFile} from 'node:fs/promises';
import {readGroceryRun} from '../server/apify-progress.js';
import {groceryCatalog} from '../server/grocery-catalog.js';
try {
  const [file]=process.argv.slice(2);
  if(!file)throw new Error('Usage: node --env-file=.env scripts/recheck-saved-run.mjs .cache/barcode-runs/RUN-LEDGER.json');
  const state=JSON.parse(await readFile(file,'utf8'));
  if(!state.query||!state.postalCode||!Array.isArray(state.providers))throw new Error('Not a saved barcode run ledger.');
  const runs=state.providers.filter(p=>p.runId&&p.datasetId);
  if(!runs.length)throw new Error('No confirmed run IDs in this ledger. Inspect Apify Runs.');
  const job={runId:runs[0].runId,datasetId:runs[0].datasetId,runs,query:state.query,postalCode:state.postalCode};
  const result=await readGroceryRun(job);
  if(!result.finished)throw new Error('The existing runs are still running. No new run was started.');
  if(!result.succeeded)throw new Error('No provider succeeded. Your saved catalog was kept.');
  const catalog=await groceryCatalog.saveCompleted(result.records,[state.query],state.postalCode);
  console.log(`Reprocessed existing runs for ${state.postalCode}: ${catalog.lastSearch.productIds.length} eligible offers. Original collection times retained; old prices remain expired.`);
}catch(error){console.error(error.message);process.exitCode=1;}
