export type DropPosition = 'before' | 'after' | 'swap';

export function getDropPosition(
  e: React.DragEvent<HTMLElement>,
  isGrid = false
): DropPosition {
  const rect = e.currentTarget.getBoundingClientRect();
  if (isGrid) {
    const x = e.clientX - rect.left;
    if (x < rect.width * 0.25) return 'before';
    if (x > rect.width * 0.75) return 'after';
    return 'swap';
  }
  const y = e.clientY - rect.top;
  if (y < rect.height * 0.25) return 'before';
  if (y > rect.height * 0.75) return 'after';
  return 'swap';
}

export function dropPositionToClass(pos: DropPosition | null, isGrid = false): string {
  if (!pos) return '';
  if (pos === 'swap') return 'drag-over';
  if (isGrid) return pos === 'before' ? 'drag-left' : 'drag-right';
  return pos === 'before' ? 'drag-top' : 'drag-bottom';
}

export function reorderList<T>(
  list: T[],
  sourceId: string,
  targetId: string,
  position: DropPosition,
  getId: (item: T) => string
): T[] | null {
  if (!sourceId || sourceId === targetId) return null;
  const next = [...list];
  const fromIdx = next.findIndex((item) => getId(item) === sourceId);
  const toIdx = next.findIndex((item) => getId(item) === targetId);
  if (fromIdx === -1 || toIdx === -1) return null;

  if (position === 'before' || position === 'after') {
    const [dragged] = next.splice(fromIdx, 1);
    const newToIdx = next.findIndex((item) => getId(item) === targetId);
    if (position === 'before') next.splice(newToIdx, 0, dragged);
    else next.splice(newToIdx + 1, 0, dragged);
  } else {
    const temp = next[fromIdx];
    next[fromIdx] = next[toIdx];
    next[toIdx] = temp;
  }
  return next;
}
