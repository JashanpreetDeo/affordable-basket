import { compareBasket } from '../shared/compare.js';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Search,
  ShoppingBasket,
  Plus,
  Minus,
  ArrowRight,
  Check,
  Info,
  RotateCcw,
  MapPin,
} from 'lucide-react';

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PENDING_JOB_KEY = 'affordableBasketPendingSearch';
const POSTAL_CODE_KEY = 'affordableBasketPostalCode';
const DEFAULT_POSTAL_CODE = 'V3S 0C3';

const money = cents =>
  cents == null
    ? '—'
    : new Intl.NumberFormat('en-CA', {
        style: 'currency',
        currency: 'CAD',
      }).format(cents / 100);

const defaultItems = [
  { productId: 1, quantity: 1 },
  { productId: 3, quantity: 1 },
  { productId: 2, quantity: 1 },
];

function cleanPostalCode(value) {
  if (
    typeof value !== 'string' ||
    value.length > 20 ||
    /[\u0000-\u001F\u007F]/.test(value)
  ) {
    throw new Error(
      'Enter a Canadian postal code, for example V3S 0C3.'
    );
  }

  const code = value
    .normalize('NFKC')
    .trim()
    .toUpperCase()
    .replace(/ /g, '');

  if (
    !/^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/.test(code)
  ) {
    throw new Error(
      'Enter a valid Canadian postal code, for example V3S 0C3.'
    );
  }

  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

function initialLocation() {
  let postalCode = DEFAULT_POSTAL_CODE;

  try {
    const saved = localStorage.getItem(POSTAL_CODE_KEY);
    if (saved) postalCode = cleanPostalCode(saved);
  } catch {
    // Use the default if storage is unavailable.
  }

  try {
    const raw = sessionStorage.getItem(PENDING_JOB_KEY);

    if (raw) {
      const pending = raw.startsWith('{')
        ? JSON.parse(raw)
        : { jobId: raw, postalCode: DEFAULT_POSTAL_CODE };

      if (
        /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
          pending.jobId
        )
      ) {
        return {
          postalCode: cleanPostalCode(pending.postalCode),
          jobId: pending.jobId,
        };
      }
    }
  } catch {
    // Ignore invalid saved search details.
  }

  return { postalCode, jobId: '' };
}

function rememberJob(id, postalCode = DEFAULT_POSTAL_CODE) {
  try {
    if (id) {
      sessionStorage.setItem(
        PENDING_JOB_KEY,
        JSON.stringify({ jobId: id, postalCode })
      );
    } else {
      sessionStorage.removeItem(PENDING_JOB_KEY);
    }
  } catch {
    // The open page can still track its search.
  }
}

function validCatalog(value) {
  return (
    value?.mode === 'apify' &&
    Array.isArray(value.products) &&
    Array.isArray(value.prices) &&
    Array.isArray(value.stores)
  );
}

async function readResponse(response) {
  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error('The API returned an unreadable response.');
  }

  if (!response.ok) {
    throw new Error(data.error || 'The request failed.');
  }

  return data;
}

function timestamp(value) {
  if (!value) return 'Not loaded yet';

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : date.toLocaleString();
}

function basketKey(source, postalCode = DEFAULT_POSTAL_CODE) {
  if (source !== 'apify') return 'affordableBasketItems';

  const code = cleanPostalCode(postalCode);

  return code === DEFAULT_POSTAL_CODE
    ? 'affordableBasketApifyItems'
    : `affordableBasketApifyItems:${code.replace(' ', '')}`;
}

function restoredBasket(
  source,
  postalCode = DEFAULT_POSTAL_CODE
) {
  const fallback = source === 'apify' ? [] : defaultItems;

  try {
    const value = JSON.parse(
      localStorage.getItem(basketKey(source, postalCode))
    );

    if (!Array.isArray(value)) return fallback;

    const seen = new Set();

    return value
      .filter(item => {
        if (
          !item ||
          !Number.isSafeInteger(item.productId) ||
          !Number.isSafeInteger(item.quantity) ||
          item.quantity < 1 ||
          item.quantity > 99 ||
          seen.has(item.productId)
        ) {
          return false;
        }

        seen.add(item.productId);
        return true;
      })
      .slice(0, 50);
  } catch {
    return fallback;
  }
}

function freshPrice(price, now) {
  if (
    !price ||
    !Number.isSafeInteger(price.cents) ||
    price.cents <= 0
  ) {
    return false;
  }

  const fetched = Date.parse(price.updatedAt);

  return (
    Number.isFinite(fetched) &&
    now - fetched <= MAX_AGE_MS &&
    fetched <= now + 5 * 60 * 1000
  );
}

// Basic word matching, including simple plural handling.
function searchWords(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(word =>
      word.length > 3 &&
      word.endsWith('s') &&
      !word.endsWith('ss')
        ? word.slice(0, -1)
        : word
    );
}

