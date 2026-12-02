// Local review only. This script does not import the Apify client or make HTTP calls.
import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { reviewedProductMatches } from '../shared/reviewed-product-matches.js';
import { validateReviewedMatch } from '../shared/match-review.js';
import { productsForReview, suggestProductMatches } from '../shared/match-candidates.js';

export async function runReview(args, { registryFile = fileURLToPath(new URL('../shared/reviewed-product-matches.js', import.meta.url)), existing = reviewedProductMatches } = {}) {
  const [command, input, ...flags] = args;
  const option = key => {
    const index = flags.indexOf(key);
    if (index < 0) return undefined;
    if (!flags[index + 1] || flags[index + 1].startsWith('--')) throw new Error(`Provide a value for ${key}.`);
    return flags[index + 1];
  };
  if (command === 'check') {
    const checked = [];
    for (const entry of existing) checked.push(validateReviewedMatch(entry, checked));
    return `Checked ${checked.length} reviewed product mapping(s).`;
  }
  if (!['suggest', 'approve'].includes(command) || !input) {
    throw new Error('Use: node scripts/review-product-matches.mjs suggest <catalog-or-export.json> --postal-code "V3S 0C3" --output candidates.json\nOr: node scripts/review-product-matches.mjs approve <reviewed-match.json>\nOr: node scripts/review-product-matches.mjs check');
  }
  const data = JSON.parse(await readFile(resolve(input), 'utf8'));
  if (command === 'suggest') {
    const products = productsForReview(data, option('--postal-code'));
    const report = { productsChecked: products.length, ...suggestProductMatches(products) };
    const output = option('--output');
    if (!output) return JSON.stringify(report, null, 2);
    // Don't overwrite an earlier review or the input file accidentally.
    await writeFile(resolve(output), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    return `Saved ${report.candidates.length} suggestions to ${output}. No matches have been approved.`;
  }
  const entry = validateReviewedMatch(data, existing);
  const contents = '// Reviewed identity evidence only. No prices or availability are stored here.\n' +
    'export const reviewedProductMatches = ' + JSON.stringify([...existing, entry], null, 2) + ';\n';
  const temporary = `${registryFile}.tmp`;
  try {
    await writeFile(temporary, contents, { flag: 'wx' });
    await rename(temporary, registryFile);
  } catch (error) {
    if (error.code !== 'EEXIST') await unlink(temporary).catch(() => {});
    throw error;
  }
  return `Added ${entry.id}. Restart the API and reload the page. Price dates and saved prices were not changed.`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runReview(process.argv.slice(2)).then(message => console.log(message)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
