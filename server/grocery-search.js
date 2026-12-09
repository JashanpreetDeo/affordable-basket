// Coordinates a background grocery search.
// Importing this file does not start an Apify run.

import { randomUUID } from 'node:crypto';

import {
  startGroceryRun,
  readGroceryRun,
  DEFAULT_POSTAL_CODE,
  normalizePostalCode,
} from './apify-progress.js';

import {
  groceryCatalog,
  normalizeGroceries,
} from './grocery-catalog.js';

const CHECK_INTERVAL_MS = 4_000;
const RETRY_COOLDOWN_MS = 5 * 60 * 1000;

function cleanQuery(value) {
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
      'Use between 2 and 100 characters for your search.'
    );
  }

  return query;
}

export function createGrocerySearch({
  startRun = startGroceryRun,
  readRun = readGroceryRun,
  catalog = groceryCatalog,
  clock = Date.now,
} = {}) {
  let activeJob = null;
  let starting = null;
  let checking = null;

  const lastAttempts = new Map();

  function snapshot(job) {
    return {
      jobId: job.id,
      query: job.query,
      postalCode: job.postalCode,
      status: job.status,
      finished: job.finished,
      provisional: !job.finished,
      error: job.error,
      preview: job.preview,
      catalog: job.catalog,
      readyRetailers: job.readyRetailers,
      readyProductIds: job.readyProductIds,
      storeStatuses: job.storeStatuses,
      progressPaused: job.progressPaused,
    };
  }

  async function start(
    searchTerm,
    requestedPostalCode = DEFAULT_POSTAL_CODE
  ) {
    const query = cleanQuery(searchTerm);
    const postalCode = normalizePostalCode(
      requestedPostalCode
    );

    // Searches are identified by both location and product.
    const key = JSON.stringify([
      postalCode,
      query.toLowerCase(),
    ]);

    // Repeated clicks while starting share the same request.
    if (starting) {
      if (starting.key === key) {
        return starting.promise;
      }

      throw new Error(
        'Another grocery search is starting. Wait for it to finish.'
      );
    }

    // Only reuse a running search for the same product AND area.
    if (activeJob && !activeJob.finished) {
      if (activeJob.key === key) {
        return snapshot(activeJob);
      }

      throw new Error(
        'Another grocery search is running. Wait for it to finish.'
      );
    }

    const lastAttempt = lastAttempts.get(key);

    if (
      lastAttempt !== undefined &&
      clock() - lastAttempt < RETRY_COOLDOWN_MS
    ) {
      throw new Error(
        'Wait five minutes before repeating this search in the same area. Your saved results remain available.'
      );
    }

    const promise = (async () => {
      // Check this location's saved catalog before starting a run.
      await catalog.read(postalCode);

      lastAttempts.set(key, clock());

      const run = await startRun(query, postalCode);

      activeJob = {
        id: randomUUID(),
        key,
        query,
        postalCode,
        run: {
          ...run,
          postalCode,
        },
        status: run.status ?? 'READY',
        finished: false,
        error: null,
        preview: normalizeGroceries(
          [],
          clock(),
          [query],
          {
            partial: true,
            postalCode,
          }
        ),
        catalog: null,
        readyRetailers: [],
        progressPaused: false,
        readyProductIds: [],
        storeStatuses: ['nofrills','superstore','saveonfoods'].map(retailer=>({retailer,status:'loading'})),
        lastCheckedAt: -Infinity,
      };

      return snapshot(activeJob);
    })();

    starting = { key, promise };

    try {
      return await promise;
    } finally {
      starting = null;
    }
  }

  async function progress(jobId) {
    const job = activeJob;

    if (!job || job.id !== jobId) {
      throw new Error(
        'This search is no longer tracked by the server. If you restarted the API, check Apify Runs before starting another search.'
      );
    }

    if (job.finished) {
      return snapshot(job);
    }

    // Several browser requests share one progress check.
    if (checking) {
      return checking;
    }

    // Avoid reading Apify more often than necessary.
    if (
      clock() - job.lastCheckedAt < CHECK_INTERVAL_MS
    ) {
      return snapshot(job);
    }

    const promise = (async () => {
      job.lastCheckedAt = clock();

      // Read the existing run without starting another one.
      const result = await readRun(job.run);

      // Check that the returned progress belongs to this job.
      if (
        result.runId !== job.run.runId ||
        result.datasetId !== job.run.datasetId ||
        normalizePostalCode(result.postalCode) !==
          job.postalCode
      ) {
        throw new Error(
          'The search progress does not match the requested run and postal code.'
        );
      }

      job.status = result.status;
      job.progressPaused=Boolean(result.progressPaused);
      const meta=result.records.find(row=>row?._type==='run_meta');
      job.storeStatuses=['nofrills','superstore','saveonfoods'].map(retailer=>({retailer,
        status:meta?.retailer_status?.[retailer]?.status??(result.finished?'failed':'loading')}));
      const completed=job.storeStatuses.filter(store=>store.status==='success').map(store=>store.retailer);
      const newlyCompleted=completed.some(retailer=>!job.readyRetailers.includes(retailer));

      if (newlyCompleted || (result.finished&&result.succeeded)) {
        // Only completed providers are normalized as confirmed. Running provider
        // rows remain preview-only, even if their datasets already contain products.
        const completedRecords=result.records.filter(row=>row?._type!=='comparison'||completed.includes(row.retailer));
        job.catalog=await catalog.saveCompleted(completedRecords,[job.query],job.postalCode,{
          searchState:{jobId:job.id,query:job.query,postalCode:job.postalCode,inProgress:!result.finished},
        });
        job.readyRetailers=completed;
        job.readyProductIds=job.catalog.lastSearch?.productIds??[];
      }

      if (!result.finished) {
        job.preview = normalizeGroceries(
          result.records,
          clock(),
          [job.query],
          {
            partial: true,
            postalCode: job.postalCode,
          }
        );

        return snapshot(job);
      }

      if (!result.succeeded) {
        job.finished = true;
        job.preview = null;
        job.error =
          `The grocery search ended with status ${result.status}. ` +
          'Your previously saved prices have been kept.';

        return snapshot(job);
      }

      job.preview = null;
      job.finished = true;
      job.error = null;

      return snapshot(job);
    })();

    checking = promise;

    try {
      return await promise;
    } finally {
      checking = null;
    }
  }

  return { start, progress };
}

export const grocerySearch = createGrocerySearch();
