// Server-only helpers.
// Importing this file does not start a paid run.

import { groceryStores } from './apify-client.js';

const API_BASE = 'https://api.apify.com/v2';
const ACTOR = 'sunny_eternity~canada-grocery-price-comparison';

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

// This is the only function here that starts a paid run.
// The second argument is the shopper's chosen postal code.
export async function startGroceryRun(
  searchTerm,
  requestedPostalCode = DEFAULT_POSTAL_CODE
) {
  const query = validateQuery(searchTerm);
  const postalCode = normalizePostalCode(requestedPostalCode);

  const parameters = new URLSearchParams({
    maxTotalChargeUsd: '0.60',
    timeout: '300',
    restartOnError: 'false',
    waitForFinish: '0',
  });

  const input = {
    queries: [query],
    postal_code: postalCode,

    // Keep the three currently supported chains.
    retailers: groceryStores.map(store => store.retailer),

    // No locationIds: fixed IDs would override the postal code.
    maxResultsPerQueryPerRetailer: 30,
    minMatchConfidence: 'medium',
    includeSummaries: true,
    outputMode: 'comparison',
  };

  // No automatic retry: retrying could start another paid run.
  const result = await apifyRequest(
    `/actors/${ACTOR}/runs?${parameters}`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );

  const run = result?.data;

  if (!run?.id || !run?.defaultDatasetId) {
    throw new Error(
      'Apify did not return the run details. Check Apify Runs before starting another search.'
    );
  }

  return {
    runId: validateId(run.id),
    datasetId: validateId(run.defaultDatasetId),
    query,
    postalCode,
    status: run.status,
    startedAt: run.startedAt,
  };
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

// Checks the same run and preserves its original postal code.
export async function readGroceryRun(job) {
  const runId = validateId(job.runId);
  const datasetId = validateId(job.datasetId);

  const postalCode = normalizePostalCode(
    job.postalCode ?? DEFAULT_POSTAL_CODE
  );

  const result = await apifyRequest(`/actor-runs/${runId}`);
  const run = result?.data;

  if (!run || run.id !== runId) {
    throw new Error('Apify returned unexpected run details.');
  }

  if (run.defaultDatasetId !== datasetId) {
    throw new Error('The dataset does not belong to this run.');
  }

  const records = await readDataset(datasetId);

  return {
    runId,
    datasetId,
    query: job.query,
    postalCode,
    status: run.status,
    finished: TERMINAL_STATUSES.has(run.status),
    succeeded: run.status === 'SUCCEEDED',
    records,
  };
}