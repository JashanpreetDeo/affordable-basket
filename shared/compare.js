// Shared by the browser and server.
// This file does not make API requests.

const MAX_AGE_MS = 24 * 60 * 60 * 1000;

const SHARED_CATALOG = new Set([
  'nofrills',
  'superstore',
]);

function normalizeText(value) {
  return typeof value === 'string'
    ? value
        .normalize('NFKC')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ')
    : '';
}

function normalizePackageSize(value) {
  const size = normalizeText(value).replace(/\s+/g, '');

  const match = size.match(
    /^(\d+(?:\.\d+)?)(ml|l|g|kg)$/
  );

  // Keep multipacks and unfamiliar formats separate.
  if (!match) return size;

  const amount = Number(match[1]);
  const unit = match[2];

  if (!Number.isFinite(amount) || amount <= 0) {
    return '';
  }

  const baseAmount =
    unit === 'l' || unit === 'kg'
      ? amount * 1000
      : amount;

  const baseUnit =
    unit === 'l'
      ? 'ml'
      : unit === 'kg'
        ? 'g'
        : unit;

  return `${Number(baseAmount.toFixed(6))}${baseUnit}`;
}

// Match packages only when the available evidence agrees.
// The product.brand field currently contains the store name,
// so it cannot be used as a manufacturer brand.
export function getComparisonKey(product) {
  const separateKey = JSON.stringify([
    'product',
    product.id,
  ]);

  const retailer = normalizeText(product.retailer);

  const productId =
    typeof product.retailerProductId === 'string'
      ? product.retailerProductId.trim()
      : '';

  const name = normalizeText(product.name);
  const size = normalizePackageSize(product.size);

  const postalCode = normalizeText(
    product.postalCode
  ).replace(/\s/g, '');

  if (
    !SHARED_CATALOG.has(retailer) ||
    !productId ||
    !name ||
    !size ||
    !postalCode
  ) {
    return separateKey;
  }

  try {
    const image = new URL(product.imageUrl);

    if (
      image.protocol !== 'https:' ||
      image.hostname !== 'digital.loblaws.ca' ||
      image.username ||
      image.password ||
      !image.pathname.startsWith(`/PCX/${productId}/`)
    ) {
      return separateKey;
    }

    return JSON.stringify([
      'shared-catalog-v1',
      postalCode,
      productId,
      name,
      size,
      image.origin + image.pathname,
    ]);
  } catch {
    return separateKey;
  }
}

export function validateBasket(items) {
  if (
    !Array.isArray(items) ||
    items.length < 1 ||
    items.length > 50
  ) {
    throw new Error('Add between 1 and 50 products.');
  }

  const seen = new Set();

  for (const item of items) {
    if (
      !item ||
      !Number.isSafeInteger(item.productId) ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 99 ||
      seen.has(item.productId)
    ) {
      throw new Error(
        'Each product needs a unique ID and a quantity from 1 to 99.'
      );
    }

    seen.add(item.productId);
  }

  return items;
}

