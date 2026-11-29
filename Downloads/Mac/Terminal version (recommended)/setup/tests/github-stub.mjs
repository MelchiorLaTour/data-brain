// 0.2.1 part 45e: a local stand-in for GitHub, loaded into the DataBrain server with `node --import <this file>`. It replaces fetch for
// the whole server process, so an install check in a test never reaches the network and never depends on what is published.
// DATABRAIN_TEST_GITHUB_RECORD unset: no release is published (every GitHub call answers 404), so the release check is BLOCKED.
// DATABRAIN_TEST_GITHUB_RECORD=<build record file>: release v<package_version> is published with the three ChatGPT assets, that build
// record, its commit and its tag.
import { readFileSync } from 'node:fs';

const recordPath = process.env.DATABRAIN_TEST_GITHUB_RECORD;
const record = recordPath ? readFileSync(recordPath, 'utf8') : null;
const field = name => record?.match(new RegExp(`^${name}=(.*)$`, 'm'))?.[1];
const sha = field('engine_revision');
const tag = `v${field('package_version')}`;
const stem = `DataBrain-ChatGPT-MCP-${field('package_version')}`;
const base = `https://github.com/MelchiorLaTour/data-brain/releases/download/${tag}/`;
const names = [`${stem}.zip`, `${stem}.zip.sha256`, `${stem}.buildinfo.txt`];

globalThis.fetch = async input => {
  const url = String(input?.url ?? input);
  if (record) {
    if (url.endsWith(`/releases/tags/${tag}`)) return new Response(JSON.stringify({ tag_name: tag, draft: false, prerelease: false, assets: names.map(name => ({ name, browser_download_url: base + name })) }));
    if (url.endsWith(`/commits/${sha}`)) return new Response(JSON.stringify({ sha }));
    if (url.endsWith(`/git/ref/tags/${tag}`)) return new Response(JSON.stringify({ object: { sha, type: 'commit' } }));
    if (url === `${base}${stem}.buildinfo.txt`) return new Response(record);
  }
  return new Response('not found', { status: 404 });
};
