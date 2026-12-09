import {createRefreshLedger, refreshLoadedBasketPrices} from './saved-basket-refresh.js';
import { useAccountSession } from './account-session.js';
import { CloudBasketControls } from './CloudBasketControls.jsx';
import { AlternativesComparison } from './AlternativesComparison.jsx';
import { priceReasons, allocatePackageTotals } from '../shared/offer-eligibility.js';
import {isWeightProduct,validBasketAmount,amountFitsProduct,DEFAULT_WEIGHT_GRAMS,MAX_WEIGHT_GRAMS,formatWeight,quantityText} from '../shared/weight-pricing.js';
import {WeightControl} from './WeightControl.jsx';
import {SearchProgress,SearchSpinner,SearchSkeletons} from './SearchProgress.jsx';
import {shoppingSearchView} from './search-progress-view.js';
import './basket-comparison.css';
import { getActiveStores } from '../shared/catalog-view.js';
import { compareBasket } from '../shared/compare.js';
import {
  Suspense,
  lazy,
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
  X,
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
export function cleanPostalCode(value) {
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
    // Use the default when browser storage is unavailable.
  }
  try {
    const raw = sessionStorage.getItem(PENDING_JOB_KEY);
    if (raw) {
      const pending = raw.startsWith('{')
        ? JSON.parse(raw)
        : {
            jobId: raw,
            postalCode: DEFAULT_POSTAL_CODE,
          };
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
function rememberJob(
  id,
  postalCode = DEFAULT_POSTAL_CODE
) {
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
export function basketKey(
  source,
  postalCode = DEFAULT_POSTAL_CODE,
  accountId = null
) {
  if (source !== 'apify') return 'affordableBasketItems';
  const code = cleanPostalCode(postalCode);
  const base = code === DEFAULT_POSTAL_CODE
    ? 'affordableBasketApifyItems'
    : `affordableBasketApifyItems:${code.replace(' ', '')}`;
  return accountId ? `${base}:account:${accountId}` : base;
}
function restoredBasket(
  source,
  postalCode = DEFAULT_POSTAL_CODE,
  accountId = null
) {
  const fallback = source === 'apify' ? [] : defaultItems;
  try {
    const value = JSON.parse(
      localStorage.getItem(basketKey(source, postalCode, accountId))
    );
    if (!Array.isArray(value)) return fallback;
    const seen = new Set();
    return value
      .filter(item => {
        if (
          !item ||
          !Number.isSafeInteger(item.productId) ||
          !validBasketAmount(item) ||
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
  return priceReasons(price,null,{now}).length===0;
}
export function ProductImage({
  src,
  name,
  icon = '🛒',
}) {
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
export function selectedBasketSubtotal(items, catalog, now = Date.now()) {
  if (!catalog) return { complete:false, subtotalCents:null, missing:[], lines:[] };
  const products = new Map(catalog.products.map(product => [product.id, product]));
  const entries = [];
  const lines = items.map((item,index) => {
    const product = products.get(item.productId);
    if (!amountFitsProduct(item,product)) return {productId:item.productId, subtotalCents:null};
    const price = catalog.prices.filter(price => price.productId === item.productId &&
      product && !priceReasons(price, product, {now, postalCode:catalog.postalCode, storeId:product.storeId, quantity:item.quantity,weightGrams:item.weightGrams}).length)
      .sort((a,b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
    if (price) entries.push({key:index,price,quantity:item.quantity,...(item.weightGrams!==undefined?{weightGrams:item.weightGrams}:{})});
    return {productId:item.productId,subtotalCents:null};
  });
  const totals = allocatePackageTotals(entries);
  const missing = [];
  let total = 0;
  for (let index=0; index<lines.length; index++) {
    const subtotal = totals.get(index) ?? null;
    if (subtotal === null || !Number.isSafeInteger(total + subtotal)) {
      missing.push(products.get(lines[index].productId)?.name ?? 'Unavailable product');
    } else { total += subtotal; lines[index].subtotalCents = subtotal; }
  }
  return {complete:missing.length===0,subtotalCents:missing.length?null:total,missing,lines,estimated:items.some(item=>item.weightGrams!==undefined)};
}

export function basketItemCount(items) {
  return items.reduce((total, item) => total + item.quantity, 0);
}

export function pageFromHash(hash) {
  if (hash === '#/compare') return 'compare';
  if (hash === '#/basket') return 'basket';
  return 'shop';
}

const AccountMenu = lazy(() => import('./AccountMenu.jsx').then(module => ({ default: module.AccountMenu })));

export function App() {
  const session = useAccountSession();
  if (session.loading) return <p role="status" className="container">Loading your shopping list…</p>;
  return <BasketApp key={session.userId ?? 'guest'} accountId={session.userId} />;
}
function BasketApp({ accountId }) {
  const [page, setPage] = useState(() => pageFromHash(
    typeof window === 'undefined' ? '' : window.location.hash
  ));
  // Keep App mounted: shopping state and background jobs survive navigation.
  useEffect(() => {
    const onNavigate = () => {
      setPage(pageFromHash(window.location.hash));
    };
    window.addEventListener('hashchange', onNavigate);
    return () => window.removeEventListener('hashchange', onNavigate);
  }, []);
  useEffect(() => {
    const titles = { shop: 'Shop groceries', basket: 'Your basket', compare: 'Compare your basket' };
    document.title = `${titles[page]} | Affordable Basket`;
    const frame = requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      document.getElementById(({ shop: 'shopping-heading', basket: 'basket-heading', compare: 'comparison-heading' })[page])?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [page]);
  const [initial] = useState(initialLocation);
  const [postalCode, setPostalCode] = useState(
    initial.postalCode
  );
  const [postalInput, setPostalInput] = useState(
    initial.postalCode
  );
  const [postalError, setPostalError] = useState('');
  const [locationOpen, setLocationOpen] = useState(false);
  const locationControl = useRef(null);
  const locationButton = useRef(null);
  useEffect(() => {
    if (!locationOpen) return;
    function outside(event) {
      if (!locationControl.current?.contains(event.target)) setLocationOpen(false);
    }
    function escape(event) {
      if (event.key === 'Escape') {
        setLocationOpen(false);
        locationButton.current?.focus();
      }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [locationOpen]);
  useEffect(() => { setLocationOpen(false); }, [page]);
  const [catalog, setCatalog] = useState(null);
  const [source] = useState('apify');
  const [items, setItems] = useState([]);
  const itemCount = basketItemCount(items);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterText, setFilterText] = useState('');
  const [weights,setWeights] = useState({});
  const [invalidWeights,setInvalidWeights] = useState({});
  const [storeFilter, setStoreFilter] = useState('All');
  const [busy, setBusy] = useState(
    Boolean(initial.jobId)
  );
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
  const basketPriceController = useRef(null);
  const basketPricePending = useRef(false);
  const [updatingBasketPrices, setUpdatingBasketPrices] = useState(false);
  const [basketPriceStatus, setBasketPriceStatus] = useState('');
  useEffect(() => () => basketPriceController.current?.abort(), []);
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
  // Loading saved products does not start a paid search.
  useEffect(() => {
    const controller = new AbortController();
    setCatalog(null);
    setItems([]);
    setComparison(null);
    setError('');
    setNotice('');
    setFilterText('');
    setStoreFilter('All');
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
        setItems(restoredBasket(source, postalCode, accountId));
        setCatalog(data);
        setNow(Date.now());
        if(data.searchState?.inProgress&&data.searchState.postalCode===postalCode&&
          /^[a-f0-9-]{36}$/i.test(data.searchState.jobId??'')) {
          rememberJob(data.searchState.jobId,postalCode);
          setJobId(data.searchState.jobId);
          setBusy(true);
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
  }, [source, postalCode, accountId]);
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(
        basketKey(source, postalCode, accountId),
        JSON.stringify(items)
      );
    } catch {
      // The app still works without browser storage.
    }
  }, [items, ready, source, postalCode]);
  // Only independently completed store results can update the saved catalog early.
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
    if(data.catalog) {
      if(!validCatalog(data.catalog)||data.catalog.provisional||data.catalog.postalCode!==postalCode)throw new Error('The ready store results are invalid.');
      setCatalog(data.catalog);
    }
    setJob(data);
    setNow(Date.now());
    setProgressError('');
    setPaused(Boolean(data.progressPaused));
    if (!data.finished) return;
    if (basketPricePending.current) {
      basketPricePending.current = false;
      setUpdatingBasketPrices(false);
      setBasketPriceStatus(data.error
        ? 'Some prices could not be updated. Your basket has been kept.'
        : 'The price update finished. Any remaining unconfirmed prices are unavailable for comparison.');
    }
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
    setError('');
    const count =
      data.catalog.lastSearch?.productIds?.length ?? 0;
    setNotice(
      count
        ? `Search complete: ${count} usable offers saved. Your basket has been kept.`
        : 'No usable offers were returned. Your previous products and basket have been kept.'
    );
  }, [postalCode]);
  // Check the same run without starting another paid request.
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
            headers: {
              'X-Grocery-Refresh': '1',
            },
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
        if (!data.finished&&!data.progressPaused) {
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
  async function loadSavedBasket(savedItems) {
    if (!ready || busy || jobId || requestLock.current) return;
    setItems(savedItems);
    setComparison(null);
    setNow(Date.now());
    setBasketPriceStatus('');
    if (!savedItems.length) return;
    requestLock.current = true;
    basketPriceController.current?.abort();
    const controller = new AbortController();
    basketPriceController.current = controller;
    setBusy(true);
    setUpdatingBasketPrices(true);
    setBasketPriceStatus('Checking saved basket prices…');
    let resume = false;
    try {
      let storage = null;
      try { storage = window.localStorage; } catch { /* No automatic paid starts without an attempt record. */ }
      const result = await refreshLoadedBasketPrices({
        accountId, postalCode, items:savedItems, signal:controller.signal,
        ledger:createRefreshLedger(storage),
        onCatalog:data => {
          if (!controller.signal.aborted) { setCatalog(data); setNow(Date.now()); }
        },
        onPending:id => { rememberJob(id??'',postalCode); },
        onStatus:message => { if (!controller.signal.aborted) setBasketPriceStatus(message); },
      });
      if (controller.signal.aborted) return;
      setItems(result.items);
      setBasketPriceStatus(result.message);
      if (result.pendingJobId) {
        // Reuse the existing monitor if progress checks were interrupted.
        basketPricePending.current = true;
        setJobId(result.pendingJobId);
        resume = true;
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setBasketPriceStatus('Your saved basket is loaded. Prices could not be checked; unconfirmed prices remain unavailable.');
    } finally {
      if (!controller.signal.aborted) {
        setBusy(resume);
        setUpdatingBasketPrices(resume);
        requestLock.current = false;
      }
    }
  }
  function stopSavedBasketUpdates() {
    basketPriceController.current?.abort();
    basketPricePending.current = false;
    requestLock.current = false;
    setJobId('');
    setBusy(false);
    setPaused(false);
    setUpdatingBasketPrices(false);
    setBasketPriceStatus('Price updates stopped. A search already started may still finish. Your basket has been kept.');
  }
  function stopChecking() {
    // Stops browser monitoring, not the Actor itself.
    rememberJob('');
    basketPricePending.current = false;
    setUpdatingBasketPrices(false);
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
      if (nextPostalCode === postalCode) {
        setLocationOpen(false);
        locationButton.current?.focus();
        return;
      }
      if (ready) {
        try {
          localStorage.setItem(
            basketKey(source, postalCode, accountId),
            JSON.stringify(items)
          );
        } catch {
          // Continue if browser storage is unavailable.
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
      setLocationOpen(false);
      locationButton.current?.focus();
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
      headers: {
        'Content-Type': 'application/json',
      },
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
  const shoppingView=ready?shoppingSearchView(catalog,preview?job:null):null;
  const products = ready
    ? shoppingView.products
    : [];
  const stores = ready ? getActiveStores(shoppingView) : [];
  const selectedSearch = catalog?.lastSearch ?? null;
  const productMap = useMemo(
    () =>
      new Map(
        [...items.filter(item => item.snapshot).map(item => ({...item.snapshot, id:item.productId})), ...(catalog?.products ?? [])].map(product => [
          product.id,
          product,
        ])
      ),
    [catalog, items]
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
    for (const price of shoppingView.prices) {
      const offers = map.get(price.productId) ?? [];
      offers.push(price);
      map.set(price.productId, offers);
    }
    return map;
  }, [preview, shoppingView, offersByProduct]);
  function usableProduct(productId) {
    const offers = offersByProduct.get(productId) ?? [];
    if (!live) return offers.length > 0;
    return (
      offers.length === 1 &&
      freshPrice(offers[0], now) &&
      stores.some(
        store => store.id === offers[0].storeId
      )
    );
  }
  const selectedIds = selectedSearch
    ? new Set(selectedSearch.productIds)
    : null;
  const filtered = products.filter(product => {
    const matchesSavedSearch =
      !live ||
      Boolean(preview) ||
      !selectedIds ||
      selectedIds.has(product.id);
    const matchesStore =
      storeFilter === 'All' ||
      String(product.storeId) === storeFilter;
    const text =
      `${product.name} ${product.manufacturerBrand ?? ''} ${product.brand ?? ''} ${product.size} ` +
      `${product.storeName ?? ''} ${product.category}`;
    const matchesText = text
      .toLowerCase()
      .includes(filterText.trim().toLowerCase());
    return (
      matchesSavedSearch &&
      (!live || stores.some(store => store.id === product.storeId)) &&
      matchesStore &&
      matchesText
    );
  });
  function add(productId) {
    if (
      !ready ||
      updatingBasketPrices ||
      products.find(product=>product.id===productId)?.provisional ||
      !usableProduct(productId)
    ) {
      return;
    }
    const product=productMap.get(productId);
    if(isWeightProduct(product)) {
      if(invalidWeights[productId])return;
      const grams=weights[productId]??DEFAULT_WEIGHT_GRAMS;
      setItems(current=>{
        const existing=current.find(item=>item.productId===productId);
        if(existing)return current.map(item=>item.productId===productId?{...item,quantity:1,weightGrams:Math.min(MAX_WEIGHT_GRAMS,(item.weightGrams??0)+grams)}:item);
        return current.length>=50?current:[...current,{productId,quantity:1,weightGrams:grams}];
      });
      return;
    }
    setItems(current => {
      if (
        current.some(
          item => item.productId === productId
        )
      ) {
        return current.map(item =>
          item.productId === productId
            ? {
                ...item,
                quantity: Math.min(
                  99,
                  item.quantity + 1
                ),
              }
            : item
        );
      }
      if (current.length >= 50) return current;
      return [
        ...current,
        { productId, quantity: 1 },
      ];
    });
  }
  function changeWeight(productId,grams) {
    if(updatingBasketPrices)return;
    setItems(current=>current.map(item=>item.productId===productId?{...item,quantity:1,weightGrams:grams}:item));
  }
  function change(productId, delta) {
    if (updatingBasketPrices) return;
    if (
      delta > 0 &&
      !usableProduct(productId)
    ) {
      return;
    }
    setItems(current =>
      current
        .map(item =>
          item.productId === productId
            ? {
                ...item,
                quantity: Math.min(
                  99,
                  item.quantity + delta
                ),
              }
            : item
        )
        .filter(item => item.quantity > 0)
    );
  }
  const basketSubtotal = useMemo(
    () => selectedBasketSubtotal(items, catalog, now),
    [items, catalog, now]
  );
  // Compare equivalent packages using the saved catalog.
  // This calculation does not start an Apify run.
  const realComparison = useMemo(() => {
    if (page !== 'compare' || !live || !ready || !items.length || busy || jobId) {
      return null;
    }
    try {
      if (items.some(item => !catalog.products.some(product => product.id === item.productId))) {
        return { error: 'Some saved products need updated prices. Search for those products before comparing.' };
      }
      return {
        result: compareBasket(
          items,
          catalog.products,
          getActiveStores(catalog),
          catalog.prices,
          { now, postalCode, observations: catalog.observations ?? [], searchCoverage: catalog.searchCoverage ?? [] }
        ),
      };
    } catch (error) {
      return { error: error.message };
    }
  }, [
    page,
    live,
    ready,
    items,
    catalog,
    now,
    postalCode,
    busy,
    jobId,
  ]);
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
            href="#/shop"
            aria-label="Affordable Basket home"
          >
            <span className="brand-icon">
              <ShoppingBasket size={23} />
            </span>
            <span>
              affordable
              <span className="brand-light">
                basket.
              </span>
            </span>
          </a>
          <nav aria-label="Main navigation">
            <a href="#/shop" aria-current={page === 'shop' ? 'page' : undefined}>Shop products</a>
            <a href="#/compare" aria-current={page === 'compare' ? 'page' : undefined}>Compare basket</a>
          </nav>
          <div className="ab-header-actions">
            <Suspense fallback={<span className="ab-screen-reader">Loading account controls</span>}><AccountMenu /></Suspense>
            <div className="ab-location-control" ref={locationControl}>
              <button
                ref={locationButton}
                type="button"
                className="ab-postal-trigger"
                disabled={busy || Boolean(jobId)}
                aria-expanded={locationOpen}
                aria-controls="postal-code-popover"
                aria-haspopup="dialog"
                aria-label={`Change postal code. Current location ${postalCode}`}
                onClick={() => {
                  setPostalInput(postalCode);
                  setPostalError('');
                  setLocationOpen(value => !value);
                }}
              >
                <MapPin size={18} aria-hidden="true" />
                <span>{postalCode}</span>
              </button>
              {locationOpen && (
                <div className="ab-postal-popover" id="postal-code-popover" role="dialog" aria-labelledby="postal-popup-title">
                  <div className="ab-popup-heading">
                    <h2 id="postal-popup-title">Where are you shopping?</h2>
                    <button type="button" className="ab-popup-close" aria-label="Close location editor" onClick={() => {setLocationOpen(false);locationButton.current?.focus();}}><X size={18} /></button>
                  </div>
                  <form onSubmit={applyLocation}>
                    <label htmlFor="postal-code">Postal code</label>
                    <input id="postal-code" autoFocus name="postalCode" autoComplete="postal-code" autoCapitalize="characters" spellCheck={false} maxLength={7}
                      value={postalInput} disabled={busy} aria-invalid={Boolean(postalError)} aria-describedby={postalError ? 'postal-error' : 'postal-popup-note'}
                      placeholder="V3S 0C3" onChange={event => {setPostalInput(event.target.value.toUpperCase());setPostalError('');}} />
                    {postalError && <p id="postal-error" className="ab-postal-error" role="alert">{postalError}</p>}
                    <p id="postal-popup-note">Your saved basket is kept separately for each postal code.</p>
                    <button type="submit" className="ab-postal-save" disabled={busy}>Save location</button>
                  </form>
                </div>
              )}
            </div>
            <a
              href="#/basket"
              className={`ab-nav-basket ${page === 'basket' ? 'ab-nav-basket-active' : ''}`}
              aria-label={`Open basket, ${itemCount} ${itemCount === 1 ? 'item' : 'items'}`}
              aria-current={page === 'basket' ? 'page' : undefined}
            >
              <span className="ab-nav-basket-icon">
                <ShoppingBasket size={25} aria-hidden="true" />
                {itemCount > 0 && <span className="ab-nav-basket-count" aria-hidden="true">{itemCount}</span>}
              </span>
            </a>
            <span className="ab-screen-reader" role="status" aria-live="polite" aria-atomic="true">
              {itemCount} {itemCount === 1 ? 'item' : 'items'} in your basket
            </span>
          </div>
        </div>
      </header>
      <main id="top" className="container">
        <div className="ab-page" hidden={page !== 'shop'}>
        <div className="intro">
          <div>
            <div className="eyebrow">
              THE SMARTER GROCERY LIST
            </div>
            <h1 id="shopping-heading" tabIndex={-1}>Find the better basket.</h1>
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
              <strong>Find your groceries</strong>
              <p>Search by product, brand or size.</p>
              <form onSubmit={submitSearch} className="ab-grocery-search">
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
                  aria-busy={busy}
                  disabled={
                    busy ||
                    !ready ||
                    searchTerm.trim().length < 2
                  }
                >
                  {busy ? <><SearchSpinner/>Searching…</> : 'Search'}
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
        <SearchProgress active={busy&&!paused} paused={paused} statuses={job?.storeStatuses??[]} readyRetailers={job?.readyRetailers??[]}/>
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        <div className="workspace ab-shop-workspace">
          <section
            id="shop"
            className="catalog"
            aria-label="Products"
          >
            <div className="section-heading">
              <div>
                <span className="kicker">
                  01 / SHOP
                </span>
                <h2>What’s on your list?</h2>
              </div>
              <span className="count">
                {filtered.length} products
              </span>
            </div>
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
                    ? Math.min(
                        ...offers.map(offer => offer.cents)
                      )
                    : null;
                  const retailer = stores.find(
                    store => store.id === offers[0]?.storeId
                  );
                  const usable =
                    !product.provisional && usableProduct(product.id);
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
                              Updated{' '}
                              {timestamp(product.fetchedAt)}
                            </small>
                            {product.provisional ? (
                              <small>Preview</small>
                            ) : !usable ? (
                              <small>
                                Price needs checking
                              </small>
                            ) : null}
                          </div>
                        )}
                        {isWeightProduct(product)&&<WeightControl grams={weights[product.id]??DEFAULT_WEIGHT_GRAMS} label={`Weight for ${product.name}`} disabled={updatingBasketPrices||!usable}
                          onValidityChange={valid=>setInvalidWeights(current=>({...current,[product.id]:!valid}))}
                          onChange={grams=>setWeights(current=>({...current,[product.id]:grams}))}/>}
                        <div className="product-bottom">
                          <div>
                            <span className="from">
                              {live
                                ? product.provisional
                                  ? 'preview price'
                                  : usable
                                    ? 'price'
                                    : min == null ? 'price unavailable' : 'last saved'
                                : 'from'}
                            </span>{' '}
                            <strong>{money(min)}</strong>
                            {offers[0]?.multibuy && <small>{offers[0].multibuy.label}</small>}
                            <small>
                              {live
                                ? isWeightProduct(product)?'per kg · estimated':'per package shown'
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
                            disabled={
                              updatingBasketPrices || !usable || atLimit || Boolean(invalidWeights[product.id])
                            }
                            onClick={() => add(product.id)}
                            aria-label={isWeightProduct(product)?`Add ${formatWeight(weights[product.id]??DEFAULT_WEIGHT_GRAMS)} of ${product.name} to basket`:`Add ${product.name} to basket`}
                          >
                            <Plus size={19} />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : busy&&!paused ? <SearchSkeletons/> : (
              <p className="empty">
                {preview
                  ? products.length
                    ? 'No products match these filters.'
                    : ''
                  : selectedSearch?.productIds.length === 0
                    ? 'No products found. Try a different name or size.'
                    : products.length
                      ? 'No products match this view. Try another filter.'
                      : 'Search for a product to get started.'}
              </p>
            )}
          </section>

        </div>
        </div>
        <section id="basket-page" className="ab-page ab-basket-page" hidden={page !== 'basket'}>
          <a className="ab-back-link" href="#/shop">← Continue shopping</a>
          <div className="section-heading"><div>
            <span className="kicker">YOUR SHOPPING LIST</span>
            <h1 id="basket-heading" tabIndex={-1}>Your basket</h1>
            <p>{itemCount} {itemCount === 1 ? 'item' : 'items'} · Shopping near {postalCode}</p>
          </div></div>
          <CloudBasketControls key={`${accountId??'guest'}:${postalCode}`} accountId={accountId} postalCode={postalCode} items={items} products={catalog?.products??[]} disabled={!ready||busy} onLoad={loadSavedBasket} onImportGuest={()=>setItems(restoredBasket(source,postalCode,null))} />
          {basketPriceStatus && <p role="status" aria-live="polite">{basketPriceStatus}</p>}
          {updatingBasketPrices && <button type="button" className="ab-more-alternatives" onClick={stopSavedBasketUpdates}>Stop price updates</button>}
          {items.length > 0 && (
          <aside
            className="basket ab-basket-editor"
            aria-label="Your basket"
          >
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
                    const product = productMap.get(
                      item.productId
                    );
                    const usable = usableProduct(
                      item.productId
                    );
                    return (
                      <div
                        className="basket-item"
                        key={item.productId}
                      >
                        <div className="ab-basket-photo">
                          <ProductImage src={product?.imageUrl} name={product?.name ?? 'Product image'} icon={product?.icon ?? '🛒'} />
                        </div>
                        <div className="basket-desc">
                          <strong>
                            {product?.name ??
                              'Unavailable product'}
                          </strong>
                          <small>
                            {product?.size}
                            {live && product &&
                              ` · ${product.storeName ?? product.brand}`}
                          </small>
                          <strong className="ab-basket-line-price">
                            {money(basketSubtotal.lines.find(line => line.productId === item.productId)?.subtotalCents)}
                          </strong>
                          {live && !usable && (
                            <small>
                              Price needs checking
                            </small>
                          )}
                        </div>
                        {item.weightGrams!==undefined?<WeightControl grams={item.weightGrams} label={`Weight for ${product?.name??'item'}`} disabled={updatingBasketPrices} onChange={grams=>changeWeight(item.productId,grams)}/>:<div className="quantity">
                          <button
                            disabled={updatingBasketPrices}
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
                              updatingBasketPrices ||
                              !usable ||
                              item.quantity >= 99
                            }
                            aria-label={`Add one ${product?.name ?? 'item'}`}
                            onClick={() =>
                              change(item.productId, 1)
                            }
                          >
                            <Plus size={13} />
                          </button>
                        </div>}
                        <button className="ab-remove-item" type="button" disabled={updatingBasketPrices}
                          aria-label={`Remove ${product?.name ?? 'item'} from basket`}
                          onClick={() => setItems(current => current.filter(entry => entry.productId !== item.productId))}>
                          <X size={18} aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
                <button
                  className="clear"
                  disabled={updatingBasketPrices}
                  onClick={() => setItems([])}
                >
                  <RotateCcw size={15} />
                  {' '}Clear basket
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
            <div className="ab-basket-subtotal" aria-live="polite" aria-atomic="true">
              <div><h2>{basketSubtotal.estimated?'Estimated subtotal':'Subtotal'}</h2><p>For the products and quantities you selected.</p></div>
              <strong>{basketSubtotal.complete ? money(basketSubtotal.subtotalCents) : 'Unavailable'}</strong>
            </div>
            {basketSubtotal.estimated&&<p className="ab-weight-estimate">Loose items are estimated from your chosen weight. The final price depends on the weight at checkout.</p>}
            {!basketSubtotal.complete && <p className="ab-subtotal-warning" role="status">Some selected prices need updating. Update or remove those items to see a complete subtotal.</p>}
            <a href="#/compare" className="compare-link ab-basket-compare-link">Compare prices <ArrowRight size={18} aria-hidden="true" /></a>
            <p className="saved-note">
              {accountId ? 'Your account’s list on this device' : 'Saved on this device only'}
            </p>
          </aside>
          )}

          {!items.length && <div className="result-empty ab-empty-comparison">
            <ShoppingBasket size={36} aria-hidden="true" /><h2>Your basket is empty</h2>
            <p>Add groceries to start your shopping list.</p><a className="ab-shopping-button" href="#/shop">Find groceries</a>
          </div>}
        </section>
        <section id="compare" className="results ab-page" hidden={page !== 'compare'}>
          <a className="ab-back-link" href="#/basket">← Back to basket</a>
          <div className="section-heading">
            <div>
              <span className="kicker">
                {live ? '02 / TOTALS' : '02 / COMPARE'}
              </span>
              <h1 id="comparison-heading" tabIndex={-1}>Compare prices</h1>
              <p>
                {live
                  ? 'See where your complete shopping list costs less.'
                  : 'Totals include every item and quantity in your sample basket.'}
              </p>
            </div>
          </div>
          {updatingBasketPrices && <p role="status">Updating your saved basket prices…</p>}
          {busy&&items.length>0&&!updatingBasketPrices&&<div className="ab-search-comparison-wait" role="status">{!paused&&<SearchSpinner/>}<div><strong>{paused?'Search paused':'Checking the remaining stores…'}</strong><p>You can keep editing your basket. We’ll compare prices when the search finishes.</p></div></div>}
          {live && !busy && !updatingBasketPrices && realComparison?.error && <p role="alert">{realComparison.error}</p>}
          {live && !busy && !updatingBasketPrices && items.length > 0 && realComparison?.result && <AlternativesComparison items={items} catalog={{...catalog, stores: getActiveStores(catalog)}} now={now} postalCode={postalCode} />}
          {!items.length && (
            <div className="result-empty ab-empty-comparison">
              <ShoppingBasket size={36} aria-hidden="true" />
              <h2>Your basket is empty</h2>
              <p>Add groceries to see which store costs less.</p>
              <a className="ab-shopping-button" href="#/shop">Find groceries</a>
            </div>
          )}
          <p className="source-note">
            <Info size={16} />
            {live
              ? 'Prices may change. Confirm the price with the store before shopping.'
              : 'Invented sample prices and store names for this prototype.'}
          </p>
        </section>
      </main>
      <footer>
        Affordable Basket · Prices in CAD
      </footer>
    </>
  );
}
export function BasketComparison({ comparison, busy }) {
  if (!comparison) return null;
  if (comparison.error) return <p role="status">{comparison.error}</p>;
  const result = comparison.result;
  const complete = result.stores.filter(store => store.complete)
    .sort((a, b) => a.totalCents - b.totalCents || a.name.localeCompare(b.name));
  const incomplete = result.stores.filter(store => !store.complete);
  const winners = complete.filter(store => result.bestSingleStoreIds.includes(store.storeId));
  const lowest = complete[0]?.totalCents ?? null;
  const chain = store => store.chainName === 'Real Canadian Superstore' ? 'Superstore' :
    (store.chainName ?? store.name.split(' · ')[0]);
  const winnerNames = winners.map(chain).join(' or ');
  function details(store) {
    return <details className="ab-item-details">
      <summary>View items ({store.lines.length})</summary>
      <ul>{store.lines.map(line => <li key={line.productId}>
        <span><strong>{line.name}</strong><small>{line.size} · {quantityText(line)}</small>{line.reasonText && <small className="ab-match-reason">{line.reasonText}</small>}</span>
        <b>{line.cents === null ? 'No confirmed price' : money(line.subtotalCents)}</b>
      </li>)}</ul>
    </details>;
  }
  return <div className="ab-comparison">
    <div className="ab-recommendation" role="status">
      <div><span className="ab-eyebrow">YOUR BEST OPTION</span>
        <h3>{lowest === null ? 'No complete store total yet' : `Shop at ${winnerNames}`}</h3>
        <p>{lowest === null ? 'Some items still need a confirmed price. Check the missing items below.' :
          winners.length > 1 ? 'These branches tie for the lowest complete basket total.' : 'The lowest confirmed total for your whole basket.'}</p>
      </div>
      {lowest !== null && <div className="ab-hero-price"><strong>{money(lowest)}</strong><span>whole basket</span></div>}
    </div>
    {busy && <p className="ab-muted" role="status">Showing saved prices while the search finishes.</p>}
    <div className="ab-store-options">
      {complete.map(store => {
        const best = result.bestSingleStoreIds.includes(store.storeId);
        const difference = store.totalCents - lowest;
        return <article className={`ab-store-option ${best ? 'ab-is-best' : ''}`} key={store.storeId}>
          <div className="ab-option-header"><div><h3>{chain(store)}</h3>
            <p>{store.branchName || store.name}</p>
            {store.address && <small>{store.address}</small>}
            {Number.isFinite(store.distanceKm) && <small>{store.distanceKm.toFixed(1)} km from searched area</small>}
          </div><span className={`ab-status ${best ? 'ab-status-best' : ''}`}>{best ? (winners.length > 1 ? 'Joint cheapest' : 'Cheapest') : `${money(difference)} more`}</span></div>
          <div className="ab-price-row"><strong>{money(store.totalCents)}</strong><span>All {store.lines.length} items matched</span></div>
          {details(store)}
        </article>;
      })}
    </div>
    {incomplete.length > 0 && <details className="ab-missing-stores">
      <summary>Missing items at {incomplete.length} {incomplete.length === 1 ? 'branch' : 'branches'}</summary>
      <p>A missing match does not mean the store is out of stock. No complete total is shown.</p>
      {incomplete.map(store => <article key={store.storeId}>
        <h4>{chain(store)} <span>· {store.branchName || store.name}</span></h4>
        <p>{store.lines.length - store.missing.length} of {store.lines.length} items matched</p>
        {details(store)}
      </article>)}
    </details>}
    {result.split.complete && (result.split.savingsCents > 0 || lowest === null) &&
      <div className="ab-split-option"><div className="ab-option-header"><div>
        <span className="ab-eyebrow">SHOP AT MULTIPLE STORES</span>
        <h3>{result.split.savingsCents > 0 ? `Save another ${money(result.split.savingsCents)}` : 'Your list is available across stores'}</h3>
        <p>{result.split.storeCount} {result.split.storeCount === 1 ? 'branch' : 'branches'} in this suggested plan. Travel costs are excluded.</p>
      </div><strong>{money(result.split.totalCents)}</strong></div>
      <details className="ab-item-details"><summary>See where to buy each item</summary>
        <ul>{result.split.lines.map(line => <li key={line.productId}>
          <span><strong>{line.name}</strong><small>{line.size} · {quantityText(line)}</small><small>{line.storeName}</small>
            {line.tiedStoreIds.length > 1 && <small>Also the same lowest price at another branch.</small>}</span>
          <b>{money(line.subtotalCents)}</b></li>)}</ul>
      </details></div>}
    {lowest !== null && result.split.complete && result.split.savingsCents === 0 &&
      <p className="ab-no-split"><Check size={18} aria-hidden="true" />Shopping at multiple stores won’t save more on this basket.</p>}
    <p className="ab-comparison-note">Based on current saved offers at the branches above. Taxes, fees and travel are excluded. Adding the same package twice counts as two requested quantities.</p>
  </div>;
}
