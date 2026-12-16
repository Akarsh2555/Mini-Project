import type { QueryClient } from '@tanstack/react-query';
import { createBrowserRouter, type RouteObject } from 'react-router-dom';
import { ApiRequestError } from '../sync/http';
import { catalogueQuery, experimentQuery } from './api';
import { AuthPage } from './AuthPage';
import { ExperimentCatalogue, ExperimentOverview } from './Experiments';
import { HomePage } from './HomePage';
import { requireInstructor, requireUser } from './navigation';
import { AppShell, NotFound, RouteError } from './Shell';
import './app.css';

export function createLabRoutes(queryClient: QueryClient): RouteObject[] {
  return [
    { path: '/', element: <HomePage /> },
    { path: '/login', element: <AuthPage key="login" mode="login" /> },
    { path: '/register', element: <AuthPage key="register" mode="register" /> },
    {
      id: 'protected',
      loader: ({ request }) => requireUser(queryClient, request),
      element: <AppShell />,
      errorElement: <RouteError />,
      children: [
        {
          path: '/experiments',
          loader: async ({ request }) => {
            await requireUser(queryClient, request);
            return queryClient.fetchQuery(catalogueQuery);
          },
          element: <ExperimentCatalogue />,
        },
        {
          path: '/experiments/:experimentId',
          loader: async ({ request, params }) => {
            await requireUser(queryClient, request);
            try {
              return await queryClient.fetchQuery(experimentQuery(params.experimentId ?? ''));
            } catch (error) {
              if (error instanceof ApiRequestError && [400, 404].includes(error.status)) {
                throw new Response('Experiment was not found.', { status: 404 });
              }
              throw error;
            }
          },
          element: <ExperimentOverview />,
        },
        {
          path: '/experiments/:experimentId/lab/:runId',
          loader: ({ request }) => requireUser(queryClient, request),
          lazy: async () => ({ Component: (await import('../lab/LabPage')).default }),
        },
        {
          path: '/runs',
          loader: ({ request }) => requireUser(queryClient, request),
          lazy: async () => ({ Component: (await import('../history/RunHistoryPage')).default }),
        },
        {
          path: '/reports/:submissionId',
          loader: ({ request }) => requireUser(queryClient, request),
          lazy: async () => ({ Component: (await import('../reports/ReportPage')).default }),
        },
        {
          path: '/instructor',
          loader: ({ request }) => requireInstructor(queryClient, request),
          lazy: async () => ({ Component: (await import('../instructor/InstructorPage')).default }),
        },
        {
          path: '/instructor/runs/:runId/replay',
          loader: ({ request }) => requireInstructor(queryClient, request),
          lazy: async () => ({ Component: (await import('../replay/ReplayPage')).default }),
        },
      ],
    },
    { path: '*', element: <NotFound /> },
  ];
}

export function createLabRouter(queryClient: QueryClient) {
  return createBrowserRouter(createLabRoutes(queryClient));
}
