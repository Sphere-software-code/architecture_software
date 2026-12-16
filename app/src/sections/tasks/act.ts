// useAct for the tasks and Today screens. The old pages answered every change with a fresh ?ok= (or ?err=) message;
// here the change happens in place and its message shows by the change, so an older ?ok= in the address (say "Task #19
// added." after landing on a new task) is cleared first, rather than staying on screen beside the new one.
import { useSearchParams, type ShouldRevalidateFunctionArgs } from 'react-router';
import { useAct } from '../../ui.tsx';

export function useActHere() {
  const act = useAct();
  const [q, setQ] = useSearchParams();
  function run<T>(fn: () => Promise<T>, okText?: string | ((out: T) => string | null | undefined)) {
    if (q.has('ok') || q.has('err')) setQ((x) => { x.delete('ok'); x.delete('err'); return x; }, { replace: true, preventScrollReset: true });
    return act.run(fn, okText);
  }
  return { ...act, run };
}

/** Don't ask the server again when only the board/list switch or the ?ok=/?err= message changed in the address. */
export function sameData({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  const strip = (u: URL) => { const x = new URL(u); for (const k of ['ok', 'err', 'view']) x.searchParams.delete(k); return x.href; };
  return !formMethod && currentUrl.href !== nextUrl.href && strip(currentUrl) === strip(nextUrl) ? false : defaultShouldRevalidate;
}
