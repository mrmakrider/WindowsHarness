/**
 * virtualList.js — Virtualized chat-list windowing core (Phase 3 · T3.2).
 *
 * Given total item count, scroll position, viewport height and a fixed item
 * height, computes the slice of indices to render (with overscan) plus the
 * spacer offset so the UI renders a bounded number of nodes regardless of list
 * length. Pure math; DOM attachment is the UI's job.
 */

export function createVirtualList({ itemHeight = 24, overscan = 4 } = {}) {
  if (!Number.isFinite(itemHeight) || itemHeight <= 0) {
    throw new TypeError('itemHeight must be a positive number');
  }
  if (!Number.isFinite(overscan) || overscan < 0) {
    throw new TypeError('overscan must be a non-negative number');
  }

  function viewWindow({ total, scrollTop, viewportHeight } = {}) {
    const t = Math.max(0, Math.floor(Number(total) || 0));
    const vh = Math.max(0, Number(viewportHeight) || 0);
    const maxScroll = Math.max(0, t * itemHeight - vh);
    const st = Math.min(Math.max(0, Number(scrollTop) || 0), maxScroll);

    const firstVisible = Math.floor(st / itemHeight);
    const lastVisible = Math.ceil((st + vh) / itemHeight) - 1;
    const start = Math.max(0, firstVisible - overscan);
    const end = Math.min(t, lastVisible + overscan + 1);

    return {
      total: t,
      start,
      end,
      count: Math.max(0, end - start),
      offsetY: start * itemHeight,
      visibleStart: firstVisible,
      visibleEnd: Math.min(t, lastVisible),
    };
  }

  return {
    itemHeight,
    overscan,
    viewWindow,
    estimateHeight(total) {
      return Math.max(0, Math.floor(Number(total) || 0)) * itemHeight;
    },
  };
}
