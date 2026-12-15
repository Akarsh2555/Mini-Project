import {
  applyRunActions, canonicalJson, replayRun, replayState,
  type ReplayedRun, type RunAction, type RunDetails, type RunEvent, type RunSnapshotResponse,
  type RunSubmission, type RunView, type SubmitAnswers,
} from '@lab/contracts';
import { benchView } from '@lab/engine';
import { ApiRequestError } from './http';
import type { HydratedRun, RunApi, RunBatchRequest } from './run-api';

type Listener = () => void;
export type RunSyncStatus = 'ready' | 'saving' | 'error' | 'conflict' | 'submitting' | 'resetting';

export interface PreviewStore {
  get(): RunView;
  subscribe(listener: Listener): () => void;
}

interface PendingBatch {
  actions: readonly RunAction[];
  delivery?: { request: RunBatchRequest; key: string };
}

export interface RunSyncSnapshot {
  run: RunDetails['run'];
  configSnapshot: RunDetails['configSnapshot'];
  view: RunView;
  status: RunSyncStatus;
  message: string;
  pendingCount: number;
  blockedActions: readonly RunAction[];
  submissionId: string | null;
  submission: RunSubmission | null;
}

const maximumBatchSize = 100;
const maximumRebases = 3;

function errorMessage(error: unknown): string {
  if (error instanceof Error && !(error instanceof TypeError)) return error.message;
  return 'The lab service could not be reached. Check your connection and retry.';
}

function isTopology(type: string, id: unknown): boolean {
  return type === 'place' || type === 'link' || (type === 'control' && typeof id === 'string' && id.startsWith('bench:'));
}

function isObservation(action: RunAction): boolean {
  return action.type === 'record' || action.type === 'recordMinimum' || action.type === 'recordFrequency';
}

function requiresReview(actions: readonly RunAction[], upstream: readonly RunEvent[]): boolean {
  if (!upstream.length) return false;
  return actions.some(isObservation) || (
    upstream.some(({ eventType, payload }) => isTopology(eventType, payload['id'])) &&
    actions.some((action) => isTopology(action.type, 'id' in action ? action.id : undefined))
  );
}

/** Frame updates notify only the imperative consumer, never a React subscription. */
class LivePreview implements PreviewStore {
  private listeners = new Set<Listener>();
  private view: RunView;

  constructor(view: RunView) { this.view = view; }
  get = (): RunView => this.view;
  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  publish(view: RunView): void {
    if (view === this.view) return;
    this.view = view;
    for (const listener of this.listeners) listener();
  }
}

export class RunController {
  private base: HydratedRun;
  private projectedEvents: readonly RunEvent[];
  private pending: PendingBatch[] = [];
  private projectedView: RunView;
  private gesture: ReplayedRun | undefined;
  private snapshot: RunSyncSnapshot;
  private listeners = new Set<Listener>();
  private flushing: Promise<void> | undefined;
  private readonly live: LivePreview;
  private reloadAfterSubmit = false;

  constructor(initial: HydratedRun, private readonly api: RunApi, private readonly key: () => string = () => crypto.randomUUID(),
    private readonly onConfirmed?: (run: HydratedRun) => void) {
    this.base = initial;
    this.projectedEvents = initial.events;
    const { configSnapshot, run, revision, submissionId } = initial.details;
    this.projectedView = replayRun(configSnapshot, run.seed, initial.events, revision, run.userId);
    this.live = new LivePreview(this.projectedView);
    this.snapshot = { run, configSnapshot, view: this.projectedView, status: 'ready', message: '',
      pendingCount: 0, blockedActions: [], submissionId, submission: null };
  }

  get previewStore(): PreviewStore { return this.live; }
  getSnapshot = (): RunSyncSnapshot => this.snapshot;
  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private emit(change: Partial<RunSyncSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener();
  }

  private publish(status: RunSyncStatus, message = ''): void {
    const { details: { run, configSnapshot, submissionId } } = this.base;
    this.emit({ run, configSnapshot, submissionId, view: this.projectedView, status, message,
      pendingCount: this.pending.reduce((sum, batch) => sum + batch.actions.length, 0) });
    if (!this.gesture) this.live.publish(this.projectedView);
  }

