// Select branches from the most recent search, rather than every cached run.
export function getActiveStores(catalog) {
  const stores = catalog?.stores ?? [];
  let ids = Array.isArray(catalog?.activeStoreIds) ? catalog.activeStoreIds : null;
  const statuses = catalog?.lastSearch?.storeStatuses;
  if (ids === null && Array.isArray(statuses) && statuses.some(s => Array.isArray(s.storeIds))) {
    ids = statuses.flatMap(s => s.storeIds ?? []);
  }
  if (ids === null && Array.isArray(catalog?.lastSearch?.productIds)) {
    const products = new Set(catalog.lastSearch.productIds);
    ids = (catalog.products ?? []).filter(p => products.has(p.id)).map(p => p.storeId);
  }
  if (ids === null) return stores.filter(store => store.active !== false);
  const selected = new Set(ids);
  return stores.filter(store => selected.has(store.id));
}
