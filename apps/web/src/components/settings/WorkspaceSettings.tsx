import {
  DEFAULT_BRAND_COLOR,
  MIN_BRAND_CONTRAST,
  brandColorContrast,
  consentNotice,
  normalizeHexColor,
} from '@openkyc/core/browser';
import { Check, ExternalLink, ImagePlus, Loader2, Palette, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, apiFetch } from '../../lib/api.ts';
import { ApplicantHeader } from '../applicant/ApplicantShell.tsx';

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

const field =
  'h-10 rounded-xl border border-border bg-white px-3 text-[13.5px] outline-none focus:border-ink-400 disabled:bg-ink-50 disabled:text-ink-500';

/**
 * How the workspace presents itself to the people it verifies, with a preview of the top of the
 * applicant page. Changes need an admin who has confirmed it is them; the server re-checks both.
 */
export function WorkspaceSettings(props: {
  meRole: string;
  stepUpOk: boolean;
  onStepUpNeeded: () => void;
  onSaved: () => void;
}) {
  const isAdmin = props.meRole === 'owner' || props.meRole === 'admin';
  const [saved, setSaved] = useState<Workspace | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState<'save' | 'logo' | null>(null);
  const [error, setError] = useState('');
  const [justSaved, setJustSaved] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    apiFetch<{ workspace: Workspace }>('/api/v1/workspace').then(
      ({ workspace }) => {
        if (!active) return;
        setSaved(workspace);
        setDraft(draftOf(workspace));
      },
      (e: unknown) => {
        if (active) setLoadError(e instanceof ApiError ? e.message : 'Could not load the workspace.');
      },
    );
    return () => {
      active = false;
    };
  }, []);

  if (loadError) {
    return (
      <p className="surface-card p-5 text-[13px] text-declined" data-testid="workspace-load-error">
        {loadError}
      </p>
    );
  }
  if (!saved || !draft) {
    return (
      <div
        className="surface-card flex items-center gap-2 p-5 text-[13px] text-ink-500"
        data-testid="workspace-loading"
      >
        <Loader2 size={15} className="animate-spin" /> Loading the workspace…
      </div>
    );
  }

  const color = normalizeHexColor(draft.brandColor);
  const ratio = color ? brandColorContrast(color) : 0;
  const colorOk = color !== null && ratio >= MIN_BRAND_CONTRAST;
  const dirty =
    draft.name.trim() !== saved.name ||
    (color ?? draft.brandColor) !== saved.brandColor ||
    draft.privacyPolicyUrl.trim() !== (saved.privacyPolicyUrl ?? '');

  /** Runs a change, and points at the step-up box when the server asks for it. */
  const run = async (kind: 'save' | 'logo', request: () => Promise<{ workspace: Workspace }>) => {
    setBusy(kind);
    setError('');
    try {
      const { workspace } = await request();
      setSaved(workspace);
      if (kind === 'save') {
        setDraft(draftOf(workspace));
        setJustSaved(true);
        setTimeout(() => setJustSaved(false), 2000);
      }
      props.onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'step_up_required') props.onStepUpNeeded();
      setError(e instanceof ApiError ? e.message : 'That did not save. Try again.');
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
    void run('save', () =>
      apiFetch('/api/v1/workspace', {
        method: 'PATCH',
        body: JSON.stringify({
          name: draft.name.trim(),
          brandColor: color ?? draft.brandColor,
          privacyPolicyUrl: draft.privacyPolicyUrl.trim() || null,
        }),
      }),
    );
  };

  const uploadLogo = (file: File) => {
    if (!props.stepUpOk) {
      props.onStepUpNeeded();
      return;
    }
    const form = new FormData();
    form.append('logo', file);
    void run('logo', () => apiFetch('/api/v1/workspace/logo', { method: 'PUT', body: form }));
  };

  const removeLogo = () => {
    if (!props.stepUpOk) {
      props.onStepUpNeeded();
      return;
    }
    void run('logo', () => apiFetch('/api/v1/workspace/logo', { method: 'DELETE' }));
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
      <form onSubmit={save} className="surface-card divide-y divide-border" data-testid="workspace-form">
        <div className="p-5">
          <h2 className="font-semibold text-ink-950">How applicants see you</h2>
          <p className="mt-0.5 text-[12.5px] text-ink-500">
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

        <label className="block p-5">
          <span className="text-[12.5px] font-medium text-ink-800">Name</span>
          <input
            value={draft.name}
            onChange={(e) => set('name')(e.target.value)}
            disabled={!isAdmin}
            required
            maxLength={120}
            data-testid="workspace-name"
            className={`${field} mt-1.5 w-full`}
          />
        </label>

        <div className="p-5">
          <span className="text-[12.5px] font-medium text-ink-800">Logo</span>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <span className="flex size-14 items-center justify-center overflow-hidden rounded-xl border border-border bg-[repeating-conic-gradient(var(--color-ink-50)_0_25%,white_0_50%)] bg-[length:12px_12px]">
              {saved.logo ? (
                <img
                  src={saved.logo}
                  alt="Current logo"
                  className="size-full object-contain"
                  data-testid="workspace-logo-preview"
                />
              ) : (
                <ImagePlus size={18} className="text-ink-500" />
              )}
            </span>
            {isAdmin && (
              <>
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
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
                  data-testid="workspace-logo-upload"
                  className="btn-press inline-flex h-9 items-center gap-1.5 rounded-xl border border-border px-3 text-[13px] font-medium text-ink-800 hover:bg-ink-50 disabled:opacity-40"
                >
                  {busy === 'logo' ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />}
                  {saved.logo ? 'Replace' : 'Upload a logo'}
                </button>
                {saved.logo && (
                  <button
                    type="button"
                    onClick={removeLogo}
                    disabled={busy === 'logo'}
                    data-testid="workspace-logo-remove"
                    className="btn-press inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-[13px] font-medium text-declined hover:bg-declined-soft disabled:opacity-40"
                  >
                    <Trash2 size={14} /> Remove
                  </button>
                )}
              </>
            )}
          </div>
          <p className="mt-2 text-[12px] text-ink-500">
            PNG, JPEG or WebP, up to 2 MB. It is redrawn at up to 256 pixels, keeping transparency. Without
            one, applicants see your initial in your colour.
          </p>
        </div>

        <div className="p-5">
          <span className="text-[12.5px] font-medium text-ink-800">Colour</span>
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
              data-testid="workspace-color"
              className={`${field} w-28 font-mono uppercase`}
            />
            {isAdmin && (
              <div className="flex gap-1.5">
                {SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    onClick={() => set('brandColor')(swatch)}
                    aria-label={`Use ${swatch}`}
                    data-testid={`workspace-swatch-${swatch.slice(1)}`}
                    className="btn-press size-6 rounded-full ring-offset-2 hover:ring-2 hover:ring-ink-200"
                    style={{ backgroundColor: swatch }}
                  />
                ))}
              </div>
            )}
          </div>
          <p
            className={`mt-2 inline-flex items-center gap-1 text-[12px] ${colorOk ? 'text-ink-500' : 'text-declined'}`}
            data-testid="workspace-color-contrast"
          >
            {!color ? (
              'Give a hex code, like #0E7A6D.'
            ) : colorOk ? (
              <>
                <Check size={12} className="text-approved" /> {ratio.toFixed(1)}:1 on white: easy to see.
              </>
            ) : (
              `${ratio.toFixed(1)}:1 on white is too light to see. Pick one with at least ${MIN_BRAND_CONTRAST}:1.`
            )}
          </p>
        </div>

        <label className="block p-5">
          <span className="text-[12.5px] font-medium text-ink-800">Privacy policy</span>
          <input
            type="url"
            value={draft.privacyPolicyUrl}
            onChange={(e) => set('privacyPolicyUrl')(e.target.value)}
            disabled={!isAdmin}
            placeholder="https://example.com/privacy"
            pattern="https://.*"
            data-testid="workspace-privacy-url"
            className={`${field} mt-1.5 w-full`}
          />
          <span className="mt-1.5 block text-[12px] text-ink-500">
            An https:// address. Leave it empty if you have none; the notice then names you without a link.
          </span>
        </label>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-3 p-5">
            <button
              type="submit"
              disabled={!dirty || !colorOk || !draft.name.trim() || busy === 'save'}
              data-testid="workspace-save"
              className="btn-press inline-flex h-10 items-center gap-1.5 rounded-xl bg-ink-950 px-4 text-[13.5px] font-medium text-white hover:bg-ink-800 disabled:opacity-40"
            >
              {busy === 'save' ? <Loader2 size={15} className="animate-spin" /> : 'Save changes'}
            </button>
            {justSaved && (
              <span
                className="fade-in inline-flex items-center gap-1 text-[12.5px] text-approved"
                data-testid="workspace-saved"
              >
                <Check size={13} /> Saved
              </span>
            )}
            {!props.stepUpOk && (
              <span className="text-[12px] text-ink-500">
                Saving needs you to confirm it is you first, at the top of this page.
              </span>
            )}
            {error && (
              <p role="alert" className="w-full text-[12.5px] text-declined" data-testid="workspace-error">
                {error}
              </p>
            )}
          </div>
        )}
      </form>

      <aside className="lg:sticky lg:top-6 lg:self-start" data-testid="workspace-preview">
        <p className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-ink-500">
          <Palette size={13} /> What applicants see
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
