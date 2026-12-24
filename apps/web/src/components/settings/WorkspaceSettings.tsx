import {
  DEFAULT_BRAND_COLOR,
  MIN_BRAND_CONTRAST,
  brandColorContrast,
  consentNotice,
  normalizeHexColor,
} from '@openkyc/core/browser';
import { Check, ExternalLink, ImagePlus, Loader2, Palette } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { apiFetch } from '../../lib/api.ts';
import { ApplicantHeader } from '../applicant/ApplicantShell.tsx';
import { ConfirmAction } from '../ConfirmAction.tsx';
import { LoadError, SkeletonList } from '../States.tsx';
import { attempt } from './failures.ts';
import { BTN_PRIMARY, BTN_SECONDARY, CONFIRM_TRIGGER, HINT, InlineError, INPUT, LABEL } from './ui.tsx';
import { useReloadable } from '../../lib/use-reloadable.ts';

interface Workspace {
  name: string;
  logo: string | null;
  brandColor: string;
  privacyPolicyUrl: string | null;
}

interface Draft {
  name: string;
  brandColor: string;
  privacyPolicyUrl: string;
}

const draftOf = (w: Workspace): Draft => ({
  name: w.name,
  brandColor: w.brandColor,
  privacyPolicyUrl: w.privacyPolicyUrl ?? '',
});

const SWATCHES = ['#0E7A6D', '#1D4ED8', '#7C3AED', '#BE123C', '#C2410C', '#111827'];

/** How long "Saved" stays beside the button. */
const SAVED_MS = 2500;
const CONFIRM_FIRST = 'Confirm it is you first, at the top of this page.';

interface Props {
  meRole: string;
  stepUpOk: boolean;
  onStepUpNeeded: () => void;
  onSaved: () => void;
  /** Whether the form holds edits that are not saved yet, so the page can say so on its tab. */
  onUnsavedChange?: (unsaved: boolean) => void;
}

/**
 * How the workspace presents itself to the people it verifies, with a preview of the top of the
 * applicant page. Changes need an admin who has confirmed it is them; the server re-checks both.
 */
export function WorkspaceSettings(props: Props) {
  const { data, failed, reload } = useReloadable<{ workspace: Workspace }>('/api/v1/workspace');
  if (!data) {
    return (
      <div className="surface-card">
        {failed ? (
          <LoadError what="The workspace settings" onRetry={reload} testId="workspace-load-error" />
        ) : (
          <div data-testid="workspace-loading">
            <p className="sr-only" role="status">
              Loading the workspace settings…
            </p>
            <SkeletonList rows={4} />
          </div>
        )}
      </div>
    );
  }
  return <WorkspaceForm {...props} loaded={data.workspace} />;
}

