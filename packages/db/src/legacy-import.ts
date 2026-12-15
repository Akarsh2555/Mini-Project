import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import {
  computeLogHash, createRunConfig, getRunGrade, importCutoffEvents, importCutoffSnapshot, importPracticalEvents, replayRun,
  type ExperimentId, type RunConfigSnapshot, type RunEvent,
} from '@lab/contracts';
import type { Db } from './database';
import { runRepository } from './run-repository';
import { legacyImports, users } from './schema';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const ownerId = new RegExp(`^${uuid}$`, 'i');
const cutoffFile = new RegExp(`^${uuid}\\.json$`, 'i');
const practicalIds = ['klystron-tuning', 'waveguide-measurement', 'swr-reflection'] as const;
const practicalFile = new RegExp(`^(${practicalIds.join('|')})-${uuid}\\.json$`, 'i');

interface LegacySource {
  path: string;
  experimentId: ExperimentId;
  bytes: string;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export interface LegacyImportPlan {
  source: LegacySource;
  userId: string;
  seed: string;
  revision: number;
  configSnapshot: RunConfigSnapshot;
  events: RunEvent[];
  fingerprint: string;
}

export function planLegacyImport(source: LegacySource, userId: string): LegacyImportPlan {
  if (!ownerId.test(userId)) throw new Error('Legacy file needs a valid destination user UUID.');
  const data: unknown = JSON.parse(source.bytes);
  if (!object(data)) throw new Error('Invalid legacy session file.');
  const { seed, revision } = data;
  if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff ||
    typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0 || revision > 2_147_483_647) {
    throw new Error('Legacy seed or revision is invalid.');
  }
  let configSnapshot: RunConfigSnapshot;
  let events: RunEvent[];
  if (source.experimentId === 'cutoff-frequency') {
    if (data.profile !== 'ideal' && data.profile !== 'realistic') throw new Error('Legacy cutoff file has an invalid profile.');
    configSnapshot = importCutoffSnapshot(data.config, data.profile);
    events = importCutoffEvents(data.log);
  } else {
    configSnapshot = createRunConfig(source.experimentId);
    events = importPracticalEvents(source.experimentId, String(seed), data.log);
  }
  const fingerprint = createHash('sha256').update(source.path).update('\0').update(source.bytes).digest('hex');
  return { source, userId: userId.toLowerCase(), seed: String(seed), revision, configSnapshot, events, fingerprint };
}

export async function planLegacyDirectory(directory: string, ownerMap: unknown): Promise<readonly LegacyImportPlan[]> {
  if (!object(ownerMap) || !object(ownerMap.files)) throw new Error('The owner map needs a "files" object keyed by relative legacy filename.');
  const files = ownerMap.files;
  const list = async (path: string) => {
    try {
      return (await readdir(path, { withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
    } catch (error) {
      if (object(error) && error.code === 'ENOENT') return [];
      throw error;
    }
  };
  const batch: { path: string; experimentId: ExperimentId }[] = [];
  for (const path of await list(directory)) {
    if (cutoffFile.test(path)) batch.push({ path, experimentId: 'cutoff-frequency' });
  }
  for (const file of await list(join(directory, 'practicals'))) {
    const match = practicalFile.exec(file);
    const experimentId = practicalIds.find((id) => id === match?.[1]?.toLowerCase());
    if (experimentId) batch.push({ path: `practicals/${file}`, experimentId });
  }
  const knownPaths = new Set(batch.map(({ path }) => path));
  if (Object.keys(files).some((path) => !knownPaths.has(path))) throw new Error('The owner map contains an unknown or unsupported legacy file.');
  if (batch.some(({ path }) => typeof files[path] !== 'string' || !ownerId.test(files[path]))) {
    throw new Error('Every detected legacy file needs a destination user UUID in the owner map.');
  }
  return Promise.all(batch.map(async ({ path, experimentId }) =>
    planLegacyImport({ path, experimentId, bytes: await readFile(join(directory, path), 'utf8') }, String(files[path])),
  ));
}

export async function importLegacyRuns(db: Db | undefined, plans: readonly LegacyImportPlan[]) {
  const prepared = plans.map((plan) => {
    const snapshot = replayRun(plan.configSnapshot, plan.seed, plan.events, plan.revision, plan.userId);
    return { plan, snapshot, grade: getRunGrade(plan.configSnapshot, snapshot) };
  });
  if (!db) return { planned: prepared.length, imported: 0, existing: 0 };
  const repo = runRepository(db);
  let imported = 0;
  for (const { plan, snapshot, grade } of prepared) {
    const logHash = grade && await computeLogHash({
      experimentId: plan.source.experimentId,
      seed: plan.seed,
      profile: plan.configSnapshot.profile,
      engineVersion: plan.configSnapshot.engineVersion,
      events: plan.events,
    });
    const persisted = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${plan.fingerprint}))`);
      const [prior] = await tx.select({ runId: legacyImports.runId }).from(legacyImports)
        .where(eq(legacyImports.fingerprint, plan.fingerprint)).limit(1);
      if (prior) {
        const original = await repo.lock(tx, prior.runId);
        if (original?.userId !== plan.userId) throw new Error('A legacy file was already imported under a different owner.');
        return false;
      }
      const [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.id, plan.userId)).limit(1);
      if (!owner) throw new Error('A mapped destination user does not exist.');
      const run = await repo.create({
        userId: owner.id,
        experimentId: plan.source.experimentId,
        seed: BigInt(plan.seed),
        profile: plan.configSnapshot.profile,
        configSnapshot: plan.configSnapshot,
        snapshot,
        snapshotSeq: plan.events.length - 1,
        revision: plan.revision,
        status: grade ? 'submitted' : 'active',
      }, tx);
      await repo.append(tx, run.id, plan.events);
      if (grade && logHash) await repo.insertSubmission(tx, { runId: run.id, ...grade, logHash });
      await tx.insert(legacyImports).values({ fingerprint: plan.fingerprint, runId: run.id });
      return true;
    });
    if (persisted) imported++;
  }
  return { planned: prepared.length, imported, existing: prepared.length - imported };
}
