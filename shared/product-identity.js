// Shared product identity helpers.
// Safe to import in both the browser and server.

export function normalizeText(value) {
  return typeof value === 'string'
    ? value
        .normalize('NFKC')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ')
    : '';
}

export function normalizeName(value) {
  return normalizeText(value)
    .replace(/[®™]/g, '')
    .replace(/[^\p{L}\p{N}%]+/gu, ' ')
    .trim();
}

export function normalizeArea(value) {
  return normalizeText(value).replace(/\s/g, '');
}

// Keep multipacks separate from single packages.
export function normalizePackage(value) {
  const size = normalizeText(value)
    .replace(/\s/g, '')
    .replace(/×/g, 'x');

  const mass = size.match(
    /^(?:(\d+)x)?(\d+(?:\.\d+)?)(mg|g|kg|ml|l)$/
  );

  if (mass) {
    const count = Number(mass[1] ?? 1);
    const amount = Number(mass[2]);
    const unit = mass[3];

    const factors = {
      mg: 0.001,
      g: 1,
      kg: 1000,
      ml: 1,
      l: 1000,
    };

    const base = amount * factors[unit];

    if (
      !Number.isSafeInteger(count) ||
      count < 1 ||
      !Number.isFinite(base) ||
      base <= 0
    ) {
      return null;
    }

    const type = ['ml', 'l'].includes(unit)
      ? 'volume'
      : 'mass';

    return (
      `${type}:${count}:` +
      Number(base.toPrecision(12))
    );
  }

  const count = size.match(
    /^(\d+)(ea|each|ct|count|pack|pk|pcs|pieces|eggs)$/
  );

  if (
    count &&
    Number.isSafeInteger(Number(count[1])) &&
    Number(count[1]) > 0
  ) {
    return `count:${Number(count[1])}`;
  }

  const dozen = size.match(/^(\d+)dozen$/);

  if (
    dozen &&
    Number.isSafeInteger(Number(dozen[1]) * 12) &&
    Number(dozen[1]) > 0
  ) {
    return `count:${Number(dozen[1]) * 12}`;
  }

  return null;
}

// Validate the barcode check digit and normalize to 14 digits.
// This checks formatting, not the truth of the product listing.
export function normalizeGtin(value) {
  if (typeof value !== 'string') {
    return null;
  }

  const digits = value.trim();

  if (
    !/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits) ||
    /^0+$/.test(digits)
  ) {
    return null;
  }

  let sum = 0;

  for (
    let index = digits.length - 2, weight = 3;
    index >= 0;
    index--, weight = 4 - weight
  ) {
    sum += Number(digits[index]) * weight;
  }

  const expectedCheckDigit = (10 - (sum % 10)) % 10;

  if (
    expectedCheckDigit !== Number(digits.at(-1))
  ) {
    return null;
  }

  return digits.padStart(14, '0');
}

const BARCODE_FIELDS = [
  'gtin',
  'gtin8',
  'gtin12',
  'gtin13',
  'gtin14',
  'upc',
  'upc_code',
  'ean',
  'ean13',
];

export function readReportedBarcode(value) {
  // Never infer a barcode from a retailer product ID.
  const supplied =
    value.reportedBarcode !== undefined
      ? [value.reportedBarcode]
      : BARCODE_FIELDS
          .filter(
            key =>
              value[key] != null &&
              value[key] !== ''
          )
          .map(key => value[key]);

  if (
    value.barcodeStatus === 'invalid' ||
    value.barcodeStatus === 'conflicting'
  ) {
    return {
      reportedBarcode: null,
      barcodeStatus: value.barcodeStatus,
    };
  }

  let present = supplied.filter(
    item => item !== null && item !== ''
  );

  const gtin = normalizeGtin(value.gtin);

  const retailer = normalizeText(
    value.retailer ?? value.banner
  );

  // The tested Loblaws feed supplies an 11-digit UPC body.
  // Ignore it only when a valid GTIN confirms that exact body.
  if (
    gtin &&
    gtin.startsWith('00') &&
    ['nofrills', 'superstore'].includes(retailer)
  ) {
    present = present.filter(
      item =>
        !(
          typeof item === 'string' &&
          /^\d{11}$/.test(item) &&
          item === gtin.slice(2, -1)
        )
    );
  }

  if (!present.length) {
    return {
      reportedBarcode: null,
      barcodeStatus: 'missing',
    };
  }

  const normalized = present.map(normalizeGtin);

  if (normalized.some(item => !item)) {
    return {
      reportedBarcode: null,
      barcodeStatus: 'invalid',
    };
  }

  const unique = [...new Set(normalized)];

  if (unique.length !== 1) {
    return {
      reportedBarcode: null,
      barcodeStatus: 'conflicting',
    };
  }

  return {
    reportedBarcode: unique[0],
    barcodeStatus: 'reported',
  };
}

const CHAIN_NAMES = new Set([
  'no frills',
  'nofrills',
  'superstore',
  'real canadian superstore',
  'save on foods',
  'saveonfoods',
]);

export function readManufacturerBrand(value) {
  const fields = [
    'reportedManufacturerBrand',
    'manufacturerBrand',
    'manufacturer_brand',
    'brand_name',
    'brand',
  ];

  for (const key of fields) {
    if (
      typeof value[key] !== 'string' ||
      !value[key].trim()
    ) {
      continue;
    }

    const name = normalizeName(value[key]);

    if (name && !CHAIN_NAMES.has(name)) {
      return value[key].trim().slice(0, 160);
    }
  }

  return null;
}

export const RETAILER_HOSTS = Object.freeze({
  nofrills: [
    'nofrills.ca',
    'www.nofrills.ca',
  ],
  superstore: [
    'realcanadiansuperstore.ca',
    'www.realcanadiansuperstore.ca',
  ],
  saveonfoods: [
    'saveonfoods.com',
    'www.saveonfoods.com',
  ],
});

export function validSource(
  url,
  retailer,
  productId
) {
  if (
    typeof productId !== 'string' ||
    !/^[A-Za-z0-9_-]+$/.test(productId)
  ) {
    return false;
  }

  try {
    const source = new URL(url);

    if (
      source.protocol !== 'https:' ||
      source.username ||
      source.password ||
      !RETAILER_HOSTS[retailer]?.includes(
        source.hostname
      )
    ) {
      return false;
    }

    const pathname = decodeURIComponent(
      source.pathname
    ).replace(/\/$/, '');

    if (retailer === 'saveonfoods') {
      return (
        pathname.endsWith(
          `/product/id_${productId}`
        ) ||
        (
          pathname.includes('/product/') &&
          pathname.endsWith(`-id-${productId}`)
        )
      );
    }

    return pathname.endsWith(`/p/${productId}`);
  } catch {
    return false;
  }
}

export function safeEvidenceUrl(value) {
  try {
    const url = new URL(value);

    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}