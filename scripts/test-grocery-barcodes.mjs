// Separate test only. This does not change the website.
// Only the "start" command starts a paid Apify run.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const folder = path.resolve('.cache/barcode-test');
const token = process.env.APIFY_TOKEN?.trim();

const tests = {
  loblaws: {
    actor: 'yugenox~loblaws-grocery-scraper',
    input: {
      banners: ['nofrills', 'superstore'],
      search_terms: ['Heinz ketchup'],
      postal_code: 'V3S 0C3',
      all_products: false,
      include_details: true,
      group_variants: false,
      max_items_per_search: 20,
      max_items: 40,
    },
  },

  saveon: {
    actor: 'yugenox~save-on-foods-scraper',
    input: {
      banners: ['saveonfoods'],
      search_terms: ['Heinz ketchup'],
      postal_code: 'V3S 0C3',
      all_products: false,
      all_stores: false,
      include_details: false,
      sort: 'relevance',
      max_items_per_search: 20,
      max_items: 20,
    },
  },
};

async function request(endpoint, method = 'GET', input) {
  let response;

  try {
    response = await fetch(
      `https://api.apify.com/v2${endpoint}`,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: input ? JSON.stringify(input) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      }
    );
  } catch {
    throw new Error(
      method === 'POST'
        ? 'Could not confirm the start. Check Apify Runs before trying again; a paid run may already exist.'
        : 'Could not read progress. You can repeat the check command.'
    );
  }

  if (!response.ok) {
    throw new Error(
      `Apify returned HTTP ${response.status}. Check Apify Console.`
    );
  }

  try {
    return await response.json();
  } catch {
    throw new Error(
      'Unreadable response. Check Apify Runs before starting again.'
    );
  }
}

function validId(value) {
  if (
    typeof value !== 'string' ||
    !/^[A-Za-z0-9]+$/.test(value)
  ) {
    throw new Error('Invalid run or dataset ID.');
  }

  return value;
}

async function start(name) {
  const test = tests[name];

  if (!Object.hasOwn(tests, name)) {
    throw new Error('Choose loblaws or saveon.');
  }

  await mkdir(folder, { recursive: true });

  const jobFile = path.join(folder, `${name}-job.json`);

  // Write a marker before requesting a paid run.
  // This blocks accidental duplicate starts.
  try {
    await writeFile(
      jobFile,
      JSON.stringify({ state: 'START_REQUESTED' }),
      { flag: 'wx', mode: 0o600 }
    );
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(
        'This test was already requested. Use check instead. If the start failed, inspect Apify Runs first.'
      );
    }

    throw error;
  }

  const parameters = new URLSearchParams({
    maxTotalChargeUsd: '0.25',
    timeout: '300',
    restartOnError: 'false',
    waitForFinish: '0',
  });

  const result = await request(
    `/actors/${test.actor}/runs?${parameters}`,
    'POST',
    test.input
  );

  const run = result?.data;

  const job = {
    runId: validId(run?.id),
    datasetId: validId(run?.defaultDatasetId),
  };

  await writeFile(
    jobFile,
    JSON.stringify(job, null, 2),
    { mode: 0o600 }
  );

  console.log(`${name}: started. Run ID: ${job.runId}`);
  console.log('Use check to read progress. Do not repeat start.');
}

async function check(name) {
  if (!Object.hasOwn(tests, name)) {
    throw new Error('Choose loblaws or saveon.');
  }

  const jobFile = path.join(folder, `${name}-job.json`);
  let job;

  try {
    job = JSON.parse(await readFile(jobFile, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(`No ${name} test has been started.`);
    }

    throw error;
  }

  if (!job.runId) {
    throw new Error(
      'The start was not confirmed. Check Apify Console → Runs. Do not start another run yet.'
    );
  }

  const result = await request(
    `/actor-runs/${validId(job.runId)}`
  );

  const run = result?.data;

  if (
    run?.id !== job.runId ||
    run.defaultDatasetId !== job.datasetId
  ) {
    throw new Error('Run and dataset details do not agree.');
  }

  console.log(`${name}: ${run.status}`);

  const finished = [
    'SUCCEEDED',
    'FAILED',
    'TIMED-OUT',
    'ABORTED',
  ].includes(run.status);

  if (!finished) {
    console.log('Still running. Repeat this check command later.');
    return;
  }

  const records = [];
  let downloaded = false;

  for (let offset = 0; offset < 1000; offset += 100) {
    const rows = await request(
      `/datasets/${validId(job.datasetId)}/items` +
      `?format=json&clean=false&offset=${offset}&limit=100`
    );

    if (!Array.isArray(rows)) {
      throw new Error('Expected an array of product records.');
    }

    records.push(...rows);

    if (rows.length < 100) {
      downloaded = true;
      break;
    }
  }

  if (!downloaded) {
    throw new Error(
      'Unexpectedly large dataset. Inspect it in Apify Console.'
    );
  }

  const outputFile = path.join(folder, `${name}.json`);

  await writeFile(
    outputFile,
    JSON.stringify(
      {
        status: run.status,
        runId: job.runId,
        records,
      },
      null,
      2
    ),
    { mode: 0o600 }
  );

  console.log(`Saved ${records.length} records to:`);
  console.log(outputFile);

  if (run.status !== 'SUCCEEDED') {
    console.log(
      'The run did not succeed. These records may be incomplete.'
    );
  }
}

async function main() {
  if (
    !token ||
    /\s/.test(token) ||
    token === 'paste_your_actual_token_here'
  ) {
    throw new Error(
      'Your .env needs APIFY_TOKEN. Run the command from your project folder.'
    );
  }

  const [command, name] = process.argv.slice(2);

  if (command === 'start') {
    await start(name);
  } else if (command === 'check') {
    await check(name);
  } else {
    throw new Error(
      'Use start loblaws, start saveon, check loblaws, or check saveon.'
    );
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});