// Sort returned products without removing their varieties.
function relevanceScore(product, query) {
  const wanted = [...new Set(searchWords(query))];

  if (!wanted.length) return 0;

  const words = searchWords(product.name);
  const available = new Set(words);

  const count = wanted.filter(
    word => available.has(word)
  ).length;

  let score =
    count * 20 +
    (count === wanted.length ? 100 : 0);

  if (words.join(' ') === wanted.join(' ')) {
    score += 50;
  }

  // A broad eggs search usually means ordinary eggs.
  // Keep sweets and prepared eggs, but place them lower.
  if (wanted.length === 1 && wanted[0] === 'egg') {
    const name = String(product.name ?? '').toLowerCase();

    if (
      /\b(chocolate|cadbury|kinder|candy|easter|surprise)\b/.test(name)
    ) {
      score -= 150;
    } else if (
      /\b(cooked|boiled|pickled|salted|water|bites)\b/.test(name)
    ) {
      score -= 40;
    }
  }

  return score;
}

function ProductImage({ src, name, icon = '🛒' }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <div className="product-art">
      {src && !failed ? (
        <img
          src={src}
          alt={name}
          loading="lazy"
          onError={() => setFailed(true)}
          style={{
            width: '100%',
            height: '160px',
            objectFit: 'contain',
            padding: '12px',
            boxSizing: 'border-box',
          }}
        />
      ) : (
        <span aria-hidden="true">{icon}</span>
      )}
    </div>
  );
}

function SalePrice({ offer, now }) {
  if (
    !offer ||
    offer.provisional ||
    !freshPrice(offer, now) ||
    offer.isOnSale !== true ||
    !Number.isSafeInteger(offer.regularCents) ||
    offer.regularCents <= offer.cents
  ) {
    return null;
  }

  return (
    <div
      style={{
        display: 'flex',
        gap: '8px',
        alignItems: 'center',
        marginTop: '4px',
      }}
    >
      <del
        aria-label={`Previously ${money(offer.regularCents)}`}
        style={{
          color: '#687570',
          fontSize: '14px',
        }}
      >
        {money(offer.regularCents)}
      </del>

      <span
        style={{
          color: '#0b6655',
          fontSize: '12px',
          fontWeight: 700,
        }}
      >
        Sale
      </span>
    </div>
  );
}