function WorkspaceForm(props: Props & { loaded: Workspace }) {
  const isAdmin = props.meRole === 'owner' || props.meRole === 'admin';
  const [saved, setSaved] = useState(props.loaded);
  const [draft, setDraft] = useState(() => draftOf(props.loaded));
  const [busy, setBusy] = useState<'save' | 'logo' | null>(null);
  const [error, setError] = useState('');
  const [justSaved, setJustSaved] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const ids = useId();

  useEffect(() => {
    if (!justSaved) return;
    const timer = window.setTimeout(() => setJustSaved(false), SAVED_MS);
    return () => window.clearTimeout(timer);
  }, [justSaved]);

  const color = normalizeHexColor(draft.brandColor);
  const ratio = color ? brandColorContrast(color) : 0;
  const colorOk = color !== null && ratio >= MIN_BRAND_CONTRAST;
  const dirty =
    draft.name.trim() !== saved.name ||
    (color ?? draft.brandColor) !== saved.brandColor ||
    draft.privacyPolicyUrl.trim() !== (saved.privacyPolicyUrl ?? '');

  const { onUnsavedChange, onSaved, onStepUpNeeded } = props;
  useEffect(() => {
    onUnsavedChange?.(dirty);
  }, [dirty, onUnsavedChange]);
  useEffect(() => () => onUnsavedChange?.(false), [onUnsavedChange]);

  /** Runs a change, and points at the step-up box when the server asks for it. */
  const run = async (
    kind: 'save' | 'logo',
    request: () => Promise<{ workspace: Workspace }>,
    fallback: string,
  ) => {
    setBusy(kind);
    setError('');
    setJustSaved(false);
    try {
      const { workspace } = await attempt(request, fallback, onStepUpNeeded);
      setSaved(workspace);
      if (kind === 'save') {
        setDraft(draftOf(workspace));
        setJustSaved(true);
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : fallback);
    } finally {
      setBusy(null);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!props.stepUpOk) {
      props.onStepUpNeeded();
      return;
    }
    void run(
      'save',
      () =>
        apiFetch('/api/v1/workspace', {
          method: 'PATCH',
          body: JSON.stringify({
            name: draft.name.trim(),
            brandColor: color ?? draft.brandColor,
            privacyPolicyUrl: draft.privacyPolicyUrl.trim() || null,
          }),
        }),
      'The changes were not saved. Try again.',
    );
  };

  const uploadLogo = (file: File) => {
    if (!props.stepUpOk) {
      props.onStepUpNeeded();
      return;
    }
    const form = new FormData();
    form.append('logo', file);
    void run(
      'logo',
      () => apiFetch('/api/v1/workspace/logo', { method: 'PUT', body: form }),
      'The logo was not uploaded. Try again.',
    );
  };

  const removeLogo = async () => {
    if (!props.stepUpOk) {
      props.onStepUpNeeded();
      throw new Error(CONFIRM_FIRST);
    }
    const { workspace } = await attempt(
      () => apiFetch<{ workspace: Workspace }>('/api/v1/workspace/logo', { method: 'DELETE' }),
      'The logo was not removed. Try again.',
      onStepUpNeeded,
    );
    setSaved(workspace);
    onSaved();
  };

  const set = (key: keyof Draft) => (value: string) => setDraft({ ...draft, [key]: value });
  const preview = {
    name: draft.name.trim() || saved.name,
    logo: saved.logo,
    brandColor: colorOk && color ? color : saved.brandColor,
  };
  // The notice's own heading and opening line, so the preview never drifts from what applicants read.
  const previewNotice = consentNotice({
    business: preview.name,
    subjectType: 'person',
    steps: [],
    retentionDays: 0,
  });

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]" data-testid="workspace-settings">
      <form
        onSubmit={save}
        className="surface-card min-w-0 divide-y divide-border"
        data-testid="workspace-form"
      >
        <div className="p-5">
          <h2 className="text-[14px] font-semibold text-ink-950">How applicants see you</h2>
          <p className="body-pretty mt-1 max-w-[68ch] text-[12.5px] leading-relaxed text-ink-500">
            Your name, logo and colour head every page of the verification flow. The privacy policy is linked
            from the notice people agree to before they start.
          </p>
          {!isAdmin && (
            <p
              className="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-[12.5px] text-ink-600"
              data-testid="workspace-read-only"
            >
              Only owners and admins can change these.
            </p>
          )}
        </div>

        <div className="p-5">
          <label htmlFor={`${ids}-name`} className={LABEL}>
            Name
          </label>
          <input
            id={`${ids}-name`}
            value={draft.name}
            onChange={(e) => set('name')(e.target.value)}
            disabled={!isAdmin}
            required
            maxLength={120}
            autoComplete="organization"
            data-testid="workspace-name"
            className={`${INPUT} mt-1.5 w-full`}
          />
        </div>

        <div className="p-5" role="group" aria-labelledby={`${ids}-logo`}>
          <p id={`${ids}-logo`} className={LABEL}>
            Logo
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-[repeating-conic-gradient(var(--color-ink-50)_0_25%,white_0_50%)] bg-[length:12px_12px]">
              {saved.logo ? (
                <img
                  src={saved.logo}
                  alt="Current logo"
                  className="size-full object-contain"
                  data-testid="workspace-logo-preview"
                />
              ) : (
                <ImagePlus size={18} className="text-ink-500" aria-hidden />
              )}
            </span>
            {isAdmin && (
              <>
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  aria-label="Logo image"
                  data-testid="workspace-logo-input"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) uploadLogo(file);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  disabled={busy === 'logo'}
                  aria-busy={busy === 'logo'}
                  data-testid="workspace-logo-upload"
                  className={BTN_SECONDARY}
                >
                  {busy === 'logo' ? (
                    <Loader2 size={14} className="animate-spin" aria-hidden />
                  ) : (
                    <ImagePlus size={14} aria-hidden />
                  )}
                  {busy === 'logo' ? 'Uploading…' : saved.logo ? 'Replace' : 'Upload a logo'}
                </button>
                {saved.logo && busy !== 'logo' && (
                  <ConfirmAction
                    label="Remove"
                    ariaLabel="Remove the logo"
                    question="Applicants will see your initial instead."
                    confirmLabel="Remove logo"
                    busyLabel="Removing…"
                    keepLabel="Keep it"
                    run={removeLogo}
                    testId="workspace-logo-remove"
                    triggerClassName={CONFIRM_TRIGGER}
                  />
                )}
              </>
            )}
          </div>
          <p className={`${HINT} mt-2`}>
            PNG, JPEG or WebP, up to 2 MB. It is redrawn at up to 256 pixels, keeping transparency. Without
            one, applicants see your initial in your colour.
          </p>
        </div>

        <div className="p-5" role="group" aria-labelledby={`${ids}-colour`}>
          <p id={`${ids}-colour`} className={LABEL}>
            Colour
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="relative size-10 shrink-0 cursor-pointer overflow-hidden rounded-xl border border-border">
              <span className="sr-only">Pick a colour</span>
              <input
                type="color"
                value={color ?? DEFAULT_BRAND_COLOR}
                onChange={(e) => set('brandColor')(e.target.value.toUpperCase())}
                disabled={!isAdmin}
                data-testid="workspace-color-picker"
                className="absolute -inset-2 size-14 cursor-pointer border-0 p-0"
              />
            </label>
            <input
              value={draft.brandColor}
              onChange={(e) => set('brandColor')(e.target.value)}
              disabled={!isAdmin}
              aria-label="Colour as a hex code"
              aria-describedby={`${ids}-contrast`}
              aria-invalid={!colorOk}
              spellCheck={false}
              autoComplete="off"
              maxLength={9}
              data-testid="workspace-color"
              className={`${INPUT} w-28 font-mono uppercase`}
            />
            {isAdmin && (
              <div className="flex flex-wrap gap-2">
                {SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    onClick={() => set('brandColor')(swatch)}
                    aria-label={`Use ${swatch}`}
                    aria-pressed={color === swatch}
                    data-testid={`workspace-swatch-${swatch.slice(1)}`}
                    className={`btn-press size-7 rounded-full ring-offset-2 transition-shadow hover:ring-2 hover:ring-ink-300 ${
                      color === swatch ? 'ring-2 ring-ink-950' : ''
                    }`}
                    style={{ backgroundColor: swatch }}
                  />
                ))}
              </div>
            )}
          </div>
          <p
            id={`${ids}-contrast`}
            className={`mt-2 inline-flex items-center gap-1 text-[12px] ${colorOk ? 'text-ink-500' : 'text-declined'}`}
            data-testid="workspace-color-contrast"
          >
            {!color ? (
              'Give a hex code, like #0E7A6D.'
            ) : colorOk ? (
              <>
                <Check size={12} className="text-approved" aria-hidden /> {ratio.toFixed(1)}:1 on white: easy
                to see.
              </>
            ) : (
              `${ratio.toFixed(1)}:1 on white is too light to see. Pick one with at least ${MIN_BRAND_CONTRAST}:1.`
            )}
          </p>
        </div>

        <div className="p-5">
          <label htmlFor={`${ids}-privacy`} className={LABEL}>
            Privacy policy
          </label>
          <input
            id={`${ids}-privacy`}
            type="url"
            inputMode="url"
            value={draft.privacyPolicyUrl}
            onChange={(e) => set('privacyPolicyUrl')(e.target.value)}
            disabled={!isAdmin}
            placeholder="https://example.com/privacy"
            pattern="https://.*"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={`${ids}-privacy-hint`}
            data-testid="workspace-privacy-url"
            className={`${INPUT} mt-1.5 w-full`}
          />
          <p id={`${ids}-privacy-hint`} className={`${HINT} mt-1.5`}>
            An https:// address. Leave it empty if you have none; the notice then names you without a link.
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-5">
            <button
              type="submit"
              disabled={!dirty || !colorOk || !draft.name.trim() || busy === 'save'}
              aria-busy={busy === 'save'}
              data-testid="workspace-save"
              className={BTN_PRIMARY}
            >
              {busy === 'save' && <Loader2 size={14} className="animate-spin" aria-hidden />}
              {busy === 'save' ? 'Saving…' : 'Save changes'}
            </button>
            {dirty && busy !== 'save' && (
              <button
                type="button"
                onClick={() => {
                  setDraft(draftOf(saved));
                  setError('');
                }}
                data-testid="workspace-discard"
                className="btn-press inline-flex h-10 items-center rounded-xl px-3 text-[13px] font-medium text-ink-600 hover:bg-ink-100 hover:text-ink-950"
              >
                Discard
              </button>
            )}
            <span role="status" className="text-[12.5px]">
              {justSaved ? (
                <span
                  className="fade-in inline-flex items-center gap-1 text-approved"
                  data-testid="workspace-saved"
                >
                  <Check size={13} aria-hidden /> Saved
                </span>
              ) : dirty && busy !== 'save' ? (
                <span className="text-ink-500" data-testid="workspace-unsaved">
                  You have changes that are not saved.
                </span>
              ) : null}
            </span>
            {!props.stepUpOk && (
              <p className={`${HINT} w-full`}>
                Saving needs you to confirm it is you first, at the top of this page.
              </p>
            )}
            {error && (
              <div className="w-full">
                <InlineError testId="workspace-error">{error}</InlineError>
              </div>
            )}
          </div>
        )}
      </form>

      <aside className="min-w-0 lg:sticky lg:top-6 lg:self-start" data-testid="workspace-preview">
        <p className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-ink-500">
          <Palette size={13} aria-hidden /> What applicants see
        </p>
        <div className="overflow-hidden rounded-3xl border border-border bg-white shadow-[var(--elev-md)]">
          <ApplicantHeader brand={preview} progress={{ step: 2, total: 4 }} />
          <div className="px-5 pb-5 sm:px-7">
            <p className="text-[17px] font-semibold tracking-tight text-ink-950">{previewNotice.title}</p>
            <p className="mt-1 text-[12.5px] leading-relaxed text-ink-500">{previewNotice.lead}</p>
            {draft.privacyPolicyUrl.trim() && (
              <p className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-medium text-ink-900 underline decoration-ink-300 underline-offset-2">
                Read {preview.name}’s privacy policy <ExternalLink size={11} aria-hidden />
              </p>
            )}
            <div className="mt-4 h-10 rounded-xl bg-ink-950" aria-hidden />
          </div>
        </div>
      </aside>
    </div>
  );
}
