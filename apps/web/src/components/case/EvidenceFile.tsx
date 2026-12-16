import { createContext, useContext, useState } from 'react';
import { FileDown, ImageOff } from 'lucide-react';
import type { EvidenceRow } from './types.ts';

export const evidenceFileUrl = (caseId: string, evidenceId: string) =>
  `/api/v1/cases/${caseId}/evidence/${evidenceId}/file`;

export const isImage = (ev: EvidenceRow) => ev.hasFile && (ev.mimeType ?? '').startsWith('image/');

/** How far a photo has loaded. The thumbnail and the photo viewer show the same three states. */
export type PhotoLoad = 'loading' | 'ready' | 'failed';

/** Opens a photo in the case's photo viewer. `from` gets focus back when the viewer closes. */
export type OpenPhoto = (evidenceId: string, from: HTMLElement) => void;

/** Provided once per case page by `EvidenceLightboxProvider`. */
export const OpenPhotoContext = createContext<OpenPhoto | null>(null);

/**
 * A photo the applicant sent, shown where the reviewer reads about it. Each load is recorded in
 * the case's audit log by the server. Clicking it opens the case's photo viewer.
 */
export function EvidencePhoto({
  caseId,
  evidence,
  caption,
  tall = false,
}: {
  caseId: string;
  evidence: EvidenceRow;
  caption: string;
  tall?: boolean;
}) {
  const [state, setState] = useState<PhotoLoad>('loading');
  const openPhoto = useContext(OpenPhotoContext);
  if (!openPhoto) throw new Error('EvidencePhoto needs an EvidenceLightboxProvider above it.');
  const url = evidenceFileUrl(caseId, evidence.id);

  return (
    <figure className="min-w-0" data-testid={`evidence-photo-${evidence.citationNumber}`}>
      <button
        type="button"
        onClick={(event) => openPhoto(evidence.id, event.currentTarget)}
        aria-haspopup="dialog"
        title="View larger"
        data-testid={`open-evidence-photo-${evidence.citationNumber}`}
        className={`group relative block w-full cursor-zoom-in overflow-hidden rounded-xl border border-border bg-ink-100 ${
          tall ? 'aspect-[3/4]' : 'aspect-[3/2]'
        } ${state === 'loading' ? 'animate-pulse' : ''}`}
      >
        {state === 'failed' ? (
          <span className="flex size-full flex-col items-center justify-center gap-1.5 p-3 text-center text-[12px] text-ink-500">
            <ImageOff size={18} />
            The photo could not be shown. Open it to see why.
          </span>
        ) : (
          <img
            src={url}
            alt={caption}
            loading="lazy"
            onLoad={() => setState('ready')}
            onError={() => setState('failed')}
            className={`size-full object-cover transition-[opacity,transform] duration-300 group-hover:scale-[1.02] ${
              state === 'ready' ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}
      </button>
      <figcaption className="mt-1.5 flex items-center gap-1.5 text-[12px] text-ink-500">
        <span className="flex size-4 items-center justify-center rounded bg-brand-soft font-mono text-[9.5px] font-semibold text-brand tabular">
          {evidence.citationNumber}
        </span>
        <span className="truncate">{caption}</span>
      </figcaption>
    </figure>
  );
}

/** A file that is not a photo, such as a PDF bank statement: offered as a download. */
export function EvidenceDownload({ caseId, evidence }: { caseId: string; evidence: EvidenceRow }) {
  return (
    <a
      href={evidenceFileUrl(caseId, evidence.id)}
      data-testid={`evidence-download-${evidence.citationNumber}`}
      className="btn-press flex items-center gap-2.5 rounded-xl border border-border bg-white px-3 py-2.5 hover:bg-ink-50"
    >
      <FileDown size={16} className="shrink-0 text-ink-500" />
      <span className="min-w-0">
        <span className="block truncate font-medium text-ink-900">{evidence.title}</span>
        <span className="block text-[12px] text-ink-500">{evidence.mimeType ?? 'File'} · download</span>
      </span>
    </a>
  );
}
