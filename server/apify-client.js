// Server-only code.
// Importing this file does not start a paid Apify run.

export const milkRequest = Object.freeze({
  query: '2% milk 4 L',
  retailer: 'nofrills',
  storeId: '3240',
  fatPercent: 2,
  volumeMl: 4000,
});

// Defaults for the earlier demo and older saved catalogs.
// User searches supply their own terms instead.
export const groceryQueries = [
  '2% milk 4 L',
  'eggs 12 pack',
  'butter 454 g',
];

export const groceryStores = [
  {
    retailer: 'nofrills',
    storeId: '3240',
    name: 'No Frills',
  },
  {
    retailer: 'superstore',
    storeId: '1556',
    name: 'Real Canadian Superstore',
  },
  {
    retailer: 'saveonfoods',
    storeId: '918',
    name: 'Save-On-Foods',
  },
];

function validateQueries(queries) {
  if (
    !Array.isArray(queries) ||
    queries.length < 1 ||
    queries.length > 3
  ) {
    throw new Error('Provide between one and three search terms.');
  }

  const cleaned = queries.map(value => {
    if (
      typeof value !== 'string' ||
      value.length > 200 ||
      /[\u0000-\u001F\u007F]/.test(value)
    ) {
      throw new Error('Enter a valid grocery search term.');
    }

    const query = value
      .normalize('NFKC')
      .trim()
      .replace(/\s+/g, ' ');

    if (query.length < 2 || query.length > 100) {
      throw new Error(
        'Use between 2 and 100 characters for each search term.'
      );
    }

    return query;
  });

  // Avoid paying for duplicate terms within the same request.
  const unique = new Map();

  for (const query of cleaned) {
    const key = query.toLowerCase();

    if (!unique.has(key)) {
      unique.set(key, query);
    }
  }

  return [...unique.values()];
}

// Earlier single-store milk lesson.
export async function fetchMilkPrices(
  token = process.env.APIFY_TOKEN,
  fetchImpl = fetch
) {
  return fetchRecords(
    [milkRequest.query],
    '0.10',
    token,
    fetchImpl
  );
}

// The catalog passes the user's search terms as the third argument.
export async function fetchGroceryPrices(
  token = process.env.APIFY_TOKEN,
  fetchImpl = fetch,
  queries = groceryQueries
) {
  return fetchRecords(
    queries,
    '0.60',
    token,
    fetchImpl,
    groceryStores
  );
}

async function fetchRecords(
  queries,
  maxCharge,
  token,
  fetchImpl,
  stores = [milkRequest]
) {
  const validatedQueries = validateQueries(queries);

  token = typeof token === 'string' ? token.trim() : '';

  if (
    !token ||
    /\s/.test(token) ||
    token === 'paste_your_actual_token_here'
  ) {
    throw new Error(
      'Add your Apify token to .env, then restart the API using npm.cmd run api.'
    );
  }

  const actor = 'sunny_eternity~canada-grocery-price-comparison';

  const url = new URL(
    `https://api.apify.com/v2/actors/${actor}/run-sync-get-dataset-items`
  );

  url.searchParams.set('maxTotalChargeUsd', maxCharge);
  url.searchParams.set('timeout', '300');
  url.searchParams.set('restartOnError', 'false');
  url.searchParams.set('format', 'json');

  const input = {
    queries: validatedQueries,
    postal_code: 'V3S 0C3',
    retailers: stores.map(store => store.retailer),
    locationIds: Object.fromEntries(
      stores.map(store => [store.retailer, store.storeId])
    ),
    maxResultsPerQueryPerRetailer: 3,
    minMatchConfidence: 'medium',
    includeSummaries: true,
    outputMode: 'comparison',
  };

  let response;

  try {
    // One POST starts one run. No automatic retries.
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
      redirect: 'error',
      signal: AbortSignal.timeout(315000),
    });
  } catch {
    throw new Error(
      'The Apify request could not finish. Check Apify Runs before retrying; a run may already have started.'
    );
  }

  if (!response.ok) {
    if ([401, 403].includes(response.status)) {
      throw new Error(
        `Apify denied access (HTTP ${response.status}). Check your token and permission to run this Actor.`
      );
    }

    // Read only the error message, never expose raw request headers.
    let detail = '';

    try {
      const body = await response.json();

      if (typeof body?.error?.message === 'string') {
        detail = body.error.message
          .split(token).join('[redacted]')
          .replace(/apify_api_[A-Za-z0-9_-]+/g, '[redacted]')
          .replace(/[\u0000-\u001F\u007F]/g, ' ')
          .slice(0, 500);
      }
    } catch {
      // Keep the HTTP status if no readable error is available.
    }

    throw new Error(
      `Apify returned HTTP ${response.status}. ` +
      (detail ? `${detail} ` : '') +
      'Check Apify Runs before retrying.'
    );
  }

  let records;

  try {
    records = await response.json();
  } catch {
    throw new Error(
      'The Apify result could not be read as JSON. Check the completed run before starting another.'
    );
  }

  if (!Array.isArray(records)) {
    throw new Error('Expected an array of Apify dataset records.');
  }

  const meta = records.find(row => row?._type === 'run_meta');

  if (!meta) {
    throw new Error(
      'Run metadata is missing. Inspect the dataset in Apify before using its prices.'
    );
  }

  if (meta.billing?.chargeLimitReached) {
    throw new Error(
      'The run reached its spending limit; results may be incomplete. Your previous saved prices have been kept.'
    );
  }

  if (
    !meta.retailer_status ||
    typeof meta.retailer_status !== 'object' ||
    Array.isArray(meta.retailer_status)
  ) {
    throw new Error(
      'Store status information is missing. Check the dataset in Apify Runs.'
    );
  }

  // A completed search with no results is a valid outcome.
  const hasCompletedStore = stores.some(store => {
    const status = meta.retailer_status[store.retailer]?.status;

    return status === 'success' || status === 'no_results';
  });

  if (!hasCompletedStore) {
    throw new Error(
      'No store completed the search. Check Apify Runs before retrying.'
    );
  }

  if (!Array.isArray(meta.warnings)) {
    throw new Error(
      'The response is missing warning details. Check Apify Runs.'
    );
  }

  // Preserve the earlier single-store lesson's stricter checks.
  if (stores.length === 1 && meta.warnings.length > 0) {
    throw new Error(
      'The Actor reported warnings. Inspect the dataset before using its prices.'
    );
  }

  return records;
}