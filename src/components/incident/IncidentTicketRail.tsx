import { RefreshCw, Ticket } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { useIncidentTicketRail } from '@/hooks/incident/useIncidentTicketRail';

interface IncidentTicketRailProps {
  selectedIncidentId: string;
}

// Ticket-numbers-only navigation rail; fetching lives in useIncidentTicketRail.
// Display only — strips the client prefix ("BHU-065" -> "065").
const formatTicketNumber = (ticketId: string) => ticketId.replace(/^[^-]*-/, '');

// Fixed card length, in tickets — the same for every selection and
// unaffected by page scroll or screen height (see foldSpacerRef for how
// rows that land below the fold stay reachable).
const VISIBLE_ROWS = 17;
// One ticket row: min-h-12 (48px) + its 1px border-b. Keep in sync with
// the row button's classes below.
const ROW_HEIGHT_PX = 49;
// The list's pt-2.
const LIST_TOP_PADDING_PX = 8;
const LIST_MAX_HEIGHT_PX = LIST_TOP_PADDING_PX + VISIBLE_ROWS * ROW_HEIGHT_PX;
// The Layout's fixed top bar (pt-20).
const APP_HEADER_PX = 80;
// Breathing room kept between the selected ticket and the screen's bottom.
const SCREEN_EDGE_GAP_PX = 8;

