/** Back to the top of the page: the window below `md` (where the document scrolls), `#main` from `md` up. */
export function scrollDeckToTop() {
  window.scrollTo(0, 0);
  document.getElementById('main')?.scrollTo({ top: 0 });
}
