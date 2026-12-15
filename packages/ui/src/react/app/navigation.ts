import type { PublicUser } from '@lab/contracts';
import type { QueryClient } from '@tanstack/react-query';
import { redirect } from 'react-router-dom';
import { userQuery } from './api';

export function safeReturnTo(input: string | null): string {
  if (!input?.startsWith('/') || input.startsWith('//') || /[\\\u0000-\u001f]/u.test(input)) return '/';
  try {
    const url = new URL(input, 'https://lab.local');
    if (url.origin !== 'https://lab.local') return '/';
    const { pathname, search, hash } = url;
    if (pathname !== '/' && !/^\/experiments\/[a-z-]+(?:\/lab\/[0-9a-z-]+)?\/?$/iu.test(pathname)) return '/';
    return pathname + search + hash;
  } catch {
    return '/';
  }
}

export async function requireUser(queryClient: QueryClient, request: Request): Promise<PublicUser> {
  const user = await queryClient.fetchQuery(userQuery);
  if (user) return user;
  const url = new URL(request.url);
  const params = new URLSearchParams({ returnTo: safeReturnTo(url.pathname + url.search + url.hash) });
  throw redirect(`/login?${params}`);
}
