// Server-only helpers.
// Importing this file does not start a paid run.

import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { adaptActorResults } from './actor-results.js';

const API_BASE = 'https://api.apify.com/v2';


export const DEFAULT_POSTAL_CODE = 'V3S 0C3';

const TERMINAL_STATUSES = new Set([
  'SUCCEEDED',
  'FAILED',
  'TIMED-OUT',
  'ABORTED',
]);

// Checks Canadian postal-code format and returns "A1A 1A1".
// Format validation does not confirm that an address exists.
export function normalizePostalCode(value) {
  if (
    typeof value !== 'string' ||
    value.length > 20 ||
    /[\u0000-\u001F\u007F]/.test(value)
  ) {
    throw new Error(
      'Enter a Canadian postal code, for example V3S 0C3.'
    );
  }

  const compact = value
    .normalize('NFKC')
    .trim()
    .toUpperCase()
    .replace(/ /g, '');

  const valid =
    /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/.test(
      compact
    );

  if (!valid) {
    throw new Error(
      'Enter a valid Canadian postal code, for example V3S 0C3.'
    );
  }

  return `${compact.slice(0, 3)} ${compact.slice(3)}`;
}

function getToken() {
  const token = process.env.APIFY_TOKEN?.trim();

  if (
    !token ||
    /\s/.test(token) ||
    token === 'paste_your_actual_token_here'
  ) {
    throw new Error(
      'Add your Apify token to .env and restart the API.'
    );
  }

  return token;
}

function validateQuery(value) {
  if (
    typeof value !== 'string' ||
    value.length > 200 ||
    /[\u0000-\u001F\u007F]/.test(value)
  ) {
    throw new Error('Enter a valid product search.');
  }

  const query = value
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ');

  if (query.length < 2 || query.length > 100) {
    throw new Error('Use between 2 and 100 characters.');
  }

  return query;
}

function validateId(value) {
  if (
    typeof value !== 'string' ||
    !/^[A-Za-z0-9]+$/.test(value)
  ) {
    throw new Error('Invalid Apify run or dataset ID.');
  }

  return value;
}

async function apifyRequest(endpoint, options = {}) {
  const token = getToken();
  const method = options.method ?? 'GET';

  let response;

  try {
    response = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new Error(
      method === 'POST'
        ? 'Could not confirm that the search started. Check Apify Runs before trying again; a paid run may already exist.'
        : 'Could not check search progress. Checking again will not start another run.'
    );
  }

  let body;

  try {
    body = await response.json();
  } catch {
    throw new Error(
      'Apify returned an unreadable response. Check Apify Runs before starting another search.'
    );
  }

  if (!response.ok) {
    let detail = '';

    if (typeof body?.error?.message === 'string') {
      detail = body.error.message
        .split(token)
        .join('[redacted]')
        .replace(/apify_api_[A-Za-z0-9_-]+/g, '[redacted]')
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .slice(0, 400);
    }

    throw new Error(
      `Apify returned HTTP ${response.status}. ${detail}`.trim()
    );
  }

  return body;
}

