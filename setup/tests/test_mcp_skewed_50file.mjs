// Disposable skewed-corpus acceptance probe through the packaged MCP server.
// This proves fixture indexing, metadata-only taxonomy proposals, keyword search,
// health, and abstention mechanics; it is not evidence of personal-corpus recall.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
process.env.DATABRAIN_TEST_NO_AUTO_LABELS = '1';   // this test walks the manual labelling steps; test_mcp_auto_labels.mjs covers the automatic finish

const [engine] = process.argv.slice(2);
assert(engine, 'usage: test_mcp_skewed_50file.mjs PACKAGED_ENGINE_DIRECTORY');
const launcher = process.env.DATABRAIN_TEST_LAUNCHER;
const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'databrain-skewed-50-')));
const home = path.join(temp, 'home');
const desktop = path.join(home, 'Desktop');
const dataHome = process.env.DATABRAIN_TEST_CLIENT === 'chatgpt' && !process.env.DATABRAIN_TEST_LAUNCHER ? path.join(home, 'DataBrain') : path.join(desktop, 'DataBrain');   // ChatGPT keeps the brain in ~/DataBrain
const corpus = path.join(temp, 'synthetic-approved-sources');
const selectionFile = path.join(temp, 'selection.txt');
const categories = [
  ['projects', 20], ['research', 12], ['operations', 8],
  ['finance', 2], ['health', 2], ['learning', 2], ['travel', 1],
  ['writing', 1], ['people', 1], ['products', 1],
];
assert.equal(categories.length, 10);
assert.equal(categories.reduce((sum, [, count]) => sum + count, 0), 50);
assert.deepEqual(categories.slice(0, 3).map(([, count]) => count), [20, 12, 8]);

await fs.mkdir(desktop, { recursive: true });
await fs.mkdir(corpus);
const canonicalCorpus = await fs.realpath(corpus);
const expected = [];
let sequence = 0;
for (const [category, count] of categories) {
  const folder = path.join(canonicalCorpus, category);
  await fs.mkdir(folder);
  for (let offset = 1; offset <= count; offset += 1) {
    sequence += 1;
    const filename = `${category}-${String(offset).padStart(2, '0')}.md`;
    const target = path.join(folder, filename);
    const keyword = `selectedkw${sequence}`;
    const anchor = `corpusanchor${sequence}`;
    const bodySentinel = `BODY_SENTINEL_${sequence}_MUST_NOT_APPEAR_IN_PROPOSAL`;
    await fs.writeFile(target, [
      '---',
      `tags: [${keyword}, synthetic-${category}]`,
      '---',
      `# ${category} synthetic record ${sequence}`,
      '',
      `This disposable ${category} record carries ${keyword} and ${anchor}. ${bodySentinel}`,
      '',
    ].join('\n'));
    expected.push({ category, path: target, keyword, anchor, bodySentinel });
  }
}
assert.equal(expected.length, 50);

