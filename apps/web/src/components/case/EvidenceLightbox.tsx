import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, ImageOff, X } from 'lucide-react';
import {
  evidenceFileUrl,
  isImage,
  OpenPhotoContext,
  type OpenPhoto,
  type PhotoLoad,
} from './EvidenceFile.tsx';
import type { EvidenceRow } from './types.ts';

/** Moves the viewer: one photo back or on, or to either end. */
type Step = (to: -1 | 1 | 'first' | 'last') => void;

/** How far a finger has to travel sideways for a swipe to move to the next photo. */
const SWIPE_PX = 48;

/**
 * The case page's one photo viewer. Any photo on the page opens it, and previous and next go
 * through every photo on the case in citation order, the order `evidence` arrives in, whichever
 * section the photo was opened from.
 */
export function EvidenceLightboxProvider({
  caseId,
  evidence,
  children,
}: {
  caseId: string;
  evidence: EvidenceRow[];
  children: ReactNode;
}) {
  // Held by id, not position: the page refreshes the case while it changes, and a photo keeps its id.
  const [shownId, setShownId] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const open = useCallback<OpenPhoto>((evidenceId, from) => {
    opener.current = from;
    setShownId(evidenceId);
  }, []);

  const photos = evidence.filter(isImage);
  const index = photos.findIndex((p) => p.id === shownId);
  const photo = photos[index];
  const step: Step = (to) => {
    const next = to === 'first' ? photos[0] : to === 'last' ? photos.at(-1) : photos[index + to];
    if (next) setShownId(next.id);
  };

  return (
    <OpenPhotoContext value={open}>
      {children}
      {photo && (
        <EvidenceLightbox
          caseId={caseId}
          photo={photo}
          position={index + 1}
          count={photos.length}
          onStep={step}
          onClose={() => setShownId(null)}
          opener={opener}
        />
      )}
    </OpenPhotoContext>
  );
}

/**
 * The photo at full size, over the whole page. Only the photo on screen is loaded: each load is a
 * view in the case's audit log, so the ones either side are not fetched ahead of the reviewer.
 */
