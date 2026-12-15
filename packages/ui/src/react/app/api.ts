import type {
  EnrolledCohort, ExperimentDetails, ExperimentId, ExperimentSummary, PageResponse, PublicUser, RunConfigSnapshot,
  RunMetadata, RunSnapshotResponse,
} from '@lab/contracts';
import { queryOptions } from '@tanstack/react-query';
import { ApiRequestError, apiRequest } from '../sync/http';

export const userKey = ['auth', 'me'] as const;

export const userQuery = queryOptions({
  queryKey: userKey,
  queryFn: async ({ signal }): Promise<PublicUser | null> => {
    try {
      return (await apiRequest<{ user: PublicUser }>('/auth/me', { signal })).user;
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) return null;
      throw error;
    }
  },
  retry: false,
  staleTime: 0,
});

export const catalogueQuery = queryOptions({
  queryKey: ['experiments'] as const,
  queryFn: ({ signal }) => apiRequest<PageResponse<ExperimentSummary>>('/experiments', { signal }),
  retry: false,
  staleTime: 60_000,
});

export const experimentQuery = (experimentId: string) => queryOptions({
  queryKey: ['experiments', experimentId] as const,
  queryFn: ({ signal }) => apiRequest<ExperimentDetails>(`/experiments/${encodeURIComponent(experimentId)}`, { signal }),
  retry: false,
  staleTime: 60_000,
});

export const activeRunsQuery = (experimentId: ExperimentId, userId: string) => queryOptions({
  queryKey: ['overview-active-runs', userId, experimentId] as const,
  queryFn: ({ signal }) => apiRequest<PageResponse<RunMetadata>>(`/runs?experimentId=${experimentId}&status=active&limit=5`, { signal }),
  retry: false,
});

export const cohortMembershipsQuery = (userId: string) => queryOptions({
  queryKey: ['cohort-memberships', userId] as const,
  queryFn: async ({ signal }): Promise<readonly EnrolledCohort[]> => {
    const cohorts: EnrolledCohort[] = [];
    for (let page = 1; ; page += 1) {
      const result = await apiRequest<PageResponse<EnrolledCohort>>(`/cohorts?page=${page}&limit=100`, { signal });
      cohorts.push(...result.items);
      if (cohorts.length >= result.total || result.items.length === 0) return cohorts;
    }
  },
  retry: false,
});

export async function signIn(mode: 'login' | 'register', credentials: { email: string; password: string; name?: string }): Promise<PublicUser> {
  return (await apiRequest<{ user: PublicUser }>(`/auth/${mode}`, { method: 'POST', body: credentials })).user;
}

export async function signOut(): Promise<void> {
  try {
    await apiRequest<void>('/auth/logout', { method: 'POST' });
  } catch (error) {
    if (!(error instanceof ApiRequestError && error.status === 401)) throw error;
  }
}

export function createRun(
  experimentId: ExperimentId, profile: RunConfigSnapshot['profile'], cohortId?: string,
): Promise<RunSnapshotResponse> {
  return apiRequest<RunSnapshotResponse>('/runs', { method: 'POST', body: { experimentId, profile, ...(cohortId ? { cohortId } : {}) } });
}

export const experimentPath = (id: ExperimentId): string => `/experiments/${id}`;
export const labPath = (id: ExperimentId, runId: string): string => `${experimentPath(id)}/lab/${encodeURIComponent(runId)}`;
