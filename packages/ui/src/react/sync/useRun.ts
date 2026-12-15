import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ApiRequestError } from './http';
import { RunController } from './run-controller';
import { runApi, type HydratedRun } from './run-api';

const noSnapshot = (): undefined => undefined;
const noSubscription = (): (() => void) => () => {};

export function runQueryKey(runId: string) {
  return ['lab-run', runId] as const;
}

export function useRun(runId: string) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: runQueryKey(runId), enabled: !!runId,
    queryFn: ({ signal }) => runApi.load(runId, signal),
    refetchOnWindowFocus: false,
    retry: (failures, error) => failures < 1 && (!(error instanceof ApiRequestError) || error.status >= 500),
  });
  const [bound, setBound] = useState<{ runId: string; controller?: RunController; error?: Error }>();
  const active = bound?.runId === runId ? bound : undefined;
  const controller = active?.controller;
  useEffect(() => {
    if (!query.data) return;
    if (controller) {
      controller.refresh(query.data);
      return;
    }
    const update = (confirmed: HydratedRun) => {
      client.setQueryData(runQueryKey(runId), confirmed);
    };
    try {
      setBound({ runId, controller: new RunController(query.data, runApi, undefined, update) });
    } catch (error) {
      setBound({ runId, error: error instanceof Error ? error : new Error('Could not reconstruct the saved bench.') });
    }
  }, [client, controller, query.data, runId]);
  const snapshot = useSyncExternalStore(controller?.subscribe ?? noSubscription, controller?.getSnapshot ?? noSnapshot);
  const state = controller && snapshot ? {
    ...snapshot,
    commit: controller.commit,
    preview: controller.preview,
    clearPreview: controller.clearPreview,
    previewStore: controller.previewStore,
    submit: controller.submit,
    reset: controller.reset,
    retry: controller.retry,
    discardBlocked: controller.discardBlocked,
  } : undefined;
  const error = active?.error ?? query.error;
  return { query: { ...query, error, isError: error !== null }, state, controller: state };
}

export type LabRunController = NonNullable<ReturnType<typeof useRun>['state']>;
export { runReportUrl } from './run-api';
