import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { feature } from 'topojson-client';

const { values } = parseArgs({ options: { native: { type: 'string' }, python: { type: 'string', default: 'python3' } } });
if (!values.native) throw new Error('Provide --native /path/to/cliopatria_polities_only.geojson (pinned v0.1.3). Python needs Shapely 2.1.2.');
const nativeHash = createHash('sha256').update(await readFile(values.native)).digest('hex');
if (nativeHash !== 'c548494abe9569e6c71cc0dbc7fcd513a6214968fd0b2812187c5710c67be672') {
  throw new Error('Native source differs from pinned Cliopatria v0.1.3; review and update the source pin before publishing.');
}
const run = (command, args) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { stdio: 'inherit' });
  child.once('error', reject);
  child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${command} exited ${code}`)));
});
const workdir = await mkdtemp(join(tmpdir(), 'carta-annual-'));
try {
  const land = JSON.parse(await readFile('public/data/ne_10m_admin_0_countries_dissolved.topo.json', 'utf8'));
  const mask = join(workdir, 'land.geojson'), annual = join(workdir, 'annual.json');
  await writeFile(mask, JSON.stringify(feature(land, land.objects.geography)));
  await run(values.python, ['scripts/history/prepare-annual.py', '--native', resolve(values.native), '--land', mask,
    '--patches', 'data/patches/annual/ohm.json', '--out', annual]);
  await run(process.execPath, ['scripts/history/pack-annual.mjs', annual]);
} finally { await rm(workdir, { recursive: true, force: true }); }
