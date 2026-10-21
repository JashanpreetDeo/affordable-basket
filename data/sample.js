// Illustrative data only. These values are invented for development and demos.
export const stores = [
  { id: 1, name: 'Harbour Market', color: '#277b75' },
  { id: 2, name: 'Penny Pantry', color: '#f1a54a' },
  { id: 3, name: 'Northside Grocer', color: '#7484b4' },
];

export const products = [
  { id: 1, name: 'Whole milk', brand: 'Everyday', category: 'Dairy', size: '2 L', unit: 'L', units: 2, icon: '🥛' },
  { id: 2, name: 'Large eggs', brand: 'Farmhouse', category: 'Dairy', size: '12 count', unit: 'egg', units: 12, icon: '🥚' },
  { id: 3, name: 'Sourdough bread', brand: 'Oven Day', category: 'Bakery', size: '600 g', unit: 'kg', units: 0.6, icon: '🍞' },
  { id: 4, name: 'Bananas', brand: 'Fresh', category: 'Produce', size: '1 kg', unit: 'kg', units: 1, icon: '🍌' },
  { id: 5, name: 'Apples', brand: 'Fresh', category: 'Produce', size: '1 kg', unit: 'kg', units: 1, icon: '🍎' },
  { id: 6, name: 'Baby spinach', brand: 'Fresh', category: 'Produce', size: '142 g', unit: 'kg', units: 0.142, icon: '🥬' },
  { id: 7, name: 'White rice', brand: 'Pantry', category: 'Pantry', size: '2 kg', unit: 'kg', units: 2, icon: '🍚' },
  { id: 8, name: 'Pasta', brand: 'Pantry', category: 'Pantry', size: '500 g', unit: 'kg', units: 0.5, icon: '🍝' },
  { id: 9, name: 'Peanut butter', brand: 'Pantry', category: 'Pantry', size: '500 g', unit: 'kg', units: 0.5, icon: '🥜' },
  { id: 10, name: 'Coffee', brand: 'Morning', category: 'Pantry', size: '340 g', unit: 'kg', units: 0.34, icon: '☕' },
  { id: 11, name: 'Tomatoes', brand: 'Fresh', category: 'Produce', size: '1 kg', unit: 'kg', units: 1, icon: '🍅' },
  { id: 12, name: 'Greek yogurt', brand: 'Everyday', category: 'Dairy', size: '750 g', unit: 'kg', units: 0.75, icon: '🥣' },
];

// Each price is for the exact package above; absent entries mean unavailable.
export const prices = [
  [1, 1, 549], [1, 2, 529], [1, 3, 579],
  [2, 1, 449], [2, 2, 499], [2, 3, 479],
  [3, 1, 399], [3, 2, 429], [3, 3, 379],
  [4, 1, 199], [4, 2, 189], [4, 3, 219],
  [5, 1, 449], [5, 2, 399], [5, 3, 469],
  [6, 1, 399], [6, 2, 449],
  [7, 1, 699], [7, 2, 649], [7, 3, 729],
  [8, 1, 199], [8, 2, 229], [8, 3, 189],
  [9, 1, 499], [9, 2, 459], [9, 3, 529],
  [10, 1, 899], [10, 2, 949], [10, 3, 829],
  [11, 1, 349], [11, 2, 329], [11, 3, 369],
  [12, 1, 599], [12, 2, 569], [12, 3, 629],
].map(([productId, storeId, cents]) => ({ productId, storeId, cents, source: 'Illustrative sample', updatedAt: '2026-10-02', match: 'Exact package' }));