// Each search explicitly starts TWO paid runs, each requesting a $0.25 cap.
// Their input sizes match the successful diagnostic searches.
export async function startGroceryRun(searchTerm, requestedPostalCode = DEFAULT_POSTAL_CODE) {
  const query = validateQuery(searchTerm);
  const postalCode = normalizePostalCode(requestedPostalCode);
  getToken(); // Fail before recording an attempt if the token is missing.
  const requestedLimit=Number(process.env.APIFY_MAX_ITEMS_PER_STORE??20);
  if(!Number.isSafeInteger(requestedLimit)||requestedLimit<1||requestedLimit>100)throw new Error('APIFY_MAX_ITEMS_PER_STORE must be an integer from 1 to 100.');
  const providers = [
    { key: 'loblaws', actor: 'yugenox~loblaws-grocery-scraper', input: {
      banners: ['nofrills', 'superstore'], search_terms: [query], postal_code: postalCode,
      all_products: false, include_details: true, group_variants: false,
      max_items_per_search: requestedLimit, max_items: requestedLimit*2,
    } },
    { key: 'saveon', actor: 'yugenox~save-on-foods-scraper', input: {
      banners: ['saveonfoods'], search_terms: [query], postal_code: postalCode,
      all_products: false, all_stores: false, include_details: false,
      sort: 'relevance', max_items_per_search: requestedLimit, max_items: requestedLimit,
    } },
  ];
  const parameters = new URLSearchParams({ maxTotalChargeUsd: '0.25', timeout: '300',
    restartOnError: 'false', waitForFinish: '0' });
  const ledger = path.resolve('.cache/barcode-runs');
  await mkdir(ledger, { recursive: true });
  const file = path.join(ledger, `${randomUUID()}.json`);
  const state = { query, postalCode, requestedAt: new Date().toISOString(), providers: [] };
  const save = () => writeFile(file, JSON.stringify(state, null, 2), { mode: 0o600 });
  await save();
  const pendingFile = path.join(ledger, 'unconfirmed-start.json');
  try {
    await writeFile(pendingFile, JSON.stringify({ ledgerFile: file }), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('An earlier start needs checking in Apify Runs. Inspect .cache/barcode-runs/unconfirmed-start.json before starting again.');
    throw error;
  }
  for (const provider of providers) {
    const pending = { key: provider.key, state: 'START_REQUESTED', maxItemsPerStore:requestedLimit,maxItems:provider.input.max_items };
    state.providers.push(pending);
    await save();
    try {
      const { data: run } = await apifyRequest(`/actors/${provider.actor}/runs?${parameters}`, {
        method: 'POST', body: JSON.stringify(provider.input),
      });
      Object.assign(pending, { state: 'STARTED', runId: validateId(run?.id),
        datasetId: validateId(run?.defaultDatasetId), status: run.status,
        startedAt: run.startedAt });
      await save();
    } catch {
      // Preserve known runs and the uncertain request on disk. Never retry POST.
      pending.state = 'START_UNCONFIRMED';
      await save();
      break;
    }
  }
  const runs = state.providers.filter(item => item.runId && item.datasetId);
  const startWarnings = state.providers.some(item => item.state === 'START_UNCONFIRMED')
    ? ['A provider start could not be confirmed. Check Apify Runs before another search.'] : [];
  if (!startWarnings.length) await unlink(pendingFile);
  if (!runs.length) throw new Error(`No run start was confirmed. Check Apify Runs and ${file} before trying again.`);
  return { runId: runs[0].runId, datasetId: runs[0].datasetId, runs, query, postalCode,
    status: 'RUNNING', startWarnings, startedAt: runs[0].startedAt };
}

// Reads existing results without starting another run.
async function readDataset(datasetId) {
  validateId(datasetId);

  const records = [];
  const pageSize = 100;

  for (let page = 0; page < 20; page++) {
    const parameters = new URLSearchParams({
      format: 'json',
      clean: 'false',
      offset: String(page * pageSize),
      limit: String(pageSize),
    });

    const rows = await apifyRequest(
      `/datasets/${datasetId}/items?${parameters}`
    );

    if (!Array.isArray(rows)) {
      throw new Error('Apify returned an invalid dataset page.');
    }

    records.push(...rows);

    if (rows.length < pageSize) {
      return records;
    }
  }

  throw new Error(
    'The dataset is unexpectedly large. Check the run before continuing.'
  );
}

// Keep each existing provider read independent. A slow retailer request must not
// hold back another provider's completed data. This never starts a new run.
const progressCache = new WeakMap();
const PROGRESS_RESPONSE_WAIT_MS = 1500;

export async function readGroceryRun(job) {
  const postalCode = normalizePostalCode(job.postalCode ?? DEFAULT_POSTAL_CODE);
  if (!Array.isArray(job.runs) || !job.runs.length) {
    throw new Error('This search used the previous data source. Check Apify Runs before starting a new search.');
  }
  let states = progressCache.get(job);
  if (!states) {
    states = job.runs.map(saved => ({saved, value:null, pending:null, errors:0}));
    progressCache.set(job,states);
  }
  const tasks = [];
  for (const state of states) {
    if (state.value?.finished) continue;
    if (!state.pending) {
      state.pending = (async () => {
        const saved = state.saved;
        const {data:run} = await apifyRequest(`/actor-runs/${validateId(saved.runId)}`);
        if (run?.id !== saved.runId || run.defaultDatasetId !== saved.datasetId) {
          throw new Error('The dataset does not belong to this run.');
        }
        const finished = TERMINAL_STATUSES.has(run.status);
        const records = !finished || run.status === 'SUCCEEDED' ? await readDataset(saved.datasetId) : [];
        // Publish status and its checked dataset together. A status alone is not usable data.
        state.value = {key:saved.key,runId:saved.runId,maxItemsPerStore:saved.maxItemsPerStore,maxItems:saved.maxItems,
          status:run.status,finished,finishedAt:run.finishedAt,startedAt:run.startedAt??saved.startedAt,records};
        state.errors = 0;
      })().catch(() => {state.errors++;}).finally(() => {state.pending=null;});
    }
    tasks.push(state.pending);
  }
  if (tasks.length) {
    let timer;
    try {
      await Promise.race([...tasks,new Promise(resolve => {timer=setTimeout(resolve,PROGRESS_RESPONSE_WAIT_MS);})]);
    } finally {clearTimeout(timer);}
  }
  // Return ready data even if another provider cannot be checked. The browser
  // pauses automatic polling after repeated failures and can resume with GET.
  const progressPaused=states.some(state=>!state.value?.finished&&state.errors>=3);
  const providers = states.map(state => state.value ?? {key:state.saved.key,runId:state.saved.runId,
    maxItemsPerStore:state.saved.maxItemsPerStore,maxItems:state.saved.maxItems,
    status:'RUNNING',finished:false,startedAt:state.saved.startedAt,records:[]});
  const finished = providers.every(item => item.finished);
  const succeeded = finished && providers.some(item => item.status === 'SUCCEEDED');
  const records = adaptActorResults(providers,job.query);
  records.at(-1).warnings.push(...(job.startWarnings??[]));
  return {runId:job.runId,datasetId:job.datasetId,query:job.query,postalCode,
    status:finished?(succeeded?'SUCCEEDED':'FAILED'):'RUNNING',finished,succeeded,progressPaused,records};
}