export function App() {
  const [initial] = useState(initialLocation);
  const [postalCode, setPostalCode] = useState(initial.postalCode);
  const [postalInput, setPostalInput] = useState(initial.postalCode);
  const [postalError, setPostalError] = useState('');
  const [catalog, setCatalog] = useState(null);
  const [source] = useState('apify');
  const [items, setItems] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterText, setFilterText] = useState('');
  const [storeFilter, setStoreFilter] = useState('All');
  const [searchView, setSearchView] = useState('all');
  const [busy, setBusy] = useState(Boolean(initial.jobId));
  const [jobId, setJobId] = useState(initial.jobId);
  const [job, setJob] = useState(null);
  const [, setProgressError] = useState('');
  const [paused, setPaused] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [error, setError] = useState('');
  const [, setNotice] = useState('');
  const [comparison, setComparison] = useState(null);
  const [now, setNow] = useState(Date.now());

  const requestLock = useRef(false);
  const live = source === 'apify';

  const ready = Boolean(
    catalog &&
    (
      live
        ? catalog.mode === 'apify' &&
          catalog.postalCode === postalCode
        : catalog.mode !== 'apify'
    )
  );

  useEffect(() => {
    const timer = setInterval(
      () => setNow(Date.now()),
      30_000
    );

    return () => clearInterval(timer);
  }, []);

  // Read saved products without starting a paid search.
  useEffect(() => {
    const controller = new AbortController();

    setCatalog(null);
    setItems([]);
    setComparison(null);
    setError('');
    setNotice('');
    setFilterText('');
    setStoreFilter('All');
    setSearchView('all');

    fetch(
      `/api/catalog?source=${source}&postalCode=${encodeURIComponent(postalCode)}`,
      { signal: controller.signal }
    )
      .then(async response => {
        if (!response.ok) {
          throw new Error(
            'Could not load the catalog. Check that the API is running.'
          );
        }

        return response.json();
      })
      .then(data => {
        if (controller.signal.aborted) return;

        if (
          source === 'apify' &&
          (
            !validCatalog(data) ||
            data.postalCode !== postalCode
          )
        ) {
          throw new Error(
            'The catalog belongs to a different postal code.'
          );
        }

        setItems(restoredBasket(source, postalCode));
        setCatalog(data);
        setNow(Date.now());
      })
      .catch(error => {
        if (error.name !== 'AbortError') {
          console.error(error);
          setError(
            'We couldn’t load your results. Please try again later.'
          );
        }
      });

    return () => controller.abort();
  }, [source, postalCode]);

  useEffect(() => {
    if (!ready) return;

    try {
      localStorage.setItem(
        basketKey(source, postalCode),
        JSON.stringify(items)
      );
    } catch {
      // The app still works without browser storage.
    }
  }, [items, ready, source, postalCode]);

  const acceptJob = useCallback(data => {
    if (
      !data ||
      typeof data.jobId !== 'string' ||
      typeof data.finished !== 'boolean'
    ) {
      throw new Error(
        'Unexpected search response. Check that the API was restarted.'
      );
    }

    if (data.postalCode !== postalCode) {
      throw new Error(
        'The search belongs to a different postal code.'
      );
    }

    if (
      !data.finished &&
      (
        !validCatalog(data.preview) ||
        data.preview.postalCode !== postalCode
      )
    ) {
      throw new Error('The search preview is missing.');
    }

    if (
      data.finished &&
      !data.error &&
      (
        !validCatalog(data.catalog) ||
        data.catalog.provisional ||
        data.catalog.postalCode !== postalCode
      )
    ) {
      throw new Error(
        'The completed search did not return a saved catalog.'
      );
    }

    setJob(data);
    setNow(Date.now());
    setProgressError('');

    if (!data.finished) return;

    rememberJob('');
    setJobId('');
    setBusy(false);
    setPaused(false);

    if (data.error) {
      console.error(data.error);
      setError(
        'This search could not be completed. Your saved products are still available.'
      );
      setNotice(
        'Your saved products and basket have been kept.'
      );
      return;
    }

    setCatalog(data.catalog);
    setComparison(null);
    setSearchView(data.catalog.lastSearch?.key ?? 'all');
    setError('');

    const count =
      data.catalog.lastSearch?.productIds?.length ?? 0;

    setNotice(
      count
        ? `Search complete: ${count} usable offers saved. Your basket has been kept.`
        : 'No usable offers were returned. Your previous products and basket have been kept.'
    );
  }, [postalCode]);

  // Repeated checks read the same run. They never start a new run.
  useEffect(() => {
    if (!live || !ready || !jobId) return;

    const controller = new AbortController();
    let timer;
    let failures = 0;

    setBusy(true);
    setPaused(false);

    async function check() {
      try {
        const response = await fetch(
          `/api/groceries/search/${encodeURIComponent(jobId)}?postalCode=${encodeURIComponent(postalCode)}`,
          {
            headers: { 'X-Grocery-Refresh': '1' },
            signal: controller.signal,
            cache: 'no-store',
          }
        );

        const data = await readResponse(response);

        if (controller.signal.aborted) return;

        if (data.jobId !== jobId) {
          throw new Error('Unexpected search ID.');
        }

        acceptJob(data);
        failures = 0;

        if (!data.finished) {
          timer = setTimeout(check, 4000);
        }
      } catch (error) {
        if (controller.signal.aborted) return;

        failures++;
        setProgressError(error.message);

        if (failures >= 3) {
          setPaused(true);
        } else {
          timer = setTimeout(check, 10000);
        }
      }
    }

    check();

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    live,
    ready,
    jobId,
    checkAttempt,
    acceptJob,
    postalCode,
  ]);

  async function requestPrices(endpoint, body) {
    if (
      !live ||
      !ready ||
      busy ||
      jobId ||
      requestLock.current
    ) {
      return;
    }

    requestLock.current = true;
    setBusy(true);
    setJob(null);
    setError('');
    setProgressError('');
    setNotice('');
    setPaused(false);
    setFilterText('');
    setStoreFilter('All');

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Grocery-Refresh': '1',
        },
        body: JSON.stringify({
          ...(body ?? {}),
          postalCode,
        }),
      });

      const data = await readResponse(response);
      acceptJob(data);

      if (!data.finished) {
        rememberJob(data.jobId, postalCode);
        setJobId(data.jobId);
      }
    } catch (error) {
      setBusy(false);
      console.error(error);
      setError(
        'We couldn’t confirm your search. Please wait a few minutes before trying again.'
      );
    } finally {
      requestLock.current = false;
    }
  }

  function stopChecking() {
    // Stops browser monitoring, not the Actor itself.
    rememberJob('');
    setJobId('');
    setJob(null);
    setBusy(false);
    setPaused(false);
    setProgressError('');
    setNotice(
      'Stopped checking. The Apify run may still be running. Check Apify Runs before starting another search.'
    );
  }

  function applyLocation(event) {
    event.preventDefault();

    if (busy || jobId || requestLock.current) return;

    try {
      const nextPostalCode = cleanPostalCode(postalInput);

      setPostalInput(nextPostalCode);
      setPostalError('');

      if (nextPostalCode === postalCode) return;

      if (ready) {
        try {
          localStorage.setItem(
            basketKey(source, postalCode),
            JSON.stringify(items)
          );
        } catch {
          // Continue without browser storage.
        }
      }

      try {
        localStorage.setItem(
          POSTAL_CODE_KEY,
          nextPostalCode
        );
      } catch {
        // The location still works for this page session.
      }

      setCatalog(null);
      setItems([]);
      setJob(null);
      setComparison(null);
      setError('');
      setPostalCode(nextPostalCode);
    } catch (error) {
      setPostalError(error.message);
    }
  }

  function submitSearch(event) {
    event.preventDefault();

    const query = searchTerm
      .normalize('NFKC')
      .trim()
      .replace(/\s+/g, ' ');

    if (
      query.length < 2 ||
      query.length > 100 ||
      /[\u0000-\u001F\u007F]/.test(searchTerm)
    ) {
      setError(
        'Enter a product search between 2 and 100 characters.'
      );
      return;
    }

    requestPrices('/api/groceries/search', { query });
  }

  // Preserve the earlier sample-data comparison.
  useEffect(() => {
    setComparison(null);

    if (live || !ready || !items.length) return;

    const controller = new AbortController();

    fetch('/api/compare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items, source }),
      signal: controller.signal,
    })
      .then(async response => {
        const body = await response.json();

        if (!response.ok) {
          throw new Error(
            body.error || 'Comparison unavailable.'
          );
        }

        return body;
      })
      .then(result => {
        if (!controller.signal.aborted) {
          setComparison(result);
          setError('');
        }
      })
      .catch(error => {
        if (error.name !== 'AbortError') {
          console.error(error);
          setError(
            'We couldn’t load your results. Please try again later.'
          );
        }
      });

    return () => controller.abort();
  }, [items, catalog, source, live, ready]);

  const preview =
    live && busy && job && !job.finished
      ? job.preview
      : null;

  const products = ready
    ? preview?.products ?? catalog.products
    : [];

  const stores = ready
    ? [...new Map([
        ...catalog.stores.map(store => [store.id, store]),
        ...(preview?.stores ?? []).map(store => [
          store.id,
          store,
        ]),
      ]).values()]
    : [];

  const history = ready
    ? catalog.searchHistory ?? []
    : [];

  const productMap = useMemo(
    () => new Map(
      (catalog?.products ?? []).map(product => [
        product.id,
        product,
      ])
    ),
    [catalog]
  );

  const offersByProduct = useMemo(() => {
    const map = new Map();

    for (const price of catalog?.prices ?? []) {
      const offers = map.get(price.productId) ?? [];
      offers.push(price);
      map.set(price.productId, offers);
    }

    return map;
  }, [catalog]);

  const displayOffers = useMemo(() => {
    if (!preview) return offersByProduct;

    const map = new Map();

    for (const price of preview.prices) {
      const offers = map.get(price.productId) ?? [];
      offers.push(price);
      map.set(price.productId, offers);
    }

    return map;
  }, [preview, offersByProduct]);

  function usableProduct(productId) {
    const offers = offersByProduct.get(productId) ?? [];

    if (!live) return offers.length > 0;

    return (
      offers.length === 1 &&
      freshPrice(offers[0], now) &&
      stores.some(store => store.id === offers[0].storeId)
    );
  }

  const selectedSearch = history.find(
    entry => entry.key === searchView
  );

  const selectedIds = selectedSearch
    ? new Set(selectedSearch.productIds)
    : null;

  // Use the displayed search, not unfinished text in the search box.
  const rankingQuery = preview
    ? job?.query ?? ''
    : filterText.trim() ||
      selectedSearch?.queries?.join(' ') ||
      '';

  const filtered = products.filter(product => {
    const matchesSavedSearch =
      !live ||
      Boolean(preview) ||
      !selectedIds ||
      selectedIds.has(product.id);

    const offers = displayOffers.get(product.id) ?? [];

    const matchesStore =
      storeFilter === 'All' ||
      offers.some(
        offer => String(offer.storeId) === storeFilter
      );

    const text =
      `${product.name} ${product.brand ?? ''} ${product.size} ` +
      `${product.storeName ?? ''} ${product.category}`;

    const availableWords = new Set(searchWords(text));

    const matchesText = searchWords(filterText).every(
      word => availableWords.has(word)
    );

    return matchesSavedSearch && matchesStore && matchesText;
  });

  filtered.sort(
    (a, b) =>
      relevanceScore(b, rankingQuery) -
        relevanceScore(a, rankingQuery) ||
      a.name.localeCompare(b.name) ||
      a.id - b.id
  );

  function add(productId) {
    if (!ready || busy || !usableProduct(productId)) return;

    setItems(current => {
      if (current.some(item => item.productId === productId)) {
        return current.map(item =>
          item.productId === productId
            ? {
                ...item,
                quantity: Math.min(99, item.quantity + 1),
              }
            : item
        );
      }

      if (current.length >= 50) return current;

      return [...current, { productId, quantity: 1 }];
    });
  }

  function change(productId, delta) {
    if (busy) return;
    if (delta > 0 && !usableProduct(productId)) return;

    setItems(current =>
      current
        .map(item =>
          item.productId === productId
            ? {
                ...item,
                quantity: Math.min(99, item.quantity + delta),
              }
            : item
        )
        .filter(item => item.quantity > 0)
    );
  }

  const liveBasket = useMemo(() => {
    const groups = new Map();
    const unavailable = [];

    if (!live || !ready) {
      return {
        groups: [],
        totalCents: 0,
        unavailable: [],
      };
    }

    for (const item of items) {
      const product = productMap.get(item.productId);
      const offers = offersByProduct.get(item.productId) ?? [];
      const offer = offers.length === 1 ? offers[0] : null;

      const store = catalog.stores.find(
        candidate => candidate.id === offer?.storeId
      );

      if (!product || !store || !freshPrice(offer, now)) {
        unavailable.push(product?.name ?? 'Unknown product');
        continue;
      }

      if (!groups.has(store.id)) {
        groups.set(store.id, {
          ...store,
          subtotalCents: 0,
          quantity: 0,
          lines: [],
        });
      }

      const group = groups.get(store.id);
      const subtotalCents = offer.cents * item.quantity;

      group.subtotalCents += subtotalCents;
      group.quantity += item.quantity;

      group.lines.push({
        productId: product.id,
        name: product.name,
        size: product.size,
        quantity: item.quantity,
        subtotalCents,
      });
    }

    const result = [...groups.values()];

    return {
      groups: result,
      totalCents: result.reduce(
        (total, group) => total + group.subtotalCents,
        0
      ),
      unavailable,
    };
  }, [
    live,
    ready,
    items,
    catalog,
    productMap,
    offersByProduct,
    now,
  ]);

  // This calculation uses saved prices and makes no API calls.
  const realComparison = useMemo(() => {
    if (!live || !ready || !items.length) return null;

    try {
      return {
        result: compareBasket(
          items,
          catalog.products,
          catalog.stores,
          catalog.prices,
          { now, postalCode }
        ),
      };
    } catch (error) {
      return { error: error.message };
    }
  }, [live, ready, items, catalog, now, postalCode]);

  const storeResults = comparison?.stores
    ? [...comparison.stores].sort(
        (a, b) =>
          Number(b.complete) - Number(a.complete) ||
          a.subtotalCents - b.subtotalCents
      )
    : [];

  return (
    <>
      <header className="header">
        <div className="header-inner">
          <a
            className="brand"
            href="#top"
            aria-label="Affordable Basket home"
          >
            <span className="brand-icon">
              <ShoppingBasket size={23} />
            </span>
            <span>
              affordable
              <span className="brand-light">basket.</span>
            </span>
          </a>

          <nav aria-label="Main navigation">
            <a href="#shop">Shop products</a>
            <a href="#compare">Compare stores</a>
          </nav>

          <div className="header-note">
            <MapPin size={16} />
            {live ? postalCode : 'Demo stores'}
          </div>
        </div>
      </header>

      <main id="top" className="container">
        <div className="intro">
          <div>
            <div className="eyebrow">
              THE SMARTER GROCERY LIST
            </div>
            <h1>Find the better basket.</h1>
            <p>
              {live
                ? 'Search grocery products across stores and build your shopping list.'
                : 'Build a list and compare complete sample basket totals.'}
            </p>
          </div>
        </div>

        <div className="data-controls">
          <div className="live-controls">
            <div style={{ width: '100%' }}>
              <form
                onSubmit={applyLocation}
                style={{ marginBottom: '24px' }}
              >
                <label
                  htmlFor="postal-code"
                  style={{
                    display: 'block',
                    marginBottom: '8px',
                    fontWeight: 600,
                  }}
                >
                  Your postal code
                </label>

                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: '12px',
                  }}
                >
                  <div
                    className="search-box"
                    style={{
                      flex: '1 1 200px',
                      maxWidth: '300px',
                      marginBottom: 0,
                    }}
                  >
                    <MapPin size={20} />
                    <input
                      id="postal-code"
                      name="postalCode"
                      autoComplete="postal-code"
                      autoCapitalize="characters"
                      spellCheck={false}
                      placeholder="V3S 0C3"
                      value={postalInput}
                      maxLength={7}
                      disabled={busy}
                      aria-invalid={Boolean(postalError)}
                      aria-describedby={
                        postalError ? 'postal-error' : undefined
                      }
                      onChange={event => {
                        setPostalInput(
                          event.target.value.toUpperCase()
                        );
                        setPostalError('');
                      }}
                    />
                  </div>

                  <button
                    type="submit"
                    className="filter"
                    disabled={busy}
                  >
                    Update location
                  </button>
                </div>

                {postalError && (
                  <p id="postal-error" role="alert">
                    {postalError}
                  </p>
                )}
              </form>

              <strong>Find your groceries</strong>
              <p>Search by product, brand or size.</p>

              <form onSubmit={submitSearch}>
                <div className="search-box">
                  <Search size={20} />
                  <input
                    aria-label="Search groceries"
                    placeholder="Search groceries..."
                    value={searchTerm}
                    maxLength={100}
                    disabled={busy || !ready}
                    onChange={event =>
                      setSearchTerm(event.target.value)
                    }
                  />
                </div>

                <button
                  type="submit"
                  className="refresh-button"
                  style={{ marginTop: '12px' }}
                  aria-busy={busy}
                  disabled={
                    busy ||
                    !ready ||
                    searchTerm.trim().length < 2
                  }
                >
                  {busy ? 'Searching…' : 'Search'}
                </button>
              </form>

              {paused && (
                <div
                  role="alert"
                  style={{ marginTop: '12px' }}
                >
                  <p>
                    We couldn’t update your results.
                    Please try checking again.
                  </p>
                  <button
                    className="filter"
                    onClick={() =>
                      setCheckAttempt(value => value + 1)
                    }
                  >
                    Check again
                  </button>
                  <button
                    className="filter"
                    onClick={stopChecking}
                  >
                    Back to saved products
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}

        <div className="workspace">
          <section
            id="shop"
            className="catalog"
            aria-label="Products"
          >
            <div className="section-heading">
              <div>
                <span className="kicker">01 / SHOP</span>
                <h2>What’s on your list?</h2>
              </div>
              <span className="count">
                {filtered.length} products
              </span>
            </div>

            {live && history.length > 0 && (
              <div style={{ marginBottom: '16px' }}>
                <label htmlFor="saved-search">
                  Recent searches:{' '}
                </label>
                <select
                  id="saved-search"
                  value={searchView}
                  disabled={busy}
                  onChange={event => {
                    setSearchView(event.target.value);
                    setFilterText('');
                    setStoreFilter('All');
                  }}
                  style={{
                    maxWidth: '100%',
                    padding: '10px',
                  }}
                >
                  <option value="all">
                    All saved products
                  </option>
                  {[...history].reverse().map(entry => (
                    <option key={entry.key} value={entry.key}>
                      {entry.queries.join(', ')}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="search-box">
              <Search size={20} />
              <input
                aria-label="Filter displayed products"
                value={filterText}
                onChange={event =>
                  setFilterText(event.target.value)
                }
                placeholder="Filter products..."
              />
            </div>

            {live && (
              <div
                className="filters"
                aria-label="Filter by store"
              >
                <button
                  className={
                    storeFilter === 'All'
                      ? 'filter active'
                      : 'filter'
                  }
                  aria-pressed={storeFilter === 'All'}
                  onClick={() => setStoreFilter('All')}
                >
                  All stores
                </button>

                {stores.map(store => (
                  <button
                    key={store.id}
                    className={
                      storeFilter === String(store.id)
                        ? 'filter active'
                        : 'filter'
                    }
                    aria-pressed={
                      storeFilter === String(store.id)
                    }
                    onClick={() =>
                      setStoreFilter(String(store.id))
                    }
                  >
                    {store.name}
                  </button>
                ))}
              </div>
            )}

            {!ready ? (
              <p className="empty">
                {error
                  ? 'Catalog unavailable.'
                  : 'Loading saved products…'}
              </p>
            ) : filtered.length ? (
              <div className="product-grid">
                {filtered.map(product => {
                  const offers =
                    displayOffers.get(product.id) ?? [];

                  const min = offers.length
                    ? Math.min(...offers.map(offer => offer.cents))
                    : null;

                  const retailer = stores.find(
                    store => store.id === offers[0]?.storeId
                  );

                  const usable =
                    !preview && usableProduct(product.id);

                  const atLimit =
                    items.length >= 50 &&
                    !items.some(
                      item => item.productId === product.id
                    );

                  return (
                    <article
                      className="product"
                      key={product.id}
                    >
                      <ProductImage
                        src={product.imageUrl}
                        name={product.name}
                        icon={product.icon}
                      />

                      <div className="product-body">
                        <span className="product-category">
                          {product.category}
                        </span>

                        <h3>{product.name}</h3>

                        <p>
                          {live
                            ? retailer?.name ?? product.brand
                            : product.brand}
                          {' '}· {product.size}
                        </p>

                        {live && (
                          <div className="offer-source">
                            <a
                              href={product.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              View at store ↗
                            </a>
                            <small>
                              Updated {timestamp(product.fetchedAt)}
                            </small>

                            {preview ? (
                              <small>Preview</small>
                            ) : !usable ? (
                              <small>Price needs updating</small>
                            ) : null}
                          </div>
                        )}

                        <div className="product-bottom">
                          <div>
                            <span className="from">
                              {live
                                ? preview
                                  ? 'preview price'
                                  : usable
                                    ? 'price'
                                    : 'last saved'
                                : 'from'}
                            </span>{' '}

                            <strong>{money(min)}</strong>

                            {live &&
                              !preview &&
                              offers.length === 1 && (
                                <SalePrice
                                  offer={offers[0]}
                                  now={now}
                                />
                              )}

                            <small>
                              {live
                                ? 'per package shown'
                                : `${money(
                                    min != null &&
                                    Number(product.units) > 0
                                      ? Math.round(
                                          min / Number(product.units)
                                        )
                                      : null
                                  )}/${product.unit}`}
                            </small>
                          </div>

                          <button
                            className="add"
                            disabled={busy || !usable || atLimit}
                            onClick={() => add(product.id)}
                            aria-label={`Add ${product.name} to basket`}
                          >
                            <Plus size={19} />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <p className="empty">
                {preview
                  ? products.length
                    ? 'No products match these filters.'
                    : ''
                  : selectedSearch?.productIds.length === 0
                    ? 'No products found. Try a different name or size.'
                    : products.length
                      ? 'No products match this view. Try another filter or saved search.'
                      : 'Search for a product to get started.'}
              </p>
            )}
          </section>

          <aside className="basket" aria-label="Your basket">
            <div className="basket-top">
              <div>
                <span className="kicker">YOUR LIST</span>
                <h2>
                  My basket{' '}
                  <span className="basket-count">
                    {items.reduce(
                      (total, item) => total + item.quantity,
                      0
                    )}
                  </span>
                </h2>
              </div>
              <ShoppingBasket size={24} />
            </div>

            {items.length ? (
              <>
                <div className="basket-items">
                  {items.map(item => {
                    const product = productMap.get(item.productId);
                    const usable = usableProduct(item.productId);

                    return (
                      <div
                        className="basket-item"
                        key={item.productId}
                      >
                        <span
                          className="basket-emoji"
                          aria-hidden="true"
                        >
                          {product?.icon ?? '🛒'}
                        </span>

                        <div className="basket-desc">
                          <strong>
                            {product?.name ?? 'Unavailable product'}
                          </strong>
                          <small>
                            {product?.size}
                            {live && product &&
                              ` · ${product.storeName ?? product.brand}`}
                          </small>
                          {live && !usable && (
                            <small>Price needs updating</small>
                          )}
                        </div>

                        <div className="quantity">
                          <button
                            disabled={busy}
                            aria-label={`Remove one ${product?.name ?? 'item'}`}
                            onClick={() =>
                              change(item.productId, -1)
                            }
                          >
                            <Minus size={13} />
                          </button>

                          <span>{item.quantity}</span>

                          <button
                            disabled={
                              busy || !usable || item.quantity >= 99
                            }
                            aria-label={`Add one ${product?.name ?? 'item'}`}
                            onClick={() =>
                              change(item.productId, 1)
                            }
                          >
                            <Plus size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <button
                  className="clear"
                  disabled={busy}
                  onClick={() => setItems([])}
                >
                  <RotateCcw size={15} /> Clear basket
                </button>
              </>
            ) : (
              <p className="basket-empty">
                Add products from your searches to build
                a shopping list.
              </p>
            )}

            {items.length >= 50 && (
              <p className="saved-note">
                Maximum 50 different products.
              </p>
            )}

            <a
              href="#compare"
              className={
                items.length
                  ? 'compare-link'
                  : 'compare-link disabled'
              }
            >
              {live
                ? 'Compare basket across stores'
                : 'View store comparison'}
              <ArrowRight size={18} />
            </a>

            <p className="saved-note">
              Saved on this device only
            </p>
          </aside>
        </div>

        <section id="compare" className="results">
          <div className="section-heading">
            <div>
              <span className="kicker">
                {live ? '02 / TOTALS' : '02 / COMPARE'}
              </span>
              <h2>
                {live ? 'Compare your basket' : 'The full picture'}
              </h2>
              <p>
                {live
                  ? 'Compare equivalent packages using saved prices for your postal code.'
                  : 'Totals include every item and quantity in your sample basket.'}
              </p>
            </div>
          </div>

          {live && items.length > 0 && (
            <BasketComparison
              comparison={realComparison}
              busy={busy}
            />
          )}

          {!items.length ? (
            <div className="result-empty">
              Add products to see totals.
            </div>
          ) : live ? (
            liveBasket.unavailable.length > 0 ? (
              <div className="result-empty">
                <p>
                  A complete total is unavailable because
                  these items need updated prices:
                </p>
                <ul>
                  {liveBasket.unavailable.map((name, index) => (
                    <li key={index}>{name}</li>
                  ))}
                </ul>
                <p>
                  Search those products again, or remove
                  them from your basket.
                </p>
              </div>
            ) : (
              <>
                <div className="store-grid">
                  {liveBasket.groups.map(store => (
                    <article
                      className="store-card"
                      key={store.id}
                    >
                      <div className="store-top">
                        <span
                          className="store-mark"
                          style={{ background: store.color }}
                        />
                        <span>{store.name}</span>
                      </div>

                      <div className="store-total">
                        {money(store.subtotalCents)}
                      </div>

                      <div className="availability complete">
                        {store.quantity} selected package(s)
                      </div>

                      <details>
                        <summary>See selected item prices</summary>
                        <div className="line-list">
                          {store.lines.map(line => (
                            <div key={line.productId}>
                              <span>
                                {line.name} · {line.size}
                                {' '}× {line.quantity}
                              </span>
                              <b>{money(line.subtotalCents)}</b>
                            </div>
                          ))}
                        </div>
                      </details>
                    </article>
                  ))}
                </div>

                <div className="split">
                  <div>
                    <span className="kicker">
                      YOUR SELECTED PURCHASES
                    </span>
                    <h3>Combined basket total</h3>
                    <p>
                      Selected packages from{' '}
                      {liveBasket.groups.length} store(s).
                    </p>
                    <small>
                      Taxes, deposits, conditional offers, delivery
                      and travel costs are excluded.
                    </small>
                  </div>
                  <strong>{money(liveBasket.totalCents)}</strong>
                </div>
              </>
            )
          ) : !comparison ? (
            <div className="result-empty">
              {error
                ? 'Comparison unavailable.'
                : 'Calculating basket totals…'}
            </div>
          ) : (
            <>
              <div className="store-grid">
                {storeResults.map(store => (
                  <article
                    key={store.storeId}
                    className={`store-card ${
                      store.storeId === comparison.bestSingleStoreId
                        ? 'best'
                        : ''
                    }`}
                  >
                    <div className="store-top">
                      <span
                        className="store-mark"
                        style={{
                          background: stores.find(
                            candidate => candidate.id === store.storeId
                          )?.color,
                        }}
                      />
                      <span>{store.name}</span>

                      {store.storeId === comparison.bestSingleStoreId && (
                        <span className="best-label">
                          <Check size={13} /> Lowest complete
                        </span>
                      )}
                    </div>

                    <div className="store-total">
                      {money(store.subtotalCents)}
                    </div>

                    <div
                      className={
                        store.complete
                          ? 'availability complete'
                          : 'availability missing'
                      }
                    >
                      {store.complete
                        ? `All ${items.length} products available`
                        : `Incomplete · ${store.missing.length} missing`}
                    </div>

                    {!store.complete && (
                      <p className="missing-list">
                        Missing: {store.missing.join(', ')}
                      </p>
                    )}

                    <details>
                      <summary>See item prices</summary>
                      <div className="line-list">
                        {store.lines.map(line => (
                          <div key={line.productId}>
                            <span>
                              {line.name} × {line.quantity}
                            </span>
                            <b>{money(line.subtotalCents)}</b>
                          </div>
                        ))}
                      </div>
                    </details>
                  </article>
                ))}
              </div>

              <div className="split">
                <div>
                  <span className="kicker">SPLIT SHOPPING</span>
                  <h3>Lowest price for each item</h3>
                  <p>
                    {comparison.split.complete
                      ? `${comparison.split.storeCount} store(s) · ${
                          comparison.split.savingsCents == null
                            ? 'No complete one-store comparison'
                            : `${money(comparison.split.savingsCents)} below the lowest complete one-store basket`
                        }`
                      : 'Some products are unavailable across all stores.'}
                  </p>
                  <small>
                    Extra travel and time are not included.
                  </small>
                </div>
                <strong>
                  {money(comparison.split.totalCents)}
                </strong>
              </div>

              {comparison.bestSingleStoreId === null && (
                <p className="incomplete-note">
                  No sample store carries the complete basket.
                </p>
              )}
            </>
          )}

          <p className="source-note">
            <Info size={16} />
            {live
              ? 'Prices may change. Confirm the price with the store before shopping.'
              : 'Invented sample prices and store names for this prototype.'}
          </p>
        </section>
      </main>

      <footer>Affordable Basket · Prices in CAD</footer>
    </>
  );
}

function BasketComparison({ comparison, busy }) {
  if (!comparison) return null;

  if (comparison.error) {
    return <p role="status">{comparison.error}</p>;
  }

  const result = comparison.result;

  const ranked = [...result.stores].sort(
    (a, b) =>
      Number(b.complete) - Number(a.complete) ||
      (
        a.complete
          ? a.subtotalCents - b.subtotalCents
          : a.name.localeCompare(b.name)
      )
  );

  return (
    <div style={{ marginBottom: '32px' }}>
      <h3>Buy the whole basket at one store</h3>
      <p>
        Same catalog item, package size and variant.
        Unconfirmed matches are shown as missing.
      </p>

      {busy && (
        <p role="status">
          Showing saved prices while your search finishes.
        </p>
      )}

      {result.bestSingleStoreIds.length === 0 && (
        <p role="status">
          No store has a confirmed, current price for
          every item in this basket.
        </p>
      )}

      {result.tied && (
        <p role="status">
          {result.bestSingleStoreIds.length} stores tie
          for the lowest complete basket total.
        </p>
      )}

      <div className="store-grid">
        {ranked.map(store => (
          <article className="store-card" key={store.storeId}>
            <h3>{store.name}</h3>

            {result.bestSingleStoreIds.includes(store.storeId) && (
              <p>
                <strong>
                  {result.tied
                    ? 'Joint lowest complete basket'
                    : 'Lowest complete basket'}
                </strong>
              </p>
            )}

            <p>
              <strong>
                {store.complete
                  ? money(store.totalCents)
                  : 'Incomplete basket'}
              </strong>
            </p>

            <p>
              {store.lines.filter(line => line.cents !== null).length}
              {' '}of {store.lines.length} basket lines matched
            </p>

            {!store.complete && (
              <p>
                Matched items only: {money(store.subtotalCents)}
              </p>
            )}

            <details>
              <summary>View items and missing matches</summary>
              <ul>
                {store.lines.map(line => (
                  <li key={line.productId}>
                    {line.quantity} × {line.name}
                    {' '}· {line.size}:{' '}
                    {line.cents === null
                      ? 'No current confirmed match'
                      : money(line.subtotalCents)}
                  </li>
                ))}
              </ul>
            </details>
          </article>
        ))}
      </div>

      {result.split.complete && (
        <div className="split">
          <div>
            <h3>Lowest item-by-item total</h3>
            <p>
              {result.split.storeCount} store(s)
              for these matched packages.
            </p>

            {result.split.savingsCents !== null && (
              <p>
                {money(result.split.savingsCents)} below
                the lowest complete one-store basket.
              </p>
            )}

            <details>
              <summary>Where to buy each item</summary>
              <ul>
                {result.split.lines.map(line => (
                  <li key={line.productId}>
                    {line.quantity} × {line.name}
                    {' '}· {line.size}
                    {' '}— {line.storeName}:{' '}
                    {money(line.subtotalCents)}
                    {line.tiedStoreIds.length > 1
                      ? ' (same lowest price at multiple stores)'
                      : ''}
                  </li>
                ))}
              </ul>
            </details>
          </div>

          <strong>{money(result.split.totalCents)}</strong>
        </div>
      )}

      <p>
        <small>
          Based on current saved results, not every product
          a store sells. Save-On-Foods matches remain separate
          until equivalent products can be verified.
          Totals exclude taxes, deposits, conditional offers,
          delivery and travel costs. Adding the same package
          from two stores counts as two requested quantities.
        </small>
      </p>

      <h3 style={{ marginTop: '28px' }}>
        Your originally selected purchases
      </h3>
    </div>
  );
}