import { AlertTriangle, Camera, Check, FileText, RotateCcw, Upload } from 'lucide-react';
import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { ApiError, uploadForm } from '../../lib/api.ts';
import { prepareForUpload } from '../../lib/images.ts';
import { useKeepFocus } from '../../lib/use-keep-focus.ts';
import { useAnnounceChange } from './announcer.tsx';

export type UploadSlot = 'id_front' | 'id_back' | 'proof_of_address' | 'corporate_document';

interface Feedback {
  readable: boolean;
  problems: string[];
  /** What the server found on an identity document photo; null when it did not look. */
  found: { mrz: boolean; barcode: boolean; portrait: boolean } | null;
}

/** What a photo must show for this side of this document to be checkable. */
export type DocumentExpectation = 'mrz' | 'portrait' | 'code';

const MISSING_COPY: Record<DocumentExpectation, string> = {
  mrz: 'We couldn’t read the two lines of code at the bottom of the page. Make sure they are in view and sharp.',
  portrait: 'We couldn’t find your photo on the card. Make sure the front of the card is in view.',
  code: 'We couldn’t read the barcode or the lines of code. Make sure they are in view and sharp.',
};

/** The advice for a photo, or none when it can be checked. */
function adviceFor(feedback: Feedback, expects: DocumentExpectation | undefined): string[] {
  const problems = feedback.problems.map((p) => PROBLEM_COPY[p] ?? p);
  const found = feedback.found;
  const missing =
    expects && found
      ? expects === 'mrz'
        ? !found.mrz
        : expects === 'portrait'
          ? !found.portrait
          : !found.mrz && !found.barcode
      : false;
  if (missing && expects) return [...problems, MISSING_COPY[expects]];
  if (problems.length > 0) return problems;
  return feedback.readable
    ? []
    : ['We could not find the document in this photo. Make sure all of it is in view, flat and in focus.'];
}

type Phase =
  | { kind: 'empty' }
  | { kind: 'sending'; preview: string | null; progress: number }
  | { kind: 'done'; preview: string | null; feedback: Feedback | null; kept: boolean }
  | { kind: 'error'; preview: string | null; message: string };

const PROBLEM_COPY: Record<string, string> = {
  blurry: 'It looks blurry. Hold steady and let the camera focus.',
  too_dark: 'It is too dark. Move somewhere brighter.',
  too_bright: 'It is too bright. Move out of direct light.',
  glare: 'There is glare on it. Tilt it away from the light.',
  low_resolution: 'It is too small. Move closer so the document fills the photo.',
};

function pick(input: HTMLInputElement | null) {
  if (input) {
    input.value = '';
    input.click();
  }
}

const isTouch = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/**
 * One document photo: take it or pick a file, see it upload, and hear straight away whether the
 * server could read it. The server keeps every upload and uses the newest, so a retake is just
 * another upload.
 */
