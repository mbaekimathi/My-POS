import { useMemo, useRef } from "react";

/** Drop stale async responses: `const gate = useRequestGate()` in the
 *  component, `const seq = gate.begin()` at the top of the async load,
 *  then `if (!gate.isCurrent(seq)) return` after the await — only the
 *  newest in-flight request may touch state. Needed wherever a filter
 *  change refires a load while an older (usually heavier, unfiltered)
 *  request is still in flight — e.g. the till-session auto-pick racing
 *  the mount fetch, which left whole-dataset data on screen. */
export function useRequestGate() {
  const ref = useRef(0);
  return useMemo(
    () => ({
      begin: () => ++ref.current,
      isCurrent: (seq) => seq === ref.current,
    }),
    []
  );
}
