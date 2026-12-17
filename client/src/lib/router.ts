import { useEffect, useState } from 'react';

export type AppRoutePath =
  | '/autopilot'
  | '/explainer'
  | '/bridge'
  | '/library'
  | '/settings'
  | '/studio'
  | '/cases'
  | '/channels'
  | '/bible'
  | '/distribution';

const VALID_ROUTES: AppRoutePath[] = [
  '/autopilot',
  '/explainer',
  '/bridge',
  '/library',
  '/settings',
  '/studio',
  '/cases',
  '/channels',
  '/bible',
  '/distribution',
];

export interface RouteState {
  path: AppRoutePath;
  search: string;
  params: URLSearchParams;
}

function normalizePath(pathname: string): AppRoutePath {
  const cleaned = pathname.replace(/\/+$/, '') || '/autopilot';
  if (cleaned === '/') return '/autopilot';
  const match = VALID_ROUTES.find((r) => cleaned === r || cleaned.startsWith(`${r}/`));
  return match ?? '/autopilot';
}

function readCurrentRoute(): RouteState {
  const path = normalizePath(window.location.pathname);
  const search = window.location.search;
  return {
    path,
    search,
    params: new URLSearchParams(search),
  };
}

const listeners = new Set<() => void>();

export function navigateTo(
  path: AppRoutePath,
  query?: Record<string, string | undefined | null>,
): void {
  const url = new URL(window.location.origin + path);
  if (query) {
    for (const [key, val] of Object.entries(query)) {
      if (val !== undefined && val !== null && val !== '') {
        url.searchParams.set(key, val);
      }
    }
  }
  window.history.pushState({}, '', `${url.pathname}${url.search}`);
  for (const listener of listeners) {
    listener();
  }
}

export function useRoute(): RouteState {
  const [route, setRoute] = useState<RouteState>(() => {
    const initial = readCurrentRoute();
    if (window.location.pathname === '/' || window.location.pathname === '') {
      window.history.replaceState({}, '', `/autopilot${window.location.search}`);
    }
    return initial;
  });

  useEffect(() => {
    const handleChange = (): void => {
      setRoute(readCurrentRoute());
    };
    listeners.add(handleChange);
    window.addEventListener('popstate', handleChange);
    return () => {
      listeners.delete(handleChange);
      window.removeEventListener('popstate', handleChange);
    };
  }, []);

  return route;
}