export function compareBasket(
  items,
  products,
  stores,
  prices,
  {
    now = Date.now(),
    postalCode = null,
  } = {}
) {
  validateBasket(items);

  const productMap = new Map(
    products.map(product => [product.id, product])
  );

  const storeMap = new Map(
    stores.map(store => [store.id, store])
  );

  if (
    items.some(item => !productMap.has(item.productId))
  ) {
    throw new Error(
      'The basket contains an unknown product. Remove it or search for it again.'
    );
  }

  const isReal = products.some(
    product => product.retailer
  );

  const normalizeArea = value =>
    normalizeText(value).replace(/\s/g, '');

  const selectedAreas = new Set(
    items.map(item =>
      normalizeArea(
        productMap.get(item.productId).postalCode
      )
    )
  );

  if (
    isReal &&
    (
      selectedAreas.size !== 1 ||
      selectedAreas.has('') ||
      (
        postalCode &&
        !selectedAreas.has(normalizeArea(postalCode))
      )
    )
  ) {
    throw new Error(
      'The basket contains products from a different or unknown postal code.'
    );
  }

  const selectedArea = isReal
    ? [...selectedAreas][0]
    : null;

  const newestPrices = new Map();

  for (const price of prices) {
    const product = productMap.get(price.productId);

    if (
      !product ||
      !storeMap.has(price.storeId) ||
      !Number.isSafeInteger(price.cents) ||
      price.cents <= 0 ||
      product.provisional ||
      price.provisional
    ) {
      continue;
    }

    if (isReal) {
      const timestamp = Date.parse(price.updatedAt);

      if (
        product.storeId !== price.storeId ||
        normalizeArea(product.postalCode) !== selectedArea ||
        normalizeArea(price.postalCode) !== selectedArea ||
        !Number.isFinite(timestamp) ||
        now - timestamp > MAX_AGE_MS ||
        timestamp > now + 300000
      ) {
        continue;
      }
    }

    const key = `${price.productId}:${price.storeId}`;
    const previous = newestPrices.get(key);

    if (
      !previous ||
      Date.parse(price.updatedAt) >
        Date.parse(previous.updatedAt)
    ) {
      newestPrices.set(key, price);
    }
  }

  const offerGroups = new Map();

  for (const price of newestPrices.values()) {
    const product = productMap.get(price.productId);

    // Recompute from product evidence so older saved
    // catalogs can also work without another paid run.
    const key = getComparisonKey(product);

    if (!offerGroups.has(key)) {
      offerGroups.set(key, []);
    }

    offerGroups.get(key).push({
      ...price,
      matchedProductId: product.id,
      matchedName: product.name,
      size: product.size,
    });
  }

  function offersFor(item) {
    const product = productMap.get(item.productId);
    const key = getComparisonKey(product);

    return offerGroups.get(key) ?? [];
  }

  function createLine(item, offer) {
    const product = productMap.get(item.productId);

    const subtotalCents = offer
      ? offer.cents * item.quantity
      : null;

    if (
      subtotalCents !== null &&
      !Number.isSafeInteger(subtotalCents)
    ) {
      throw new Error('The basket total is too large.');
    }

    return {
      productId: item.productId,
      name: product.name,
      size: product.size,
      quantity: item.quantity,
      matchedProductId: offer?.matchedProductId ?? null,
      matchedName: offer?.matchedName ?? null,
      cents: offer?.cents ?? null,
      subtotalCents,
      source: offer?.source ?? null,
      updatedAt: offer?.updatedAt ?? null,
    };
  }

  function sumLines(lines) {
    const total = lines.reduce(
      (sum, line) => sum + (line.subtotalCents ?? 0),
      0
    );

    if (!Number.isSafeInteger(total)) {
      throw new Error('The basket total is too large.');
    }

    return total;
  }

  function sortOffers(a, b) {
    return (
      a.cents - b.cents ||
      a.storeId - b.storeId ||
      a.matchedProductId - b.matchedProductId
    );
  }

  const storeResults = stores.map(store => {
    const lines = items.map(item => {
      const offer = offersFor(item)
        .filter(candidate => candidate.storeId === store.id)
        .sort(sortOffers)[0];

      return createLine(item, offer);
    });

    const missing = lines
      .filter(line => line.cents === null)
      .map(
        line =>
          `${line.name} (${line.size ?? 'package'})`
      );

    const complete = missing.length === 0;
    const subtotalCents = sumLines(lines);

    return {
      storeId: store.id,
      name: store.name,
      complete,
      missing,
      lines,
      subtotalCents,

      // An incomplete subtotal is never a complete total.
      totalCents: complete ? subtotalCents : null,
    };
  });

  const completeStores = storeResults
    .filter(store => store.complete)
    .sort(
      (a, b) =>
        a.subtotalCents - b.subtotalCents ||
        a.name.localeCompare(b.name)
    );

  const best = completeStores[0] ?? null;

  const bestSingleStoreIds = best
    ? completeStores
        .filter(
          store =>
            store.subtotalCents === best.subtotalCents
        )
        .map(store => store.storeId)
    : [];

  const splitLines = items.map(item => {
    const offers = [...offersFor(item)].sort(sortOffers);
    const offer = offers[0];

    const tiedStoreIds = offer
      ? [
          ...new Set(
            offers
              .filter(
                candidate => candidate.cents === offer.cents
              )
              .map(candidate => candidate.storeId)
          ),
        ]
      : [];

    return {
      ...createLine(item, offer),
      storeId: offer?.storeId ?? null,
      storeName:
        storeMap.get(offer?.storeId)?.name ?? null,
      tiedStoreIds,
    };
  });

  const splitComplete = splitLines.every(
    line => line.cents !== null
  );

  const splitCents = splitComplete
    ? sumLines(splitLines)
    : null;

  return {
    stores: storeResults,
    bestSingleStoreId: best?.storeId ?? null,
    bestSingleStoreIds,
    tied: bestSingleStoreIds.length > 1,

    split: {
      complete: splitComplete,
      lines: splitLines,
      totalCents: splitCents,

      savingsCents:
        best && splitComplete
          ? best.subtotalCents - splitCents
          : null,

      storeCount: new Set(
        splitLines
          .filter(line => line.storeId !== null)
          .map(line => line.storeId)
      ).size,
    },
  };
}