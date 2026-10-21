import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';

import { compareBasket } from '../shared/compare.js';
import { getCatalog } from './repository.js';

import {
  groceryCatalog,
  catalogIsStale,
} from './grocery-catalog.js';

import { grocerySearch } from './grocery-search.js';

import {
  DEFAULT_POSTAL_CODE,
  normalizePostalCode,
} from './apify-progress.js';

// Grocery searches and progress checks are available only
// through the local development app.
function requireLocalGroceryRequest(req, res, next) {
  const loopback = [
    '127.0.0.1',
    '::1',
    '::ffff:127.0.0.1',
  ].includes(req.socket.remoteAddress);

  const localHost = [
    'localhost',
    '127.0.0.1',
    '[::1]',
    '::1',
  ].includes(req.hostname);

  if (
    !loopback ||
    !localHost ||
    req.get('X-Grocery-Refresh') !== '1'
  ) {
    return res.status(403).json({
      error:
        'Search or refresh grocery prices from the app running on localhost.',
    });
  }

  next();
}

function validateSearchQuery(value) {
  if (typeof value !== 'string') {
    return {
      error: 'Enter a grocery product to search for.',
    };
  }

  if (
    value.length > 200 ||
    /[\u0000-\u001F\u007F]/.test(value)
  ) {
    return {
      error:
        'Enter a short product name without line breaks or control characters.',
    };
  }

  const query = value
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ');

  if (query.length < 2 || query.length > 100) {
    return {
      error:
        'Use between 2 and 100 characters for your search.',
    };
  }

  return { query };
}

function validateLocation(value) {
  try {
    const postalCode = normalizePostalCode(
      value === undefined ? DEFAULT_POSTAL_CODE : value
    );

    return { postalCode };
  } catch (error) {
    return {
      error: error.message,
    };
  }
}

function sendSearchResponse(res, job) {
  return res
    .status(job.finished ? 200 : 202)
    .json(job);
}

// Read live catalogs directly so the postal code is respected.
// Sample data continues to come from the existing repository.
function readCatalogForLocation(
  source = 'sample',
  postalCode = DEFAULT_POSTAL_CODE
) {
  if (source === 'apify') {
    return groceryCatalog.read(postalCode);
  }

  return getCatalog(source);
}

