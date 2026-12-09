// Overlay only results that the backend has independently saved and confirmed.
// A running provider's rows remain previews, even beside ready store products.
export function shoppingSearchView(catalog, job) {
  const preview=!job?.finished?job?.preview:null;
  if(!preview)return catalog;
  const ready=new Set(job.readyProductIds??[]);
  const confirmed=new Map((catalog?.products??[]).filter(p=>!p.provisional).map(p=>[p.id,p]));
  const promoted=new Set([...ready].filter(id=>confirmed.has(id)));
  return {...preview,
    products:preview.products.map(product=>promoted.has(product.id)?confirmed.get(product.id):product),
    prices:[...preview.prices.filter(price=>!promoted.has(price.productId)),
      ...(catalog?.prices??[]).filter(price=>promoted.has(price.productId))],
  };
}
