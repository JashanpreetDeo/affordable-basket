// Converts the new Actors' results into the format
// our existing grocery catalog understands.
// This file does not start any paid runs.

export function adaptActorResults(providers, query) {
  const records = [];
  const retailerStatus = {};
  const warnings = [];

  for (const provider of providers) {
    const acceptedRetailers =
      provider.key === 'loblaws'
        ? ['nofrills', 'superstore']
        : ['saveonfoods'];

    const successful =
      provider.status === 'SUCCEEDED';

    for (const retailer of acceptedRetailers) {
      retailerStatus[retailer] = {
        status: successful ? 'success' : 'loading',
      };

      if (provider.finished && !successful) {
        retailerStatus[retailer].status = 'failed';
      }
    }

    if (provider.finished && !successful) {
      warnings.push(
        `${provider.key}: ${provider.status}. ` +
        'Its prices were not saved.'
      );

      continue;
    }

    for (const row of provider.records ?? []) {
      if (
        !row ||
        !acceptedRetailers.includes(row.banner)
      ) {
        continue;
      }

      // Conditional prices need separate calculation rules.
      // Ordinary points rewards are not deducted from prices.
      const conditionalOffer =
        row.has_loyalty_discount === true ||
        row.member_price != null ||
        row.multi_buy_deal != null ||
        (
          row.pc_optimum_offer != null &&
          row.pc_optimum_offer !== 'PC Optimum Points'
        ) ||
        (
          row.deal_type != null &&
          row.deal_type !== ''
        ) ||
        (
          Array.isArray(row.promotions) &&
          row.promotions.length > 0
        );

      if (conditionalOffer) {
        continue;
      }

      const onSale = row.is_on_sale === true;

      const inStock =
        String(row.stock_status).toLowerCase() ===
          'in_stock' &&
        row.is_available !== false &&
        row.is_shoppable !== false;

      records.push({
        ...row,

        _type: 'comparison',

        // Preserve rewards separately from the cash price.
        pointsOffer: row.pc_optimum_offer ?? null,
        pc_optimum_offer: null,

        retailer: row.banner,
        store_id: row.location_id ?? row.location,
        store: row.location_name ?? '',

        matched_product: row.name,
        query: row.search_term ?? query,
        source_url: row.product_url,

        currency: 'CAD',

        availability: inStock
          ? 'in_stock'
          : 'unavailable',

        // These Actors put the current selling price
        // in "price", including when it is on sale.
        sale_price: onSale ? row.price : null,
        was_price: row.was_price ?? null,

        // Loblaws' supplied export has no item timestamp.
        // Use the run start as a conservative age bound.
        // Never replace it with the current polling time.
        scraped_at:
          row.scraped_at ?? provider.startedAt,
      });
    }
  }

  records.push({
    _type: 'run_meta',
    retailer_status: retailerStatus,
    warnings,
  });

  return records;
}