export function createApp({
  readCatalog = readCatalogForLocation,
  startSearch = (query, postalCode) =>
    grocerySearch.start(query, postalCode),
  checkSearch = jobId => grocerySearch.progress(jobId),
} = {}) {
  const app = express();

  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );

  app.use(express.json({ limit: '16kb' }));

  app.use(
    '/api',
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    },
    rateLimit({
      windowMs: 60_000,
      limit: 120,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
    })
  );

  app.get('/api/health', async (_req, res, next) => {
    try {
      const catalog = await readCatalog();

      return res.json({
        ok: true,
        dataSource: catalog.mode,
        products: catalog.products.length,
      });
    } catch (error) {
      next(error);
    }
  });

  // Example:
  // /api/catalog?source=apify&postalCode=V3S%200C3
  app.get('/api/catalog', async (req, res, next) => {
    const source = req.query.source ?? 'sample';

    if (!['sample', 'apify'].includes(source)) {
      return res.status(400).json({
        error: 'Choose sample or apify data.',
      });
    }

    const location = source === 'apify'
      ? validateLocation(req.query.postalCode)
      : { postalCode: DEFAULT_POSTAL_CODE };

    if (location.error) {
      return res.status(400).json({
        error: location.error,
      });
    }

    try {
      const catalog = await readCatalog(
        source,
        location.postalCode
      );

      return res.json(catalog);
    } catch (error) {
      next(error);
    }
  });

  // Starts a background search for the chosen postal code.
  app.post(
    '/api/groceries/search',
    requireLocalGroceryRequest,
    async (req, res) => {
      const input = validateSearchQuery(req.body?.query);

      if (input.error) {
        return res.status(400).json({
          error: input.error,
        });
      }

      const location = validateLocation(
        req.body?.postalCode
      );

      if (location.error) {
        return res.status(400).json({
          error: location.error,
        });
      }

      try {
        const job = await startSearch(
          input.query,
          location.postalCode
        );

        return sendSearchResponse(res, job);
      } catch (error) {
        return res.status(502).json({
          error:
            error.message ||
            'The grocery search could not start.',
        });
      }
    }
  );

  // Reads the existing job; never starts another paid run.
  app.get(
    '/api/groceries/search/:jobId',
    requireLocalGroceryRequest,
    async (req, res) => {
      const { jobId } = req.params;

      if (
        !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
          jobId
        )
      ) {
        return res.status(400).json({
          error: 'Invalid grocery search ID.',
        });
      }

      // Optional location check for the frontend.
      let location = null;

      if (req.query.postalCode !== undefined) {
        location = validateLocation(req.query.postalCode);

        if (location.error) {
          return res.status(400).json({
            error: location.error,
          });
        }
      }

      try {
        const job = await checkSearch(jobId);

        if (
          location &&
          job.postalCode !== location.postalCode
        ) {
          return res.status(409).json({
            error:
              'This search belongs to a different postal code.',
          });
        }

        return sendSearchResponse(res, job);
      } catch (error) {
        return res.status(502).json({
          error:
            error.message ||
            'Search progress could not be checked.',
        });
      }
    }
  );

  // Refresh only the selected location's search.
  app.post(
    '/api/groceries/refresh',
    requireLocalGroceryRequest,
    async (req, res) => {
      const location = validateLocation(
        req.body?.postalCode
      );

      if (location.error) {
        return res.status(400).json({
          error: location.error,
        });
      }

      try {
        let query = req.body?.query;

        if (query === undefined) {
          const catalog = await readCatalog(
            'apify',
            location.postalCode
          );

          const queries = catalog.lastSearch?.queries?.length
            ? catalog.lastSearch.queries
            : catalog.lastQueries;

          if (
            !Array.isArray(queries) ||
            queries.length !== 1
          ) {
            return res.status(400).json({
              error:
                'Enter a product in the search box to update prices for this area.',
            });
          }

          query = queries[0];
        }

        const input = validateSearchQuery(query);

        if (input.error) {
          return res.status(400).json({
            error: input.error,
          });
        }

        const job = await startSearch(
          input.query,
          location.postalCode
        );

        return sendSearchResponse(res, job);
      } catch (error) {
        return res.status(502).json({
          error:
            error.message ||
            'The grocery refresh could not start.',
        });
      }
    }
  );

  app.post('/api/compare', async (req, res, next) => {
    const source = req.body?.source ?? 'sample';

    if (!['sample', 'apify'].includes(source)) {
      return res.status(400).json({
        error: 'Choose sample or apify data.',
      });
    }

    const location = source === 'apify'
      ? validateLocation(req.body?.postalCode)
      : { postalCode: DEFAULT_POSTAL_CODE };

    if (location.error) {
      return res.status(400).json({
        error: location.error,
      });
    }

    try {
      const catalog = await readCatalog(
        source,
        location.postalCode
      );

      if (
        source === 'apify' &&
        catalog.postalCode !== location.postalCode
      ) {
        return res.status(409).json({
          error:
            'The saved prices belong to a different postal code. Reload your selected area.',
        });
      }

      if (
        source === 'apify' &&
        (
          !catalog.version ||
          req.body?.catalogVersion !== catalog.version
        )
      ) {
        return res.status(409).json({
          error:
            'The grocery catalog changed. Reload the page before comparing.',
        });
      }

      if (
        source === 'apify' &&
        catalogIsStale(catalog)
      ) {
        return res.status(409).json({
          error:
            'Saved prices have expired or have invalid dates. Update grocery prices before comparing.',
        });
      }

      const comparison = compareBasket(
        req.body?.items,
        catalog.products,
        catalog.stores,
        catalog.prices
      );

      return res.json(comparison);
    } catch (error) {
      if (/basket|product|quantity/i.test(error.message)) {
        return res.status(400).json({
          error: error.message,
        });
      }

      next(error);
    }
  });

  app.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed') {
      return res.status(400).json({
        error: 'The request contains invalid JSON.',
      });
    }

    if (error.type === 'entity.too.large') {
      return res.status(413).json({
        error: 'The request is too large.',
      });
    }

    console.error('API request failed:', error.message);

    return res.status(500).json({
      error: 'The request is temporarily unavailable.',
    });
  });

  return app;
}

export const app = createApp();