// ChatGPT host: no destination chooser and no settings list; the folder is named in the chat and the brain lives in ~/DataBrain (server.mjs lines 1948-1960).
const chatgpt = process.env.DATABRAIN_TEST_CLIENT === 'chatgpt' && !launcher;
const server = spawn(launcher || process.execPath,
  launcher ? [] : [path.join(engine, 'setup/mcp/server.mjs'), ...(chatgpt ? ['--databrain-client', 'chatgpt'] : [])], {
  env: {
    ...process.env,
    HOME: home,
    DATABRAIN_TEST_PRIVACY_CONSENT: 'yes',
    DATABRAIN_ENGINE_DIR: engine,
    ...(chatgpt ? {} : { DATABRAIN_TEST_HOME: dataHome, DATABRAIN_TEST_SELECTION_FILE: selectionFile }),   // the chooser hooks do not exist on ChatGPT
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});
const replies = new Map();
let stderr = '';
server.stderr.setEncoding('utf8');
server.stderr.on('data', chunk => { stderr += chunk; });
readline.createInterface({ input: server.stdout }).on('line', line => {
  const message = JSON.parse(line);
  if (message.id !== undefined) replies.get(message.id)?.(message);
});
let requestId = 0;
function request(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++requestId;
    const timer = setTimeout(() => {
      replies.delete(id);
      reject(new Error(`Timed out waiting for ${method}; server stderr: ${stderr}`));
    }, 30000);
    replies.set(id, message => {
      clearTimeout(timer);
      replies.delete(id);
      if (message.error) reject(new Error(`${method}: ${message.error.message}`));
      else resolve(message.result);
    });
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}
async function call(name, args = {}) {
  const result = await request('tools/call', { name, arguments: args });
  const text = result?.content?.find(block => block.type === 'text')?.text ?? '';
  assert(!result?.isError, `${name} failed: ${text}`);
  assert(!text.startsWith('DataBrain: '), `${name} failed: ${text}`);
  return text;
}
async function waitForStatus(predicate, description) {
  let lastStatus = '';
  for (let i = 0; i < 600; i += 1) {
    lastStatus = await call('databrain_setup_status');
    if (predicate(lastStatus)) return lastStatus;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${description}; last status: ${lastStatus}`);
}

try {
  await request('initialize', {
    protocolVersion: '2025-03-26', capabilities: {},
    clientInfo: { name: 'disposable-skewed-corpus-fixture', version: '1' },
  });
  server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');

  if (chatgpt) {
    await call('databrain_setup_start', { folders: [canonicalCorpus] });
    await call('databrain_setup_start', { folders: [canonicalCorpus], confirmed: true });
  } else if (launcher) {
    await fs.writeFile(selectionFile, JSON.stringify({
      selections: { sources: [canonicalCorpus], 'destination-parent': [desktop] },
      approved: true,
    }));
    await call('databrain_setup_start');
  } else {
    await fs.writeFile(selectionFile, `${desktop}\n`);
    await call('databrain_setup_start');
    await waitForStatus(status => status.includes('Stage: destination ready.'), 'disposable destination approval');
    await fs.writeFile(selectionFile, `${canonicalCorpus}\n`);
    await call('databrain_select_sources');
    await waitForStatus(status => status.includes('Stage: sources selected.'), 'disposable source selection');
    await call('databrain_setup_run');
  }
  // The privacy screen may hold fixture names that look private; the user here says all of them are fine.
  const afterScan = await waitForStatus(status => status.startsWith('SETUP PAUSED FOR PRIVACY REVIEW') || status.includes('Stage: taxonomy pending.'), 'privacy scan or indexing');
  if (afterScan.startsWith('SETUP PAUSED FOR PRIVACY REVIEW')) {
    // part 22: the chat says one sentence; the user keeps files by marking "keep: yes" in the local review file, then says they reviewed it
    const said = await call('databrain_privacy', { action: 'list' });
    assert(said.includes('Those files are private and cannot be accessed for privacy reasons.') && !/\d+ file/.test(said), `the chat gets only the one sentence:\n${said}`);
    const reviewPath = path.join(dataHome, 'Private files review.txt');
    const review = await fs.readFile(reviewPath, 'utf8');
    const heldLines = review.split('\n').filter(line => /^\d+\. .*keep: no/.test(line));
    console.log(`privacy screen held ${heldLines.length} fixture file(s)`);
    await fs.writeFile(reviewPath, review.split('\n').map(line => /^\d+\. .*keep: no/.test(line) ? line.replace('keep: no', 'keep: yes') : line).join('\n'));
    await call('databrain_privacy', { action: 'decide' });
  }
  const indexedStatus = await waitForStatus(status =>
    status.includes('Stage: taxonomy pending.') && status.includes('Indexed rows: 50.') &&
      (launcher ? /initial setup permissions: complete/.test(status) : /initial indexing: complete/.test(status)),
    'all 50 files indexed');
  assert.match(indexedStatus, /Indexed rows: 50\./, indexedStatus);
  assert.match(indexedStatus, /File inventory: 50 indexed, 0 eligible missing from index, 0 unsupported; unreadable 0, cloud placeholders 0, empty 0, traversal errors 0\./, indexedStatus);

  const health = await call('databrain_health');
  assert.match(health, /Index records: 50; missing 0; unsafe 0; outside approved roots 0\./, health);
  assert.match(health, /File inventory: 50 indexed; 0 eligible missing; 0 unsupported; unreadable 0; placeholders 0; empty 0; traversal errors 0\./, health);
  assert.match(health, /Source freshness: current\./, health);
  assert.match(health, /Ranked search database: 50 source files; 50 FTS section rows; quick_check ok\./, health);

  const proposals = await call('databrain_taxonomy_candidates');
  for (const row of categories) {
    const [name, count] = row;
    assert.match(proposals, new RegExp(`synthetic-approved-sources \\/ ${name}\\t${count} files\\t`), `missing proposal for ${name}=${count}\n${proposals}`);
  }
  assert.equal((proposals.match(/ files\t/g) || []).length, 10, `expected exactly 10 proposed categories\n${proposals}`);
  assert(!proposals.includes('BODY_SENTINEL_'), 'taxonomy candidates must never expose source body text');

  const idsByFolder = new Map();
  for (const line of proposals.split('\n').slice(1)) {
    const match = line.match(/^(folder-[a-f0-9]+)\tsynthetic-approved-sources \/ ([a-z-]+)\t(\d+) files\t/);
    assert(match, `unexpected taxonomy proposal row: ${line}`);
    idsByFolder.set(match[2], match[1]);
  }
  assert.equal(idsByFolder.size, 10);
  const assignments = categories.map(([category]) => ({
    folder_id: idsByFolder.get(category), categories: [category],
  }));
  assert(assignments.every(assignment => assignment.folder_id), 'each category needs its actual MCP proposal ID');
  await call('databrain_apply_taxonomy', { assignments });
  // Applying categories completes the automatic relationship report in the same job.
  const relationshipStatus = await waitForStatus(status =>
    status.includes('Stage: verification pending.') && /taxonomy application: complete/.test(status),
  'category application and relationship report');
  assert(relationshipStatus.includes('Stage: verification pending.'));
  assert.match(relationshipStatus, /Relationship report saved for 50 indexed rows/);

  const indexText = await fs.readFile(path.join(dataHome, 'moc', 'index.tsv'), 'utf8');
  const indexedRows = indexText.split('\n').filter(line => line && !line.startsWith('#')).map(line => line.split('\t'));
  assert.equal(indexedRows.length, 50);
  const counts = new Map();
  for (const row of indexedRows) {
    const category = row[2];
    counts.set(category, (counts.get(category) || 0) + 1);
    assert(row[3].split(',').some(keyword => keyword.startsWith('selectedkw')),
      `missing explicitly selected keyword in index row: ${row.join('\t')}`);
  }
  for (const [category, count] of categories) assert.equal(counts.get(category), count, `${category} category count`);
  assert.equal(counts.size, 10, 'confirmed index must retain exactly 10 categories');

  let misses = 0;
  const missDetails = [];
  for (const file of expected) {
    const result = await call('databrain_search', { query: file.keyword, limit: 8 });
    if (!result.split('\n').some(line => line.includes(file.path))) {
      misses += 1;
      missDetails.push(`${file.category}/${path.basename(file.path)} via ${file.keyword}`);
    }
  }
  assert.equal(misses, 0, `selected-keyword retrieval misses ${misses}/50: ${missDetails.join('; ')}`);

  const absent = await call('databrain_search', { query: 'syntheticabsentquery nofixturematch', limit: 8 });
  assert.match(absent, /no matches|no content words/i, `absent synthetic query should return no hits: ${absent}`);
  const postHealth = await call('databrain_health');
  assert.match(postHealth, /Ranked search database: 50 source files; 50 FTS section rows; quick_check ok\./, postHealth);
  const installAudit = await call('databrain_verify_install');
  assert.match(installAudit, /Installed DataBrain audit: PARTIAL — inspect failed or blocked checks below\./, installAudit);
  // ChatGPT host: this test runs the Claude package layout, which has no ChatGPT version file, so the package-identity line and its repository
  // line are not checked here; the ChatGPT payload's identity and digest are covered by test_chatgpt_installer.mjs.
  if (!chatgpt) {
  assert.match(installAudit, launcher
    ? /(PASS|PARTIAL): Package identity — DataBrain Codex \d+\.\d+\.\d+ \(darwin-(?:arm64|x64)\); .*app payload and source digest match/
    : /(PASS|PARTIAL): Package identity — DataBrain \d+\.\d+\.\d+; packaged files match their embedded digest/);
  assert.match(installAudit, /https:\/\/github\.com\/MelchiorLaTour\/data-brain\.git @ [0-9a-f]{12}/);
  }
  assert.match(installAudit, /PASS: Selected-source health/);
  assert.match(installAudit, /(PASS|FAIL|BLOCKED): GitHub release match/);
  assert.match(installAudit, /PASS: Setup contract/);
  assert.match(installAudit, /PASS: Known-hit search\/read/);
  assert.match(installAudit, /PASS: Absent-query probe/);
  if (chatgpt) assert.match(installAudit, /PASS: Active DataBrain process — This tool call confirms the DataBrain MCP process is serving the current conversation; bundle root ".+"/);
  else assert.match(installAudit, launcher
    ? /PASS: Active DataBrain process — This tool call confirms the DataBrain MCP process is serving the current conversation; package root ".+"; loaded version 0\.1\.0; engine revision [0-9a-f]{12}\./
    : /PASS: Active DataBrain process — This tool call confirms the DataBrain MCP process is serving the current conversation; bundle root ".+"; loaded version \d+\.\d+\.\d+; engine revision [0-9a-f]{12}\./);
  assert.match(installAudit, chatgpt
    ? /^Download check: can't be checked from here\./m   // part 45b: a plain fact line on ChatGPT, not a BLOCKED check
    : launcher
    ? /BLOCKED: Original ZIP archive provenance — The active MCP process/
    : /BLOCKED: Original MCPB archive provenance — Claude Desktop exposes the unpacked extension/);
  assert.match(installAudit, chatgpt
    ? /^Restart check: can't be checked from here\./m   // part 45: a plain fact line on ChatGPT, not a BLOCKED check
    : /BLOCKED: Desktop install record and restart/);
  assert.match(installAudit, launcher
    ? /audits the running package against the GitHub release build record for its exact manifest version, including prereleases/
    : /audits the running bundle against the GitHub release build record for its exact manifest version, including prereleases/);
  assert.match(installAudit, /offline or when the matching versioned release is unavailable/);
  assert(!installAudit.includes('BODY_SENTINEL_'), 'install audit must not return source excerpts');
  process.stdout.write([
    'PASS: isolated packaged MCP setup indexed and inventoried all 50 disposable files.',
    'Taxonomy proposals exposed exactly 10 metadata-only folder groups with counts 20/12/8 plus 2/2/2/1/1/1/1; confirmed index preserved all category counts.',
    'Explicitly selected keyword search: 50/50 files; absent synthetic query: no hits.',
    'Installed-bundle audit compares against the installed version’s GitHub release record (including prereleases) and checks setup/inventory health, confirmed labels/relationships, one safe search/read, and an absent-query probe; it returns no source excerpts.',
    'Scope: synthetic lexical plumbing only; this does not validate personal-corpus relevance, semantic paraphrase, translation, or plausible false-hit judgment.',
  ].join('\n') + '\n');
} catch (error) {
  if (missesForError(error)) process.stderr.write(`${error.message}\n`);
  throw error;
} finally {
  server.kill('SIGTERM');
  if (server.exitCode === null) await new Promise(resolve => server.once('exit', resolve));
  await fs.rm(temp, { recursive: true, force: true });
}

function missesForError(error) {
  return /selected-keyword retrieval misses/.test(error.message);
}
