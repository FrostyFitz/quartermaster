import { useEffect, useState, type AnchorHTMLAttributes } from 'react';

const listeners = new Set<() => void>();

export function navigate(to: string, { replace = false }: { replace?: boolean } = {}) {
  if (to === location.pathname + location.search) return;
  if (replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  listeners.forEach((l) => l());
}

/** The address's query string as URLSearchParams, kept in step with navigation. */
export function useSearch(): URLSearchParams {
  const [search, setSearch] = useState(location.search);
  useEffect(() => {
    const sync = () => setSearch(location.search);
    listeners.add(sync);
    addEventListener('popstate', sync);
    return () => {
      listeners.delete(sync);
      removeEventListener('popstate', sync);
    };
  }, []);
  return new URLSearchParams(search);
}

export function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const sync = () => setPath(location.pathname);
    listeners.add(sync);
    addEventListener('popstate', sync);
    return () => {
      listeners.delete(sync);
      removeEventListener('popstate', sync);
    };
  }, []);
  return path;
}

/** In-page link: plain <a href> so middle-click and copy-link work; plain clicks stay in the app. */
export function Link({ to, onClick, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      href={to}
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(to);
      }}
    />
  );
}
