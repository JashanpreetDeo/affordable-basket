// Validates reviewed evidence before you deploy a mapping/brand alias change.
import { reviewedProductMatches } from '../shared/reviewed-product-matches.js';
import { reviewedBrandAliases } from '../shared/reviewed-brand-aliases.js';
import { validateReviewedMatches } from '../shared/product-matching.js';
import { createBrandNormalizer } from '../shared/product-identity.js';
validateReviewedMatches(reviewedProductMatches);
createBrandNormalizer(reviewedBrandAliases);
console.log('Reviewed mappings and brand aliases passed structural/evidence checks. Human source verification is still required.');
