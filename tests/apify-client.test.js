import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fetchMilkPrices, milkRequest } from '../server/apify-client.js';
import { selectMilkOffer } from '../server/match-milk.js';

const fixture = JSON.parse(await readFile(new URL('../data/fixtures/apify-milk-2026-10-07.json', import.meta.url), 'utf8'));
const fakeToken = 'test-only-not-a-real-apify-token';
const jsonResponse = (body, status = 201) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

test('one authenticated, capped request returns data that works with the existing matcher', async () => {
  let calls = 0;
  const records = await fetchMilkPrices(fakeToken, async (url, options) => {
    calls++;
    assert.equal(url.origin, 'https://api.apify.com');
    assert.equal(url.pathname, '/v2/actors/sunny_eternity~canada-grocery-price-comparison/run-sync-get-dataset-items');
    assert.equal(url.searchParams.get('maxTotalChargeUsd'), '0.10');
    assert.equal(url.searchParams.get('timeout'), '120');
    assert.equal(url.searchParams.get('restartOnError'), 'false');
    assert.equal(url.searchParams.has('token'), false);
    assert.equal(options.headers.Authorization, `Bearer ${fakeToken}`);
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    const input = JSON.parse(options.body);
    assert.deepEqual(input.queries, ['2% milk 4 L']);
    assert.deepEqual(input.retailers, ['nofrills']);
    assert.deepEqual(input.locationIds, { nofrills: '3240' });
    assert.equal(input.maxResultsPerQueryPerRetailer, 3);
    assert.equal(input.minMatchConfidence, 'medium');
    assert.equal(input.includeSummaries, true);
    return jsonResponse(fixture);
  });
  assert.equal(calls, 1);
  assert.deepEqual(records, fixture);
  assert.equal(selectMilkOffer(records, milkRequest).selected.cents, 581);
});

test('missing or placeholder credentials fail before any request', async () => {
  let calls = 0;
  const fakeFetch = async () => { calls++; return jsonResponse(fixture); };
  for (const token of ['', '   ', 'paste_your_actual_token_here', 'contains spaces']) {
    await assert.rejects(fetchMilkPrices(token, fakeFetch), /\.env/);
  }
  assert.equal(calls, 0);
});

test('HTTP failures are not retried and response bodies cannot leak into errors', async () => {
  for (const status of [400, 401, 402, 403, 408, 429, 500]) {
    let calls = 0;
    await assert.rejects(fetchMilkPrices(fakeToken, async () => {
      calls++;
      return jsonResponse({ error: { message: `Do not print this: ${fakeToken}` } }, status);
    }), error => {
      assert.ok(error.message.includes(`HTTP ${status}`));
      assert.ok(!error.message.includes(fakeToken));
      return true;
    });
    assert.equal(calls, 1);
  }
});

test('an interrupted request directs the user to check the existing run without starting another', async () => {
  let calls = 0;
  await assert.rejects(fetchMilkPrices(fakeToken, async () => {
    calls++;
    throw new Error(`Network failure containing ${fakeToken}`);
  }), error => {
    assert.match(error.message, /Check Apify Runs/);
    assert.ok(!error.message.includes(fakeToken));
    return true;
  });
  assert.equal(calls, 1);
});

test('malformed responses are rejected instead of being treated as product data', async () => {
  await assert.rejects(fetchMilkPrices(fakeToken, async () => new Response('not JSON')), /read as JSON/);
  await assert.rejects(fetchMilkPrices(fakeToken, async () => jsonResponse({ data: fixture })), /array/);
  await assert.rejects(fetchMilkPrices(fakeToken, async () => jsonResponse([])), /metadata is missing/);
});

test('successful HTTP responses still fail when retailer status, warnings or charge limits are unsuitable', async () => {
  for (const patch of [
    { retailer_status: { nofrills: { status: 'failed' } } },
    { retailer_status: { nofrills: { status: 'no_results' } } },
    { warnings: ['Location fallback used'] },
    { warnings: null },
    { billing: { chargeLimitReached: true } },
  ]) {
    const records = fixture.map(row => row._type === 'run_meta' ? { ...row, ...patch } : row);
    await assert.rejects(fetchMilkPrices(fakeToken, async () => jsonResponse(records)));
  }
});
