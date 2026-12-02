import {
  normalizeGtin, normalizePackage, normalizeName, readManufacturerBrand,
  validSource, safeEvidenceUrl, RETAILER_HOSTS,
} from './product-identity.js';

// This checks completeness and conflicts. The reviewer must actually inspect the evidence.
export function validateReviewedMatch(entry, existing = []) {
  const fail = message => { throw new Error(`Match review: ${message}`); };
  if (!entry || entry.reviewed !== true) fail('mark reviewed true only after checking the source pages.');
  if (typeof entry.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id)) fail('use a descriptive lowercase ID.');
  if (existing.some(item => item.id === entry.id)) fail('this match ID already exists.');
  if (typeof entry.reviewedBy !== 'string' || !entry.reviewedBy.trim()) fail('name the reviewer.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.reviewedAt ?? '') ||
      !Number.isFinite(Date.parse(entry.reviewedAt)) ||
      new Date(entry.reviewedAt).toISOString().slice(0, 10) !== entry.reviewedAt ||
      entry.reviewedAt > new Date().toISOString().slice(0, 10)) fail('use a valid review date, not a future date.');
  if (!readManufacturerBrand({ manufacturerBrand: entry.manufacturerBrand })) fail('enter the manufacturer brand, not a store name.');
  if (!normalizeName(entry.name) || !normalizePackage(entry.packageSize)) fail('enter a product name and a supported package size.');
  const validNames = names => Array.isArray(names) && names.length > 0 && names.every(name => normalizeName(name));
  if (!validNames(entry.names)) fail('list the checked product names.');
  if (typeof entry.notes !== 'string' || entry.notes.trim().length < 20) fail('explain how brand, variety and package were verified.');
  if (!Array.isArray(entry.members) || new Set(entry.members.map(member => member?.retailer)).size < 2) fail('include at least two retailers.');
  const members = new Set(existing.flatMap(item => item.members.map(member => `${member.retailer}:${member.productId}`)));
  for (const member of entry.members) {
    if (!member || !Object.hasOwn(RETAILER_HOSTS, member.retailer) ||
        !validSource(member.sourceUrl, member.retailer, member.productId)) fail('each member needs its retailer, exact ID and matching retailer product URL.');
    if (!validNames(member.names)) fail('each member needs its exact checked listing names.');
    const key = `${member.retailer}:${member.productId}`;
    if (members.has(key)) fail(`duplicate or conflicting product mapping: ${key}.`);
    members.add(key);
  }
  if (!Array.isArray(entry.barcodes)) fail('barcodes must be an array; leave it empty if unknown.');
  const barcodes = new Set(existing.flatMap(item => item.barcodes.map(barcode => normalizeGtin(barcode.value))));
  for (const barcode of entry.barcodes) {
    const value = normalizeGtin(barcode?.value);
    if (!value || !safeEvidenceUrl(barcode.sourceUrl) ||
        typeof barcode.notes !== 'string' || barcode.notes.trim().length < 20) fail('a barcode needs a valid check digit and written source evidence for this exact package.');
    if (barcodes.has(value)) fail('a barcode already belongs to a reviewed product.');
    barcodes.add(value);
  }
  return entry;
}