const IncidentTicketRail = ({ selectedIncidentId }: IncidentTicketRailProps) => {
  const navigate = useNavigate();
  const { tickets, isLoading, error, retry } = useIncidentTicketRail(selectedIncidentId);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement | null>(null);

  // Tickets remaining (incl. selected) through the list's end needed before
  // top-aligning; at or below this, pin to the list's actual end instead.
  const TOP_ALIGN_THRESHOLD = 10;

  const selectedIndex = tickets.findIndex((t) => t.id === selectedIncidentId);
  const remainingInclusive = selectedIndex === -1 ? 0 : tickets.length - selectedIndex;
  const isTopAligning = remainingInclusive > TOP_ALIGN_THRESHOLD;

  // While refetching because the open ticket wasn't in the cached list yet,
  // show the skeleton instead of a stale list with nothing highlighted.
  const showSkeleton = tickets.length === 0 || (isLoading && selectedIndex === -1);

  // Tracks which ticket we've already positioned for, so the "already
  // visible" check below only runs once per new selection — not again when
  // the same selection's ticket list refetches.
  const lastSelectionRef = useRef<string>();

  // Blank space after the last ticket, as tall as the part of the card below
  // the screen edge (at the page top, before it sticks, or on short screens),
  // so the list itself can scroll its last tickets into view.
  const foldSpacerRef = useRef<HTMLDivElement>(null);

  // Set on a new selection until the user's next input; while set, page
  // moves (e.g. ScrollToTop running after the rail positions) keep the
  // selected ticket on screen.
  const keepSelectedOnScreenRef = useRef(false);

  // Card height when top-aligning a ticket with fewer than VISIBLE_ROWS left,
  // so it sits at the top with no blank space after the last ticket;
  // `undefined` = full fixed length.
  const shrunkHeightRef = useRef<number>();

  const syncFoldSpacer = (container: HTMLDivElement) => {
    const spacer = foldSpacerRef.current;
    if (!spacer) return;
    const spacerPx = spacer.offsetHeight;
    // The card's bottom as if there were no spacer — so the spacer never
    // feeds back into its own size on a short, non-scrolling list.
    const naturalHeight = Math.min(LIST_MAX_HEIGHT_PX, shrunkHeightRef.current ?? Infinity, container.scrollHeight - spacerPx);
    const naturalBottom = container.getBoundingClientRect().top + naturalHeight;
    const hiddenPx = Math.max(0, Math.round(naturalBottom - (window.innerHeight - SCREEN_EDGE_GAP_PX)));
    if (hiddenPx !== spacerPx) spacer.style.height = `${hiddenPx}px`;
  };

  // Scrolls the list (never the page) just enough that the selected ticket
  // is within the on-screen part of the card.
  const revealSelected = (container: HTMLDivElement) => {
    const target = selectedRef.current;
    if (!target) return;
    const visibleBottom = Math.min(container.getBoundingClientRect().bottom, window.innerHeight - SCREEN_EDGE_GAP_PX);
    const overflow = target.getBoundingClientRect().bottom - visibleBottom;
    if (overflow > 0) container.scrollTop += overflow;
  };

  // Read from the long-lived listeners below without re-subscribing.
  const onViewportChange = (container: HTMLDivElement) => {
    syncFoldSpacer(container);
    if (keepSelectedOnScreenRef.current) revealSelected(container);
  };
  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;

  // Returns a shrunk card to full length once the user scrolls it up; the
  // browser clamps scrollTop as it grows, so earlier tickets fill the space.
  const restoreFullLength = (container: HTMLDivElement) => {
    if (shrunkHeightRef.current === undefined) return;
    shrunkHeightRef.current = undefined;
    container.style.height = '';
    syncFoldSpacer(container);
  };
  const restoreFullLengthRef = useRef(restoreFullLength);
  restoreFullLengthRef.current = restoreFullLength;

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    // Capture phase: catches whichever ancestor actually scrolls the page.
    const onScroll = (e: Event) => {
      if (e.target !== container) onViewportChangeRef.current(container);
    };
    const onResize = () => onViewportChangeRef.current(container);
    const onUserInput = () => {
      keepSelectedOnScreenRef.current = false;
    };
    // User scrolling the card up (scrollbar is hidden, so no drag); scrolling
    // down keeps the shrunk card — there's nothing further below to reveal.
    const restore = () => restoreFullLengthRef.current(container);
    const onRailWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) restore();
    };
    let touchStartY: number | null = null;
    const onRailTouchStart = (e: TouchEvent) => {
      touchStartY = e.touches[0]?.clientY ?? null;
    };
    const onRailTouchMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY;
      // Finger moving down = content scrolling up.
      if (touchStartY !== null && y !== undefined && y > touchStartY) restore();
    };
    const onRailKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home') restore();
    };

    container.addEventListener('wheel', onRailWheel, { passive: true });
    container.addEventListener('touchstart', onRailTouchStart, { passive: true });
    container.addEventListener('touchmove', onRailTouchMove, { passive: true });
    container.addEventListener('keydown', onRailKeyDown);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', onResize);
    window.addEventListener('wheel', onUserInput, { passive: true });
    window.addEventListener('touchmove', onUserInput, { passive: true });
    window.addEventListener('keydown', onUserInput);
    window.addEventListener('pointerdown', onUserInput);
    return () => {
      container.removeEventListener('wheel', onRailWheel);
      container.removeEventListener('touchstart', onRailTouchStart);
      container.removeEventListener('touchmove', onRailTouchMove);
      container.removeEventListener('keydown', onRailKeyDown);
      window.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('resize', onResize);
      window.removeEventListener('wheel', onUserInput);
      window.removeEventListener('touchmove', onUserInput);
      window.removeEventListener('keydown', onUserInput);
      window.removeEventListener('pointerdown', onUserInput);
    };
  }, []);

  // Keeps the open ticket in view: > TOP_ALIGN_THRESHOLD left → aligned to
  // the top; otherwise pinned to the list's end, unless already visible
  // with no length change. Synchronous, so no in-between frame paints.
  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    const target = selectedRef.current;
    if (!container || !target || tickets.length === 0) return;

    // Not target.offsetTop — the Card, not this container, is its
    // offsetParent, which would overshoot by the header's height.
    const targetOffsetInContainer = Math.round(target.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop);
    const spacerPx = foldSpacerRef.current?.offsetHeight ?? 0;
    const contentFromTarget = container.scrollHeight - spacerPx - targetOffsetInContainer;
    const desiredHeight = isTopAligning && contentFromTarget < LIST_MAX_HEIGHT_PX ? contentFromTarget : undefined;

    keepSelectedOnScreenRef.current = true;

    if (lastSelectionRef.current !== selectedIncidentId) {
      lastSelectionRef.current = selectedIncidentId;
      if (!isTopAligning && desiredHeight === shrunkHeightRef.current) {
        syncFoldSpacer(container);
        const targetRect = target.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const visibleTop = Math.max(containerRect.top, APP_HEADER_PX);
        const visibleBottom = Math.min(containerRect.bottom, window.innerHeight - SCREEN_EDGE_GAP_PX);
        if (targetRect.top >= visibleTop && targetRect.bottom <= visibleBottom) return;
      }
    }

    shrunkHeightRef.current = desiredHeight;
    container.style.height = desiredHeight !== undefined ? `${desiredHeight}px` : '';
    syncFoldSpacer(container);
    container.scrollTop = isTopAligning ? targetOffsetInContainer : container.scrollHeight;
    revealSelected(container);
  }, [selectedIncidentId, tickets, isTopAligning]);

  const handleSelect = (incidentId: string) => {
    if (incidentId === selectedIncidentId) return;
    navigate(`/incident/${incidentId}`);
  };

  return (
    // No flex+max-h on this Card — a flex-grow child in it would stretch to
    // that cap even with shorter content. Cap lives on the scroll div below.
    <Card className="w-32 shrink-0 p-0 gap-0 sticky top-[5.25rem] overflow-hidden print:hidden">
      <div className="px-2 py-1.5 border-b bg-muted/40 text-center">
        <span className="text-[15px] text-center font-semibold text-muted-foreground tracking-wide">
          Ticket #
        </span>
      </div>

      <div
        ref={scrollContainerRef}
        // overscroll-contain: scrolling the list never scrolls the page,
        // even at its ends — the fold spacer handles reaching the last rows.
        className="overflow-y-auto overscroll-contain no-scrollbar flex flex-col pt-2"
        style={{ maxHeight: LIST_MAX_HEIGHT_PX }}
      >
        {!error && showSkeleton && (
          // 40 so it reliably overflows max-h and fills the card, since the
          // container now shrinks to fit a short skeleton list otherwise.
          <div className="flex flex-col gap-1.5 p-2">
            {Array.from({ length: 40 }).map((_, i) => (
              <div key={i} className="h-9 rounded-md bg-muted animate-pulse" />
            ))}
          </div>
        )}

        {error && tickets.length === 0 && !isLoading && (
          <div className="flex flex-col items-center gap-2 py-4 px-2 text-center">
            <p className="text-[11px] text-muted-foreground leading-tight">Failed to load</p>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={retry}
              aria-label="Retry loading tickets"
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>
        )}

        {!showSkeleton && tickets.map((ticket) => {
          const isSelected = ticket.id === selectedIncidentId;
          return (
            <button
              key={ticket.id}
              ref={isSelected ? selectedRef : undefined}
              type="button"
              title={ticket.ticket_id}
              onClick={() => handleSelect(ticket.id)}
              aria-current={isSelected ? 'true' : undefined}
              className={cn(
                'shrink-0 min-h-12 w-full flex items-center justify-center gap-2 pl-2 pr-3 py-3.5 border-l-4 border-b border-b-border text-sm transition-colors duration-150',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                isSelected
                  ? 'border-l-primary bg-primary/10 text-primary font-semibold'
                  : 'border-l-transparent text-foreground hover:bg-muted/50'
              )}
            >
              <Ticket className={cn('h-3.5 w-3.5 shrink-0', isSelected ? 'text-primary' : 'text-muted-foreground')} />
              <span>{formatTicketNumber(ticket.ticket_id)}</span>
            </button>
          );
        })}

        <div ref={foldSpacerRef} aria-hidden="true" className="shrink-0" style={{ height: 0 }} />
      </div>
    </Card>
  );
};

export default IncidentTicketRail;
