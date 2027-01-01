import { goto } from '$app/navigation';
import { page } from '$app/state';

/** The tab named by `?view=`, or the first one when it names none of them. */
export function currentTab<T extends string>(tabs: readonly T[]): T {
  return tabs.find((tab) => tab === page.url.searchParams.get('view')) ?? tabs[0];
}

/** Keeps the tab in the URL, so reload, Back and shared links all return to it. */
export function openTab(view: string, defaultView: string) {
  const path = page.url.pathname;
  return goto(view === defaultView ? path : `${path}?view=${view}`, { noScroll: true, keepFocus: true });
}
