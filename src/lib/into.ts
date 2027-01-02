/** Svelte action: shows the element in `slot`, and where it was made when that is gone. It stays one element, so that
 *  what is in it (unsent text, a scroll position) is not lost. Give it a parent of its own: Svelte removes that one. */
export function into(el: HTMLElement, slot?: HTMLElement | null) {
  const home = el.parentElement!;
  const put = (to?: HTMLElement | null) => el.parentElement !== (to ?? home) && (to ?? home).append(el);
  put(slot);
  return { update: put, destroy: () => el.remove() };
}