function EvidenceLightbox({
  caseId,
  photo,
  position,
  count,
  onStep,
  onClose,
  opener,
}: {
  caseId: string;
  photo: EvidenceRow;
  position: number;
  count: number;
  onStep: Step;
  onClose: () => void;
  opener: RefObject<HTMLElement | null>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const swipe = useRef<{ x: number; y: number; pinched: boolean } | null>(null);
  const titleId = useId();
  const url = evidenceFileUrl(caseId, photo.id);

  useEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    const back = opener.current;
    el.showModal();
    closeButton.current?.focus();
    // Focus goes back to the photo the reviewer opened, which Safari does not focus on a click.
    return () => {
      if (el.open) el.close();
      if (back?.isConnected) back.focus();
    };
  }, [opener]);

  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const to = ({ ArrowLeft: -1, ArrowRight: 1, Home: 'first', End: 'last' } as const)[event.key];
    if (to === undefined) return;
    event.preventDefault();
    onStep(to);
  };

  // A swipe with one finger moves between photos; two fingers are a pinch, and zoom instead.
  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') return;
    if (event.isPrimary) swipe.current = { x: event.clientX, y: event.clientY, pinched: false };
    else if (swipe.current) swipe.current.pinched = true;
  };
  const onPointerUp = (event: PointerEvent) => {
    const from = swipe.current;
    if (!event.isPrimary || !from) return;
    swipe.current = null;
    const dx = event.clientX - from.x;
    if (!from.pinched && Math.abs(dx) > SWIPE_PX && Math.abs(dx) > 2 * Math.abs(event.clientY - from.y)) {
      onStep(dx < 0 ? 1 : -1);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      aria-modal="true"
      tabIndex={-1}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // The browser can close it without asking first, as on a second Escape in a row.
      onClose={() => {
        if (!dialog.current?.open) onClose();
      }}
      onKeyDown={onKeyDown}
      data-testid="evidence-lightbox"
      className="fade-in fixed inset-0 m-0 size-full max-h-none max-w-none overflow-hidden border-0 bg-ink-950 p-0 text-white [--ring:var(--verdigris-300)] backdrop:bg-transparent"
    >
      <div className="flex size-full flex-col">
        <div className="flex items-center gap-2 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 sm:gap-3 sm:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-3 pl-1" aria-live="polite" aria-atomic="true">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-brand-soft font-mono text-[11px] font-semibold text-brand tabular">
              <span className="sr-only">Source </span>
              {photo.citationNumber}
            </span>
            <div className="min-w-0">
              <h2 id={titleId} className="truncate text-[14px] font-medium text-white">
                {photo.title}
              </h2>
              <p className="text-[12px] text-white/70 tabular">
                <span data-testid="evidence-lightbox-position">
                  {position} of {count}
                </span>
                {count > 1 && (
                  <span className="hidden lg:inline" aria-hidden>
                    {' '}
                    · <kbd className="font-mono">←</kbd> <kbd className="font-mono">→</kbd> to move
                  </span>
                )}
              </p>
            </div>
          </div>
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            aria-label="Open original in a new tab"
            title="Open original in a new tab, to zoom or download it"
            data-testid="evidence-lightbox-open-original"
            className="btn-press flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full px-3 text-[13px] font-medium text-white/90 hover:bg-white/10 hover:text-white sm:px-4"
          >
            <ExternalLink size={16} strokeWidth={1.75} aria-hidden />
            <span className="hidden sm:inline">Open original</span>
          </a>
          <button
            ref={closeButton}
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            data-testid="evidence-lightbox-close"
            className="btn-press flex size-11 shrink-0 items-center justify-center rounded-full text-white hover:bg-white/10"
          >
            <X size={20} strokeWidth={1.75} aria-hidden />
          </button>
        </div>

        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            className="min-h-0 flex-1 touch-pan-y touch-pinch-zoom px-2 pb-2 sm:px-20 sm:pb-6"
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={() => {
              swipe.current = null;
            }}
          >
            <LargePhoto key={photo.id} url={url} alt={photo.title} />
          </div>
          {count > 1 && (
            <div className="flex items-center justify-between px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pointer-events-none sm:absolute sm:inset-x-0 sm:top-1/2 sm:-translate-y-1/2 sm:px-5 sm:py-0">
              <StepButton direction="prev" enabled={position > 1} onStep={onStep} />
              <StepButton direction="next" enabled={position < count} onStep={onStep} />
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}

/**
 * Previous or next. At either end it stays focusable and says it is unavailable, rather than being
 * disabled: a disabled button drops focus, and the arrow keys with it.
 */
function StepButton({
  direction,
  enabled,
  onStep,
}: {
  direction: 'prev' | 'next';
  enabled: boolean;
  onStep: Step;
}) {
  const Icon = direction === 'prev' ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      aria-label={direction === 'prev' ? 'Previous photo' : 'Next photo'}
      aria-disabled={!enabled || undefined}
      title={direction === 'prev' ? 'Previous photo (←)' : 'Next photo (→)'}
      onClick={() => {
        if (enabled) onStep(direction === 'prev' ? -1 : 1);
      }}
      data-testid={`evidence-lightbox-${direction}`}
      className={`pointer-events-auto flex size-12 items-center justify-center rounded-full backdrop-blur-sm transition-colors ${
        enabled
          ? 'btn-press bg-white/10 text-white hover:bg-white/20'
          : 'cursor-not-allowed bg-white/5 text-white/30'
      }`}
    >
      <Icon size={24} strokeWidth={1.75} aria-hidden />
    </button>
  );
}

/** One photo, fitted to the space. Keyed by photo, so each starts loading afresh. */
function LargePhoto({ url, alt }: { url: string; alt: string }) {
  const [state, setState] = useState<PhotoLoad>('loading');

  if (state === 'failed') {
    return (
      <div
        className="flex size-full flex-col items-center justify-center gap-2 px-6 text-center text-[13px] text-white/75"
        data-testid="evidence-lightbox-failed"
      >
        <ImageOff size={22} strokeWidth={1.75} aria-hidden />
        <p className="max-w-xs">The photo could not be shown. Open the original in a new tab to see why.</p>
      </div>
    );
  }
  return (
    <div className="relative flex size-full items-center justify-center">
      {state === 'loading' && (
        <div className="aspect-[3/2] max-h-full w-[min(100%,32rem)] animate-pulse rounded-2xl bg-white/[0.06]">
          <span className="sr-only">Loading the photo</span>
        </div>
      )}
      <img
        src={url}
        alt={alt}
        decoding="async"
        draggable={false}
        onLoad={() => setState('ready')}
        onError={() => setState('failed')}
        data-testid="evidence-lightbox-image"
        className={`absolute inset-0 size-full object-contain transition-opacity duration-300 ${
          state === 'ready' ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
}
