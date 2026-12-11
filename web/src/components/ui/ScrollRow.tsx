import { useCallback, useEffect, useState, Children, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * A row that scrolls sideways (one line, no scrollbar) with ‹ › arrows that appear only when some
 * items are hidden. The mouse wheel also slides the row while the pointer is over it.
 */
export function ScrollRow({ label, className = '', children }: {
  /** Accessible name of the row, e.g. "Categories" */
  label: string;
  /** Extra classes for the scrolling row (gap, padding) */
  className?: string;
  children: ReactNode;
}) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const update = useCallback(() => {
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setEdge(p => (p.left === left && p.right === right ? p : { left, right }));
  }, [el]);
  const count = Children.count(children);

  useEffect(() => {
    if (!el) return;
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (ro) { ro.observe(el); Array.from(el.children).forEach(c => ro.observe(c)); }
    // Mouse wheel (up / down) slides the row, until it reaches an end — then the page scrolls as usual
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
      const atStart = el.scrollLeft <= 0 && e.deltaY < 0;
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && e.deltaY > 0;
      if (atStart || atEnd) return;
      e.preventDefault();
      el.scrollBy({ left: e.deltaY, behavior: 'instant' as ScrollBehavior });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { ro?.disconnect(); el.removeEventListener('wheel', onWheel); };
  }, [el, count, update]);

  const slide = (dir: 1 | -1) => el?.scrollBy({ left: dir * Math.max(200, el.clientWidth * 0.7), behavior: 'smooth' });
  const arrows = edge.left || edge.right;
  const arrowCls = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-canvas text-ink/70 shadow-sm transition hover:text-ink disabled:opacity-30';

  return (
    <div className="flex items-center gap-1.5">
      {arrows && (
        <button type="button" aria-label={`Scroll ${label.toLowerCase()} left`} disabled={!edge.left} onClick={() => slide(-1)} className={arrowCls}>
          <ChevronLeft size={15} />
        </button>
      )}
      <div ref={setEl} onScroll={update} role="group" aria-label={label} className={`flex min-w-0 flex-1 overflow-x-auto scroll-smooth scrollbar-hide ${className}`}>
        {children}
      </div>
      {arrows && (
        <button type="button" aria-label={`Scroll ${label.toLowerCase()} right`} disabled={!edge.right} onClick={() => slide(1)} className={arrowCls}>
          <ChevronRight size={15} />
        </button>
      )}
    </div>
  );
}
