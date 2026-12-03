// Pure. The page never scrolls on its own; a scroll box moves only inside itself.

/**
 * The new scroll position of a box (start of the view, `viewSize` long) that shows the item
 * [itemStart, itemStart + itemSize): unchanged when the item is already inside, else the
 * least move that shows it. An item taller than the view shows its start.
 */
export function nearestScroll(itemStart, itemSize, viewStart, viewSize) {
  const start = Math.max(0, itemStart);
  if (viewSize <= 0) return start;
  if (start < viewStart) return start;
  const end = start + itemSize;
  if (end > viewStart + viewSize) return Math.min(start, end - viewSize);
  return viewStart;
}
