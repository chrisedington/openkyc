import { AlertTriangle, Camera, Check, FileText, RotateCcw, Upload, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { ApiError, uploadForm } from '../../lib/api.ts';
import { prepareForUpload } from '../../lib/images.ts';
import { useKeepFocus } from '../../lib/use-keep-focus.ts';
import { useAnnounceChange } from './announcer.tsx';
import {
  adviceFor,
  MAX_UPLOAD_BYTES,
  refusalOf,
  TOO_LARGE,
  type DocumentExpectation,
  type Feedback,
} from './capture-advice.ts';
import { flowClosed, problemText } from './flow.ts';

export type UploadSlot = 'id_front' | 'id_back' | 'proof_of_address' | 'corporate_document';

/** What a capture tells the page around it. */
export interface CaptureEvents {
  /** The server has stored an upload for this slot. */
  onUploaded: (slot: UploadSlot) => void;
  /** The server said the verification is no longer open: the page shows where it ended. */
  onClosed: () => void;
}

type Phase =
  | { kind: 'empty' }
  /** `read`: the server looks at it, which it does for photos; a PDF is only stored. */
  | { kind: 'sending'; preview: string | null; progress: number; read: boolean }
  | { kind: 'done'; preview: string | null; feedback: Feedback | null; kept: boolean; read: boolean }
  | { kind: 'error'; preview: string | null; message: string };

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
export function DocumentCapture(
  props: {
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
  } & CaptureEvents,
) {
  const inputId = useId();
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>(
    props.alreadyUploaded
      ? { kind: 'done', preview: null, feedback: null, kept: true, read: false }
      : { kind: 'empty' },
  );
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState('');
  const preview = phase.kind === 'empty' ? null : phase.preview;
  // The upload on its way, if any: there is only ever one, and leaving the screen stops it.
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  useEffect(() => () => inFlight.current?.abort(), []);

  const send = async (file: File) => {
    if (inFlight.current) return;
    const refusal = refusalOf(file, props.acceptPdf === true);
    if (refusal) {
      setPhase({ kind: 'error', preview: null, message: refusal });
      return;
    }
    const before = phase;
    const isImage = file.type.startsWith('image/');
    const nextPreview = isImage ? URL.createObjectURL(file) : null;
    const upload = new AbortController();
    inFlight.current = upload;
    setFileName(file.name);
    setPhase({ kind: 'sending', preview: nextPreview, progress: 0, read: isImage });
    try {
      const body = await prepareForUpload(file);
      if (body.size > MAX_UPLOAD_BYTES) throw new ApiError(413, 'too_large', TOO_LARGE);
      const form = new FormData();
      form.set('slot', props.slot);
      form.set('file', body, isImage ? 'photo.jpg' : file.name);
      const res = await uploadForm<{ feedback: Feedback }>(
        `/api/applicant/${props.token}/documents`,
        form,
        (p) => setPhase((current) => (current.kind === 'sending' ? { ...current, progress: p } : current)),
        { signal: upload.signal },
      );
      setPhase({
        kind: 'done',
        preview: nextPreview,
        feedback: res.feedback,
        kept: adviceFor(res.feedback, props.expects).length === 0,
        read: isImage,
      });
      props.onUploaded(props.slot);
    } catch (error) {
      if (upload.signal.aborted) {
        // Cancelled: back to what the server still has. The earlier preview has been let go of.
        setPhase(before.kind === 'done' ? { ...before, preview: null } : { kind: 'empty' });
        return;
      }
      if (flowClosed(error)) props.onClosed();
      setPhase({ kind: 'error', preview: nextPreview, message: problemText(error) });
    } finally {
      if (inFlight.current === upload) inFlight.current = null;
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
  // "Looks good" is only said of a photo the server looked at and found nothing wrong with.
  const looksGood = phase.kind === 'done' && phase.read && phase.feedback !== null && advice.length === 0;
  const sendingLabel =
    phase.kind !== 'sending'
      ? ''
      : phase.progress < 1
        ? 'Uploading…'
        : phase.read
          ? 'Reading your document…'
          : 'Saving…';

  // What sighted people see on the photo, said to screen readers. A failure is an alert of its own.
  useAnnounceChange(
    phase.kind === 'sending'
      ? sendingLabel
      : phase.kind === 'done' && phase.feedback
        ? phase.kept
          ? `${props.title}: ${looksGood ? 'looks good' : 'uploaded'}`
          : `This photo may be hard to check. ${advice.join(' ')}`
        : null,
  );
  const retakeRef = useRef<HTMLButtonElement>(null);
  const buttonsRef = useRef<HTMLDivElement>(null);
  // Focus comes back to the way in the person used: on a phone there are two, the camera and a file.
  const pressed = useRef<'take-photo' | 'choose-file'>('choose-file');
  const keepFocus = useKeepFocus(
    () =>
      retakeRef.current ??
      buttonsRef.current?.querySelector<HTMLElement>(`[data-testid$="-${pressed.current}"]`) ??
      buttonsRef.current?.querySelector('button'),
  );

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
          if (!sending) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={
          phase.kind === 'empty' ? () => pick(isTouch() ? cameraRef.current : fileRef.current) : undefined
        }
        data-testid={`capture-${props.slot}-frame`}
        className={`relative flex aspect-[1.58] w-full items-center justify-center overflow-hidden rounded-2xl border transition-colors duration-200 ${
          dragging && !sending
            ? 'border-dashed border-brand bg-brand-soft'
            : phase.kind === 'empty'
              ? 'cursor-pointer border-dashed border-border-strong bg-surface-2 hover:bg-ink-100/60 active:bg-ink-100'
              : phase.preview
                ? 'border-transparent bg-ink-950'
                : 'border-border bg-surface-2'
        }`}
      >
        {phase.kind === 'empty' && (
          <div className="flex flex-col items-center gap-3 px-6 text-center">
            {props.illustration}
            <div>
              <p className="text-[15px] font-semibold text-ink-950">{props.title}</p>
              <p className="body-pretty mt-0.5 text-[13px] leading-relaxed text-ink-500">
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
              <FileText size={34} strokeWidth={1.5} className="text-ink-500" aria-hidden />
              <span className="max-w-[24ch] truncate text-[13px]">
                {phase.kind === 'error' ? props.title : fileName || props.title}
              </span>
            </div>
          ))}

        {phase.kind === 'sending' && (
          <div className="absolute inset-0 overflow-hidden">
            <div className="absolute inset-0 bg-ink-950/45" />
            <div className="capture-scan absolute inset-x-0 h-1/4 bg-gradient-to-b from-transparent via-verdigris-300/45 to-transparent" />
            <div className="absolute inset-x-4 bottom-4 rounded-xl bg-ink-950/75 px-3.5 py-2.5 text-white backdrop-blur">
              <div className="flex items-center justify-between text-[13px] font-medium">
                <span>{sendingLabel}</span>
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
            className="capture-pop absolute top-3 right-3 flex items-center gap-1.5 rounded-full bg-approved px-2.5 py-1 text-[12.5px] font-medium text-white shadow-lg"
            data-testid={`capture-${props.slot}-done`}
          >
            <Check size={13} strokeWidth={2.5} aria-hidden /> {looksGood ? 'Looks good' : 'Uploaded'}
          </span>
        )}
      </div>

      {needsRetake && phase.kind === 'done' && (
        <div
          className="fade-in rounded-xl border border-review/25 bg-review-soft px-3.5 py-3"
          data-testid={`capture-${props.slot}-retake-advice`}
        >
          <p className="flex items-center gap-1.5 text-[14px] font-semibold text-review">
            <AlertTriangle size={15} aria-hidden /> This photo may be hard to check
          </p>
          <ul
            id={`${inputId}-advice`}
            className="mt-1.5 space-y-0.5 text-[13px] leading-relaxed text-ink-700"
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
              className="btn-press flex min-h-11 items-center gap-1.5 rounded-xl bg-ink-950 px-4 text-[14px] font-medium text-white hover:bg-ink-800"
            >
              <RotateCcw size={14} aria-hidden /> Retake
            </button>
            <button
              type="button"
              onClick={() => setPhase({ ...phase, kept: true })}
              data-testid={`capture-${props.slot}-keep`}
              className="btn-press min-h-11 rounded-xl px-4 text-[14px] font-medium text-ink-700 hover:bg-white/70"
            >
              Use it anyway
            </button>
          </div>
        </div>
      )}

      {phase.kind === 'error' && (
        <p
          className="fade-in rounded-xl bg-declined-soft px-3.5 py-2.5 text-[13px] leading-snug text-declined"
          role="alert"
          data-testid={`capture-${props.slot}-error`}
        >
          {phase.message}
        </p>
      )}

      {/* One way out while a file is on its way; the ways in come back when it lands or is stopped. */}
      {!needsRetake && (
        <div className={empty && touch ? 'flex flex-col items-center gap-1' : 'flex gap-2'} ref={buttonsRef}>
          {sending ? (
            <CaptureButton
              look="secondary"
              onClick={() => inFlight.current?.abort()}
              testId={`capture-${props.slot}-cancel`}
              of={props.title}
              icon={<X size={15} aria-hidden />}
              label="Cancel upload"
            />
          ) : (
            <>
              {touch && (
                <CaptureButton
                  look={empty ? 'primary' : 'secondary'}
                  onClick={() => {
                    pressed.current = 'take-photo';
                    pick(cameraRef.current);
                  }}
                  testId={`capture-${props.slot}-take-photo`}
                  of={props.title}
                  icon={<Camera size={16} aria-hidden />}
                  label={
                    phase.kind === 'empty' ? 'Take a photo' : phase.kind === 'error' ? 'Try again' : 'Retake'
                  }
                />
              )}
              <CaptureButton
                look={empty ? (touch ? 'quiet' : 'primary') : 'secondary'}
                onClick={() => {
                  pressed.current = 'choose-file';
                  pick(fileRef.current);
                }}
                testId={`capture-${props.slot}-choose-file`}
                of={props.title}
                icon={empty && touch ? null : <Upload size={15} aria-hidden />}
                label={empty ? 'Choose a file' : 'Replace'}
              />
            </>
          )}
        </div>
      )}

      {props.note && (
        <p
          className="body-pretty text-[12.5px] leading-relaxed text-ink-500"
          data-testid={`capture-${props.slot}-note`}
        >
          {props.note}
        </p>
      )}
    </div>
  );
}

const LOOKS = {
  primary: 'min-h-12 w-full bg-ink-950 text-[15px] text-white hover:bg-ink-800',
  secondary: 'min-h-11 flex-1 border border-border-strong bg-white text-[14px] text-ink-800 hover:bg-ink-50',
  quiet: 'min-h-11 px-4 text-[14px] text-ink-700 hover:bg-ink-50 hover:text-ink-950',
} as const;

function CaptureButton(props: {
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
      onClick={props.onClick}
      data-testid={props.testId}
      className={`btn-press flex items-center justify-center gap-2 rounded-xl font-medium transition-colors ${LOOKS[props.look]}`}
    >
      {props.icon}
      {props.label}
    </button>
  );
}