export function DocumentCapture(props: {
  token: string;
  slot: UploadSlot;
  title: string;
  description: string;
  illustration: ReactNode;
  acceptPdf?: boolean;
  /** What the photo must show; without it, any readable photo is accepted. */
  expects?: DocumentExpectation;
  /** One line under the buttons on what happens to the upload. */
  note?: string;
  /** The server already has an upload for this slot, e.g. after a page reload. */
  alreadyUploaded: boolean;
  onUploaded: () => void;
}) {
  const inputId = useId();
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>(
    props.alreadyUploaded ? { kind: 'done', preview: null, feedback: null, kept: true } : { kind: 'empty' },
  );
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState('');
  const preview = phase.kind === 'empty' ? null : phase.preview;

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const send = async (file: File) => {
    const isImage = file.type.startsWith('image/');
    const nextPreview = isImage ? URL.createObjectURL(file) : null;
    setFileName(file.name);
    setPhase({ kind: 'sending', preview: nextPreview, progress: 0 });
    try {
      const body = await prepareForUpload(file);
      const form = new FormData();
      form.set('slot', props.slot);
      form.set('file', body, isImage ? 'photo.jpg' : file.name);
      const res = await uploadForm<{ feedback: Feedback }>(
        `/api/applicant/${props.token}/documents`,
        form,
        (p) => setPhase((current) => (current.kind === 'sending' ? { ...current, progress: p } : current)),
      );
      setPhase({
        kind: 'done',
        preview: nextPreview,
        feedback: res.feedback,
        kept: adviceFor(res.feedback, props.expects).length === 0,
      });
      props.onUploaded();
    } catch (error) {
      setPhase({
        kind: 'error',
        preview: nextPreview,
        message: error instanceof ApiError ? error.message : 'Something went wrong. Please try again.',
      });
    }
  };

  const onFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (file) void send(file);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    onFiles(e.dataTransfer.files);
  };

  const accept = `image/jpeg,image/png,image/webp${props.acceptPdf ? ',application/pdf' : ''}`;
  const needsRetake = phase.kind === 'done' && phase.feedback && !phase.kept;
  const advice = phase.kind === 'done' && phase.feedback ? adviceFor(phase.feedback, props.expects) : [];
  const sending = phase.kind === 'sending';
  const empty = phase.kind === 'empty' || phase.kind === 'error';
  const touch = isTouch();

  // What sighted people see on the photo, said to screen readers. A failure is an alert of its own.
  useAnnounceChange(
    phase.kind === 'sending'
      ? phase.progress < 1
        ? 'Uploading…'
        : 'Reading your document…'
      : phase.kind === 'done' && phase.feedback
        ? phase.kept
          ? `${props.title}: ${advice.length === 0 ? 'looks good' : 'uploaded'}`
          : `This photo may be hard to check. ${advice.join(' ')}`
        : null,
  );
  const retakeRef = useRef<HTMLButtonElement>(null);
  const buttonsRef = useRef<HTMLDivElement>(null);
  const keepFocus = useKeepFocus(() => retakeRef.current ?? buttonsRef.current?.querySelector('button'));

  return (
    <div className="space-y-2.5" data-testid={`capture-${props.slot}`} {...keepFocus}>
      <input
        ref={cameraRef}
        id={`${inputId}-camera`}
        type="file"
        accept="image/*"
        capture="environment"
        aria-hidden
        className="sr-only"
        tabIndex={-1}
        data-testid={`capture-${props.slot}-camera-input`}
        onChange={(e) => onFiles(e.target.files)}
      />
      <input
        ref={fileRef}
        id={`${inputId}-file`}
        type="file"
        accept={accept}
        aria-hidden
        className="sr-only"
        tabIndex={-1}
        data-testid={`capture-${props.slot}-file-input`}
        onChange={(e) => onFiles(e.target.files)}
      />

      {/* The whole frame opens the camera or the files too; the buttons below are the way in by keyboard. */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={
          phase.kind === 'empty' ? () => pick(isTouch() ? cameraRef.current : fileRef.current) : undefined
        }
        data-testid={`capture-${props.slot}-frame`}
        className={`relative flex aspect-[1.58] w-full items-center justify-center overflow-hidden rounded-2xl border transition-colors duration-200 ${
          phase.kind === 'empty'
            ? `cursor-pointer border-dashed ${dragging ? 'border-brand bg-brand-soft' : 'border-border-strong bg-surface-2 hover:bg-ink-100/60'}`
            : phase.preview
              ? 'border-transparent bg-ink-950'
              : 'border-border bg-surface-2'
        }`}
      >
        {phase.kind === 'empty' && (
          <div className="flex flex-col items-center gap-3 px-6 text-center">
            {props.illustration}
            <div>
              <p className="text-[14px] font-semibold text-ink-950">{props.title}</p>
              <p className="body-pretty mt-0.5 text-[12.5px] leading-relaxed text-ink-500">
                {props.description}
              </p>
            </div>
          </div>
        )}

        {phase.kind !== 'empty' &&
          (preview ? (
            <img src={preview} alt="" className="absolute inset-0 size-full object-contain" />
          ) : (
            <div className="flex flex-col items-center gap-2 text-ink-500">
              <FileText size={34} strokeWidth={1.5} className="text-ink-500" />
              <span className="max-w-[24ch] truncate text-[12.5px]">{fileName || 'Your document'}</span>
            </div>
          ))}

        {phase.kind === 'sending' && (
          <div className="absolute inset-0 overflow-hidden">
            <div className="absolute inset-0 bg-ink-950/45" />
            <div className="capture-scan absolute inset-x-0 h-1/4 bg-gradient-to-b from-transparent via-verdigris-300/45 to-transparent" />
            <div className="absolute inset-x-4 bottom-4 rounded-xl bg-ink-950/75 px-3.5 py-2.5 text-white backdrop-blur">
              <div className="flex items-center justify-between text-[12.5px] font-medium">
                <span>{phase.progress < 1 ? 'Uploading…' : 'Reading your document…'}</span>
                {phase.progress < 1 && (
                  <span className="tabular text-white/70">{Math.round(phase.progress * 100)}%</span>
                )}
              </div>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-verdigris-300 transition-[width] duration-200"
                  style={{ width: `${Math.max(6, phase.progress * 100)}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {phase.kind === 'done' && !needsRetake && (
          <span
            className="capture-pop absolute top-3 right-3 flex items-center gap-1.5 rounded-full bg-approved px-2.5 py-1 text-[12px] font-medium text-white shadow-lg"
            data-testid={`capture-${props.slot}-done`}
          >
            <Check size={13} strokeWidth={2.5} />{' '}
            {phase.feedback && advice.length === 0 ? 'Looks good' : 'Uploaded'}
          </span>
        )}
      </div>

      {needsRetake && phase.kind === 'done' && (
        <div
          className="fade-in rounded-xl border border-review/25 bg-review-soft px-3.5 py-3"
          data-testid={`capture-${props.slot}-retake-advice`}
        >
          <p className="flex items-center gap-1.5 text-[13px] font-semibold text-review">
            <AlertTriangle size={14} /> This photo may be hard to check
          </p>
          <ul
            id={`${inputId}-advice`}
            className="mt-1.5 space-y-0.5 text-[12.5px] leading-relaxed text-ink-700"
          >
            {advice.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2">
            <button
              ref={retakeRef}
              type="button"
              aria-label={`Retake: ${props.title}`}
              // Focus lands here as the advice appears, which can cut the advice off: say it again.
              aria-describedby={`${inputId}-advice`}
              onClick={() => pick(isTouch() ? cameraRef.current : fileRef.current)}
              data-testid={`capture-${props.slot}-retake`}
              className="btn-press flex items-center gap-1.5 rounded-lg bg-ink-950 px-3 py-2 text-[12.5px] font-medium text-white hover:bg-ink-800"
            >
              <RotateCcw size={13} /> Retake
            </button>
            <button
              type="button"
              onClick={() => setPhase({ ...phase, kept: true })}
              data-testid={`capture-${props.slot}-keep`}
              className="btn-press rounded-lg px-3 py-2 text-[12.5px] font-medium text-ink-700 hover:bg-white/70"
            >
              Use it anyway
            </button>
          </div>
        </div>
      )}

      {phase.kind === 'error' && (
        <p
          className="fade-in rounded-xl bg-declined-soft px-3.5 py-2.5 text-[12.5px] text-declined"
          role="alert"
          data-testid={`capture-${props.slot}-error`}
        >
          {phase.message}
        </p>
      )}

      {/* Kept while a photo is sending, so the button the person pressed keeps focus. */}
      {!needsRetake && (
        <div className={empty && touch ? 'flex flex-col items-center gap-1' : 'flex gap-2'} ref={buttonsRef}>
          {touch && (
            <CaptureButton
              busy={sending}
              look={empty ? 'primary' : 'secondary'}
              onClick={() => pick(cameraRef.current)}
              testId={`capture-${props.slot}-take-photo`}
              of={props.title}
              icon={<Camera size={15} />}
              label={phase.kind === 'empty' ? 'Take a photo' : 'Retake'}
            />
          )}
          <CaptureButton
            busy={sending}
            look={empty ? (touch ? 'quiet' : 'primary') : 'secondary'}
            onClick={() => pick(fileRef.current)}
            testId={`capture-${props.slot}-choose-file`}
            of={props.title}
            icon={empty && touch ? null : <Upload size={15} />}
            label={empty ? 'Choose a file' : 'Replace'}
          />
        </div>
      )}

      {props.note && (
        <p
          className="body-pretty text-[12px] leading-relaxed text-ink-500"
          data-testid={`capture-${props.slot}-note`}
        >
          {props.note}
        </p>
      )}
    </div>
  );
}

const LOOKS = {
  primary: 'h-12 w-full bg-ink-950 text-[14px] text-white hover:bg-ink-800',
  secondary: 'h-10 flex-1 border border-border bg-white text-[13px] text-ink-800 hover:bg-ink-50',
  quiet: 'h-9 px-3 text-[13px] text-ink-600 hover:bg-ink-50 hover:text-ink-950',
} as const;

function CaptureButton(props: {
  /** A photo is sending: the button stays focusable, so focus is not lost, but does nothing. */
  busy: boolean;
  look: keyof typeof LOOKS;
  onClick: () => void;
  testId: string;
  /** The document it is for, so two slots on one screen are told apart when heard. */
  of: string;
  icon: ReactNode | null;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-label={`${props.label}: ${props.of}`}
      aria-disabled={props.busy || undefined}
      onClick={props.busy ? undefined : props.onClick}
      data-testid={props.testId}
      className={`btn-press flex items-center justify-center gap-2 rounded-xl font-medium transition-colors aria-disabled:pointer-events-none aria-disabled:opacity-50 ${LOOKS[props.look]}`}
    >
      {props.icon}
      {props.label}
    </button>
  );
}
