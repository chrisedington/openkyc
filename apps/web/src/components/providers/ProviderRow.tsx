import { AlertCircle, AlertTriangle, CheckCircle2, ExternalLink, Loader2 } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import {
  isTextModelProvider,
  JudgeModelIdsSchema,
  keyNeededToTurnOn,
  type CatalogEntry,
} from '@openkyc/core/browser';
import { ApiError } from '../../lib/api.ts';
import { StatusChip } from '../StatusChip.tsx';
import { Switch } from '../Switch.tsx';
import { Field, FIELD_CLASS } from './Field.tsx';
import { ModelFields } from './ModelFields.tsx';
import { readsListAtOnce } from './model-format.ts';
import { RecordChecks } from './RecordChecks.tsx';
import {
  listSetting,
  READ_ONLY_NOTE_ID,
  textSetting,
  type JudgeRow,
  type ProviderSave,
  type SavedProvider,
} from './types.ts';

type SaveState =
  | { status: 'idle' }
  | { status: 'saving' }
  | { status: 'saved' }
  | { status: 'error'; message: string; field?: 'judges' };

/** Settings with one key set, or removed when the value is blank. */
function withSetting(settings: Record<string, unknown>, key: string, value: string | string[]) {
  const { [key]: _old, ...rest } = settings;
  const empty = Array.isArray(value) ? value.length === 0 : value === '';
  return empty ? rest : { ...rest, [key]: value };
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : 'The change was not saved. Check the connection and try again.';

/**
 * One provider: a switch that turns it on or off at once, and the fields it needs, saved together.
 * A provider that needs a key cannot be switched on until one is saved. Every save sends the whole
 * of the provider's settings, so the row sends one at a time: while the switch, the form or one of
 * its record checks is being saved, the others wait.
 */
export function ProviderRow(props: {
  item: CatalogEntry;
  saved?: SavedProvider;
  canManage: boolean;
  onSave: (body: ProviderSave) => Promise<void>;
  /** Told the provider's name while the row holds edits that are not saved, and null once it holds none. */
  onDirty?: (provider: string, name: string | null) => void;
  /** Shown in place of the switch, for a provider that is not turned on or off here. */
  control?: ReactNode;
  status?: ReactNode;
  /** Offer the page where the provider's key is made, or where it is downloaded. */
  showLink?: boolean;
}) {
  const { item, saved, canManage, onDirty } = props;
  const { provider } = item;
  const enabled = saved?.enabled ?? false;
  const keyMissing = (saved ? saved.keyNeeded : keyNeededToTurnOn(item)) && !saved?.hasCredentials;
  const isModel = item.family === 'model' && isTextModelProvider(provider);

  const [key, setKey] = useState('');
  const [summary, setSummary] = useState<string | null>(null);
  const [judges, setJudges] = useState<JudgeRow[] | null>(null);
  const [state, setState] = useState<SaveState>({ status: 'idle' });
  const [toggling, setToggling] = useState(false);
  const [checksBusy, setChecksBusy] = useState(false);
  const whyHeldId = useId();

  const savedSummary = textSetting(saved?.settings, 'modelId');
  const savedJudges = listSetting(saved?.settings, 'judgeModelIds');
  const shownJudges = judges ?? savedJudges.map((value, i) => ({ key: `saved-${i}`, value }));
  const nextJudges = shownJudges.map((row) => row.value.trim()).filter(Boolean);
  const dirty =
    key.trim() !== '' ||
    (summary !== null && summary.trim() !== savedSummary) ||
    (judges !== null && !sameList(nextJudges, savedJudges));
  const saving = state.status === 'saving';
  // Models can be chosen once the provider can be asked: a key saved, or one being typed to save with them.
  const showModels = isModel && (!keyMissing || key.trim() !== '');
  // Only an admin edits, so others see the row and its switch without the form.
  const hasFields = canManage && (item.requiresKey || isModel);
  const showSave = dirty || saving || state.status === 'saved';
  const needsKeyNote = canManage && !enabled && keyMissing && !props.control;
  const keyUnreadable = canManage && saved?.keyUnreadable === true;

  useEffect(() => {
    onDirty?.(provider, dirty ? item.name : null);
  }, [onDirty, provider, item.name, dirty]);
  // A row that goes, as when the page fails to load again, holds nothing to lose.
  useEffect(() => () => onDirty?.(provider, null), [onDirty, provider]);

  const edited = () => {
    if (!saving) setState({ status: 'idle' });
  };

  const discard = () => {
    setKey('');
    setSummary(null);
    setJudges(null);
    setState({ status: 'idle' });
  };

  const toggle = async (on: boolean) => {
    if (saving || toggling || checksBusy) return;
    setToggling(true);
    setState({ status: 'idle' });
    try {
      await props.onSave({ family: item.family, provider, enabled: on, settings: saved?.settings ?? {} });
    } catch (error) {
      setState({ status: 'error', message: messageOf(error) });
    } finally {
      setToggling(false);
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || toggling || checksBusy) return;
    let settings: Record<string, unknown> = { ...saved?.settings };
    if (isModel) {
      const checked = JudgeModelIdsSchema.safeParse(nextJudges);
      if (!checked.success) {
        setState({
          status: 'error',
          field: 'judges',
          message: checked.error.issues[0]?.message ?? 'Check the models.',
        });
        return;
      }
      settings = withSetting(settings, 'modelId', (summary ?? savedSummary).trim());
      settings = withSetting(settings, 'judgeModelIds', checked.data);
    }

    setState({ status: 'saving' });
    try {
      await props.onSave({
        family: item.family,
        provider,
        enabled,
        settings,
        ...(key.trim() ? { credentials: { apiKey: key.trim() } } : {}),
      });
      // Only what was sent is done with: anything typed while it was on its way stays to be saved.
      setKey((now) => (now === key ? '' : now));
      setSummary((now) => (now === summary ? null : now));
      setJudges((now) => (now === judges ? null : now));
      setState({ status: 'saved' });
    } catch (error) {
      setState({ status: 'error', message: messageOf(error) });
    }
  };

  return (
    <div
      className="scroll-mt-20 px-4 py-4 sm:px-5"
      id={`provider-${provider}`}
      data-testid={`provider-${provider}`}
    >
      <div
        className={
          props.control
            ? 'flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4'
            : 'flex items-start justify-between gap-4'
        }
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="font-medium text-ink-950">{item.name}</h3>
            <StatusChip tone={item.costTier === 'free' ? 'approved' : 'neutral'} size="xs">
              {item.costTier === 'free' ? 'Free' : 'Paid service'}
            </StatusChip>
            {props.status ??
              (enabled &&
                (keyMissing ? (
                  <StatusChip tone="review" size="xs" icon={<AlertTriangle size={11} aria-hidden />}>
                    Needs a key
                  </StatusChip>
                ) : (
                  <StatusChip tone="approved" size="xs" icon={<CheckCircle2 size={11} aria-hidden />}>
                    On
                  </StatusChip>
                )))}
          </div>
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-ink-500">
            {item.description}
            {props.showLink && item.link && (
              <>
                {' '}
                <a
                  href={item.link.url}
                  target="_blank"
                  rel="noreferrer"
                  data-testid={`provider-link-${provider}`}
                  className="inline-flex items-center gap-0.5 rounded font-medium whitespace-nowrap text-brand underline-offset-4 hover:underline"
                >
                  {item.link.label}
                  <ExternalLink size={11} aria-hidden />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              </>
            )}
          </p>
          {keyUnreadable ? (
            <p
              id={whyHeldId}
              className="mt-1.5 flex items-start gap-1.5 text-[12px] text-review"
              data-testid={`provider-key-unreadable-${provider}`}
            >
              <AlertTriangle size={13} className="mt-px shrink-0" aria-hidden />
              The saved key cannot be read, so checks that need it go to a person. Paste the key again and
              save.
            </p>
          ) : (
            needsKeyNote && (
              <p
                id={whyHeldId}
                className="mt-1 text-[12px] text-ink-500"
                data-testid={`provider-needs-key-${provider}`}
              >
                Save an API key to turn this on.
              </p>
            )
          )}
        </div>
        {props.control ?? (
          <Switch
            checked={enabled}
            onChange={(on) => void toggle(on)}
            label={`Use ${item.name}`}
            testId={`provider-switch-${provider}`}
            disabled={!canManage || (!enabled && keyMissing)}
            busy={toggling}
            held={saving || checksBusy}
            describedBy={
              !canManage ? READ_ONLY_NOTE_ID : keyUnreadable || needsKeyNote ? whyHeldId : undefined
            }
          />
        )}
      </div>

      {hasFields && (
        <form onSubmit={(e) => void save(e)} className="mt-3.5" aria-busy={saving}>
          <fieldset className="min-w-0 space-y-3.5">
            {item.requiresKey && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="API key"
                  help={item.keyFormat?.help ?? 'Stored encrypted. It is never shown again.'}
                >
                  <input
                    type="password"
                    // A key is not this person's password: the browser should neither fill one in nor offer to keep it.
                    autoComplete="new-password"
                    value={key}
                    onChange={(e) => {
                      setKey(e.target.value);
                      edited();
                    }}
                    placeholder={
                      saved?.hasCredentials
                        ? 'Saved · type a new key to replace it'
                        : (item.keyFormat?.placeholder ?? 'Paste the key')
                    }
                    data-testid={`provider-key-${provider}`}
                    className={FIELD_CLASS}
                  />
                </Field>
              </div>
            )}
            {showModels && isTextModelProvider(provider) && (
              <ModelFields
                // Switching the provider on or off reads its list afresh: a cloud server offers
                // Ollama's list only to a workspace that has Ollama on.
                key={enabled ? 'on' : 'off'}
                provider={provider}
                providerName={item.name}
                summary={summary ?? savedSummary}
                onSummary={(value) => {
                  setSummary(value);
                  edited();
                }}
                judges={shownJudges}
                onJudges={(rows) => {
                  setJudges(rows);
                  edited();
                }}
                judgesError={state.status === 'error' && state.field === 'judges' ? state.message : undefined}
                dirty={dirty}
                readAtOnce={readsListAtOnce({
                  requiresKey: item.requiresKey,
                  enabled,
                  savedModels: savedJudges.length + (savedSummary ? 1 : 0),
                })}
              />
            )}
            {showSave && (
              <div className="fade-in flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="submit"
                  disabled={!dirty || saving || toggling || checksBusy}
                  aria-busy={saving}
                  data-testid={`provider-save-${provider}`}
                  className="btn-press inline-flex items-center gap-1.5 rounded-lg bg-ink-950 px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-colors enabled:hover:bg-ink-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {saving && <Loader2 size={13} className="animate-spin" aria-hidden />}
                  {saving ? 'Saving…' : 'Save changes'}
                </button>
                {dirty && !saving && (
                  <button
                    type="button"
                    onClick={discard}
                    data-testid={`provider-discard-${provider}`}
                    className="btn-press rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-ink-600 transition-colors hover:bg-ink-50 hover:text-ink-950"
                  >
                    Discard
                  </button>
                )}
                {state.status === 'saved' && !dirty && (
                  <span
                    role="status"
                    className="fade-in ml-1 flex items-center gap-1 text-[12.5px] text-approved"
                    data-testid={`provider-saved-${provider}`}
                  >
                    <CheckCircle2 size={13} aria-hidden /> Saved
                  </span>
                )}
              </div>
            )}
          </fieldset>
        </form>
      )}
      {state.status === 'error' && state.field !== 'judges' && (
        <p
          role="alert"
          className="fade-in mt-2.5 flex items-start gap-1.5 text-[12.5px] text-declined"
          data-testid={`provider-error-${provider}`}
        >
          <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden />
          {state.message}
        </p>
      )}
      {item.family === 'identity_records' && (
        <RecordChecks
          family={item.family}
          provider={provider}
          saved={saved}
          canManage={canManage}
          onSave={props.onSave}
          held={saving || toggling}
          onBusy={setChecksBusy}
        />
      )}
    </div>
  );
}
