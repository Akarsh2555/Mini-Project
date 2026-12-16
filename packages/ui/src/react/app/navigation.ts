import type { PublicUser } from '@lab/contracts';
import type { QueryClient } from '@tanstack/react-query';
import { redirect } from 'react-router-dom';
import { userQuery } from './api';

export const experimentsPath = '/experiments';

export function safeReturnTo(input: string | null): string {
  if (!input?.startsWith('/') || input.startsWith('//') || /[\\\u0000-\u001f]/u.test(input)) return experimentsPath;
  try {
    const url = new URL(input, 'https://lab.local');
    if (url.origin !== 'https://lab.local') return experimentsPath;
    const { pathname, search, hash } = url;
    const coursePath = /^\/(?:runs|reports\/[0-9a-z-]+|instructor(?:\/runs\/[0-9a-z-]+\/replay)?)\/?$/iu;
    const experimentPath = /^\/experiments(?:\/[a-z-]+(?:\/lab\/[0-9a-z-]+)?)?\/?$/iu;
    if (!coursePath.test(pathname) && !experimentPath.test(pathname)) return experimentsPath;
    return pathname + search + hash;
  } catch {
    return experimentsPath;
  }
}

export async function requireUser(queryClient: QueryClient, request: Request): Promise<PublicUser> {
  const user = await queryClient.fetchQuery(userQuery);
  if (user) return user;
  const url = new URL(request.url);
  const params = new URLSearchParams({ returnTo: safeReturnTo(url.pathname + url.search + url.hash) });
  throw redirect(`/login?${params}`);
}

export async function requireInstructor(queryClient: QueryClient, request: Request): Promise<PublicUser> {
  const user = await requireUser(queryClient, request);
  if (user.role !== 'instructor') throw new Response(null, { status: 403, statusText: 'Instructor access required' });
  return user;
}