  private reproject(): void {
    const { details: { run, configSnapshot, revision, view }, events } = this.base;
    let projectedEvents = events;
    let projected = view;
    for (const [i, batch] of this.pending.entries()) {
      const result = applyRunActions(configSnapshot, run.seed, projectedEvents, batch.actions, revision + i + 1, run.userId);
      projectedEvents = [...projectedEvents, ...result.events];
      projected = result.view;
    }
    this.projectedEvents = projectedEvents;
    this.projectedView = projected;
  }

  refresh(hydrated: HydratedRun): void {
    if (this.pending.length || this.flushing || this.reloadAfterSubmit || this.snapshot.status !== 'ready' ||
      hydrated.details.run.id !== this.base.details.run.id) return;
    const { run, revision } = this.base.details;
    if (hydrated.details.revision <= revision && hydrated.details.run.status === run.status) return;
    this.base = hydrated;
    this.gesture = undefined;
    this.reproject();
    this.publish('ready');
  }

  commit = (actions: readonly RunAction[]): boolean => {
    const status = this.snapshot.status;
    if (!actions.length || this.base.details.run.status !== 'active' ||
      (status !== 'ready' && status !== 'saving')) return false;
    const original = this.pending;
    const copied = structuredClone(actions);
    this.pending = [...original];
    const tail = this.pending.at(-1);
    if (tail && !tail.delivery && tail.actions.length + copied.length <= maximumBatchSize) {
      this.pending[this.pending.length - 1] = { actions: [...tail.actions, ...copied] };
    } else {
      for (let index = 0; index < copied.length; index += maximumBatchSize) {
        this.pending.push({ actions: copied.slice(index, index + maximumBatchSize) });
      }
    }
    this.gesture = undefined;
    try {
      this.reproject();
    } catch (error) {
      this.pending = original;
      this.publish(status, errorMessage(error));
      return false;
    }
    this.publish('saving', 'Saving bench changes…');
    queueMicrotask(() => { void this.flush(); });
    return true;
  };

  preview = (actions: readonly RunAction[]): void => {
    if (!actions.length || this.base.details.run.status !== 'active' ||
      (this.snapshot.status !== 'ready' && this.snapshot.status !== 'saving')) return;
    const { run, configSnapshot, revision } = this.base.details;
    try {
      const gesture = this.gesture ??= replayState(configSnapshot, run.seed, this.projectedEvents);
      if (gesture.kind === 'cutoff') {
        for (const action of actions) {
          if (action.type === 'control') gesture.session.do(action, gesture.session.now);
        }
        const { report: _legacyReport, ...view } = benchView(gesture.session, run.userId);
        this.live.publish(view);
      } else {
        for (const action of actions) {
          if (action.type === 'control' && typeof action.value === 'number') gesture.session.apply({ ...action, value: action.value });
        }
        this.live.publish(gesture.session.snapshot(revision));
      }
    } catch {
      this.clearPreview();
    }
  };

  clearPreview = (): void => {
    this.gesture = undefined;
    this.live.publish(this.projectedView);
  };

  private async recoverConflict(): Promise<boolean> {
    const { details, events } = this.base;
    const latest = await this.api.load(details.run.id);
    const sharedPrefix = latest.events.length >= events.length &&
      events.every((event, i) => canonicalJson(event) === canonicalJson(latest.events[i]));
    const actions = this.pending.flatMap((batch) => batch.actions);
    this.base = latest;
    this.gesture = undefined;
    this.onConfirmed?.(latest);
    if (!sharedPrefix || latest.details.run.status !== 'active' || requiresReview(actions, latest.events.slice(events.length))) {
      this.block('The saved bench changed. Review it and repeat the highlighted measurement or wiring changes.');
      return false;
    }
    this.pending = this.pending.map(({ actions: queuedActions }) => ({ actions: queuedActions }));
    try {
      this.reproject();
    } catch (error) {
      this.block(errorMessage(error));
      return false;
    }
    this.publish('saving', 'Saving changes against the latest bench…');
    return true;
  }

  private block(message: string): void {
    const blockedActions = this.pending.flatMap(({ actions }) => actions);
    this.pending = [];
    this.gesture = undefined;
    this.reproject();
    this.snapshot = { ...this.snapshot, blockedActions };
    this.publish('conflict', message);
  }

