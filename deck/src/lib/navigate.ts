// In-app navigation with no React in it so node can test it. A page holding work that leaving
// would lose registers a guard; navigating away (a link, navigate(), or back/forward) then asks first.
export const listeners = new Set<() => void>();
const guards = new Set<() => string | null>();
const here = () => location.pathname + location.search;
let last = typeof location === 'undefined' ? '' : here();

/** While `why` returns a message, leaving this page asks the captain to confirm it; returns the unregister. */
export function guardLeaving(why: () => string | null) {
  guards.add(why);
  return () => void guards.delete(why);
}

const mayLeave = () => {
  for (const why of guards) {
    const text = why();
    if (text && !confirm(text)) return false;
  }
  return true;
};

export function navigate(to: string, { replace = false }: { replace?: boolean } = {}) {
  if (to === here()) return;
  if (!mayLeave()) return;
  if (replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  last = here();
  listeners.forEach((l) => l());
}

// Registered before any page listens, so a refused back/forward is undone before the page sees it.
if (typeof addEventListener === 'function') {
  addEventListener('popstate', (e) => {
    if (here() === last) return;
    if (mayLeave()) {
      last = here();
      return;
    }
    e.stopImmediatePropagation();
    history.pushState(null, '', last);
  });
}
