import { mkdir, mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import cutoffConfig from '../../../experiments/cutoff-frequency/config.json';
import { importLegacyRuns, planLegacyDirectory, planLegacyImport } from './legacy-import';
import { loadMigrations } from './migrations';

const uid = 'b7e2104a-78d3-458c-b716-a335acf20cde';
const cutoffFile = '3427f171-36a4-4a92-b709-31043d0392cb.json';
const practicalFile = 'practicals/waveguide-measurement-257fb339-3b8c-4ccb-b71a-80f5d4435b15.json';
let directory: string | undefined;

afterEach(async () => {
  if (directory) {
    const current = directory;
    directory = undefined;
    await Promise.all([cutoffFile, practicalFile].map((file) => rm(join(current, file), { force: true })));
    await rmdir(join(current, 'practicals')).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(current);
  }
});

it('pairs each ordered migration with reversible SQL and a stable checksum', async () => {
  const migrations = await loadMigrations();
  expect(migrations.map(({ id }) => id)).toContain('0001_lab');
  for (const { up, down, checksum } of migrations) {
    expect(up.trim()).not.toBe('');
    expect(down.trim()).not.toBe('');
    expect(checksum).toMatch(/^[a-f0-9]{64}$/);
  }
});

it('requires a per-file owner map and replays valid cutoff and practical files without a database', async () => {
  directory = await mkdtemp(join(tmpdir(), 'lab-legacy-'));
  await mkdir(join(directory, 'practicals'));
  await Promise.all([
    writeFile(join(directory, cutoffFile), JSON.stringify({ seed: 0xffffffff, profile: 'ideal', revision: 0, config: cutoffConfig, log: [] })),
    writeFile(join(directory, practicalFile), JSON.stringify({
      seed: 40, revision: 3,
      log: [
        { type: 'control', id: 'beamV', value: 300 },
        { type: 'control', id: 'repellerV', value: -205 },
        { type: 'record', key: 'source' },
      ],
    })),
  ]);
  await expect(planLegacyDirectory(directory, { files: {} })).rejects.toThrow(/destination user UUID/);
  const ownerMap = { files: { [cutoffFile]: uid, [practicalFile]: uid } };
  const plans = await planLegacyDirectory(directory, ownerMap);
  const [cutoff, practical] = plans;
  expect(cutoff?.seed).toBe('4294967295');
  expect(practical?.events[0]).toMatchObject({ seq: 0, eventType: 'control', payload: { id: 'bench:assemble', value: 1 } });
  expect(practical?.events.at(-1)?.eventType).toBe('record');
  expect((await planLegacyDirectory(directory, ownerMap)).map(({ fingerprint }) => fingerprint)).toEqual(
    plans.map(({ fingerprint }) => fingerprint),
  );
  await expect(importLegacyRuns(undefined, plans)).resolves.toEqual({ planned: 2, existing: 0, imported: 0 });
});

it('rejects an invalid legacy revision and keeps identical files under distinct source identities', () => {
  const source = {
    experimentId: 'swr-reflection' as const,
    path: 'practicals/swr-reflection-first.json',
    bytes: JSON.stringify({ seed: 1, revision: 0, log: [] }),
  };
  expect(() => planLegacyImport({ ...source, bytes: JSON.stringify({ seed: 1, revision: -1, log: [] }) }, uid)).toThrow(/invalid/);
  expect(planLegacyImport(source, uid).fingerprint).not.toBe(
    planLegacyImport({ ...source, path: 'practicals/swr-reflection-second.json' }, uid).fingerprint,
  );
});
