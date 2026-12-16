// useAct for the tasks and Today screens (the shared useAct now clears an older ?ok= / ?err= itself), and the
// revalidation rule that skips a reload when only the board/list switch or that message changed in the address.
import type { ShouldRevalidateFunctionArgs } from 'react-router';
import { useAct } from '../../ui.tsx';

export function useActHere() {
  return useAct();
}

/** Don't ask the server again when only the board/list switch or the ?ok=/?err= message changed in the address. */
export function sameData({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  const strip = (u: URL) => { const x = new URL(u); for (const k of ['ok', 'err', 'view']) x.searchParams.delete(k); return x.href; };
  return !formMethod && currentUrl.href !== nextUrl.href && strip(currentUrl) === strip(nextUrl) ? false : defaultShouldRevalidate;
}