  discardBlocked = (): void => {
    if (this.snapshot.status !== 'conflict') return;
    this.snapshot = { ...this.snapshot, blockedActions: [] };
    this.publish('ready', 'The bench shows the saved state.');
  };

  private async sendQueued(): Promise<void> {
    let rebases = 0;
    for (let batch = this.pending[0]; batch; batch = this.pending[0]) {
      const { details, events } = this.base;
      try {
        const delivery = batch.delivery ??= {
          request: { baseRevision: details.revision, actions: batch.actions }, key: this.key(),
        };
        const local = applyRunActions(details.configSnapshot, details.run.seed, events, delivery.request.actions,
          details.revision + 1, details.run.userId);
        const response = await this.api.actions(details.run.id, delivery.request, delivery.key);
        if (response.revision !== details.revision + 1 || response.snapshotSeq !== events.length + local.events.length - 1) {
          throw new Error('The save response differs from the local replay. Retry to check the saved revision.');
        }
        this.pending.shift();
        this.base = { details: { ...details, ...response }, events: [...events, ...local.events] };
        this.onConfirmed?.(this.base);
        this.reproject();
        rebases = 0;
        this.publish(this.pending.length ? 'saving' : 'ready', this.pending.length ? 'Saving bench changes…' : 'Bench changes saved.');
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 409 && error.code === 'stale_revision' && rebases < maximumRebases) {
          try {
            if (!await this.recoverConflict()) return;
            rebases += 1;
            continue;
          } catch (reloadError) {
            this.publish('error', errorMessage(reloadError));
            return;
          }
        }
        if (error instanceof ApiRequestError && (error.status === 400 || error.status === 422)) {
          this.block(errorMessage(error));
          return;
        }
        this.publish('error', errorMessage(error));
        return;
      }
    }
  }

  private flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    if (!this.pending.length || this.snapshot.status !== 'saving') return Promise.resolve();
    this.flushing = this.sendQueued().finally(() => { this.flushing = undefined; });
    return this.flushing;
  }

  private async updateFromServer(): Promise<void> {
    this.base = await this.api.load(this.base.details.run.id);
    this.gesture = undefined;
    this.reproject();
    this.onConfirmed?.(this.base);
  }

  retry = async (): Promise<void> => {
    if (this.snapshot.status !== 'error') return;
    if (this.reloadAfterSubmit) {
      try {
        await this.updateFromServer();
        this.reloadAfterSubmit = false;
        this.publish('ready', 'Submission saved.');
      } catch (error) {
        this.publish('error', errorMessage(error));
      }
    } else if (this.pending.length) {
      this.publish('saving', 'Retrying bench changes…');
      await this.flush();
    } else {
      this.publish('ready');
    }
  };

  submit = async (answers: SubmitAnswers): Promise<RunSubmission | null> => {
    await this.flush();
    if (this.snapshot.status !== 'ready' || this.base.details.run.status !== 'active') return null;
    const { run, revision } = this.base.details;
    this.publish('submitting', 'Checking answers with the server…');
    try {
      const submission = await this.api.submit(run.id, revision, answers);
      this.base = { ...this.base, details: { ...this.base.details, run: { ...run, status: 'submitted' }, submissionId: submission.id } };
      this.snapshot = { ...this.snapshot, submission };
      this.reloadAfterSubmit = true;
      try {
        await this.updateFromServer();
        this.reloadAfterSubmit = false;
        this.publish('ready', 'Submission saved.');
      } catch {
        this.publish('error', 'The submission was saved. Retry to load the verified bench.');
      }
      return submission;
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 409 && error.code === 'stale_revision') {
        try {
          await this.updateFromServer();
          this.publish('ready', 'This bench changed in another tab. Review your observations before submitting again.');
        } catch (retryError) { this.publish('error', errorMessage(retryError)); }
      } else this.publish('ready', errorMessage(error));
      return null;
    }
  };

  reset = async (): Promise<RunSnapshotResponse | null> => {
    await this.flush();
    if (this.snapshot.status !== 'ready') return null;
    this.publish('resetting', 'Starting a fresh run…');
    try {
      return await this.api.reset(this.base.details.run.id);
    } catch (error) {
      this.publish('ready', errorMessage(error));
      return null;
    }
  };
}
