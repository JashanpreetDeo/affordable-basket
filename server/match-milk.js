// First Apify lesson: review plain milk sold as one package.
// This checks type and volume. It does not verify brand or current prices.

export function volumeInMillilitres(size) {
  if (typeof size !== 'string') return null;
  // Accept a single volume such as "4l", "4 L", or "4000 ml".
  // Multipacks and missing/ambiguous units need a separate review rule.
  const match = size.trim().match(/^(\d+(?:\.\d+)?)\s*(ml|l|litres?|liters?)$/i);
  if (!match) return null;
  const millilitres = Number(match[1]) * (match[2].toLowerCase() === 'ml' ? 1 : 1000);
  return Number.isSafeInteger(millilitres) && millilitres > 0 ? millilitres : null;
}

function plainMilkPercentage(name) {
  if (typeof name !== 'string') return null;
  // Deliberately narrow: unfamiliar names and variants stay for review.
  const match = name.trim().match(/^(?:(\d+(?:\.\d+)?)\s*%\s+(?:regular\s+)?milk|milk\s+(\d+(?:\.\d+)?)\s*%)$/i);
  return match ? Number(match[1] ?? match[2]) : null;
}

export function selectMilkOffer(records, request) {
  if (!Array.isArray(records)) throw new TypeError('The export must be an array.');
  if (!request || !['query', 'retailer', 'storeId'].every(key => typeof request[key] === 'string' && request[key].trim())
      || !Number.isSafeInteger(request.volumeMl) || request.volumeMl <= 0
      || !Number.isFinite(request.fatPercent) || request.fatPercent < 0 || request.fatPercent > 100) {
    throw new TypeError('Specify the query, retailer, storeId, volumeMl, and fatPercent.');
  }

  // Summary rows are not products. Also keep other queries/stores separate.
  const candidates = records.filter(row => row?._type === 'comparison'
    && row.query === request.query && row.retailer === request.retailer
    && String(row.store_id) === request.storeId);
  const accepted = [];
  const rejected = [];

  for (const row of candidates) {
    const reasons = [];
    const volumeMl = volumeInMillilitres(row.package_size);
    if (volumeMl !== request.volumeMl) reasons.push(`Package must be ${request.volumeMl} ml; received ${row.package_size ?? 'no size'}.`);
    if (plainMilkPercentage(row.matched_product) !== request.fatPercent) reasons.push('Milk type or percentage needs review.');
    if (!['medium', 'high'].includes(row.match_confidence)) reasons.push('Provider confidence is below medium or missing.');
    if (row.availability !== 'in_stock') reasons.push('Product is not reported in stock.');
    if (row.currency !== 'CAD') reasons.push('Price must be in CAD.');
    if (row.selling_type !== 'by_unit') reasons.push('A price for one package is required.');
    if (row.is_on_sale !== false || row.sale_price != null || row.multi_buy_deal != null || row.pc_optimum_offer != null) {
      reasons.push('Promotional pricing needs a separate review rule.');
    }
    if (!Array.isArray(row.mismatch_reasons) || row.mismatch_reasons.length > 0) reasons.push('Provider mismatch details need review.');

    const cents = Math.round(row.price * 100);
    if (typeof row.price !== 'number' || !Number.isFinite(row.price) || row.price <= 0
        || !Number.isSafeInteger(cents) || Math.abs(row.price * 100 - cents) > 0.000001) {
      reasons.push('Package price must be a positive amount with at most two decimal places.');
    }

    if (reasons.length) rejected.push({ product: row, reasons });
    else accepted.push({ ...row, cents, volumeMl, matchReview: 'Plain milk type and volume checked; brand not verified.' });
  }

  // Compare package prices only after checking that packages meet the request.
  accepted.sort((a, b) => a.cents - b.cents);
  return {
    selected: accepted[0] ?? null,
    accepted,
    rejected,
    ignoredRecords: records.length - candidates.length,
  };
}
