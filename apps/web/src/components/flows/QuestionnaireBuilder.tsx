import { ClipboardList, Eye, Pencil, Plus } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  questionnaireProblems,
  QuestionnaireTemplateSchema,
  type QuestionField,
  type QuestionnaireAnswers,
  type QuestionnaireProblem,
  type QuestionnaireTemplate,
  type QuestionSection,
} from '@openkyc/core/browser';
import { apiFetch } from '../../lib/api.ts';
import { plural } from '../../lib/text.ts';
import { thenFocus } from '../../lib/then-focus.ts';
import { useDrafts } from '../../lib/use-drafts.ts';
import { useSavedList } from '../../lib/use-saved-list.ts';
import { useWindowFocus } from '../../lib/use-window-focus.ts';
import {
  DiscardedChanges,
  PublishBlocked,
  PublishButton,
  publishLabel,
  PublishNotice,
  UnpublishedChanges,
  usePublish,
  withPublished,
} from '../Publishing.tsx';
import { SavedItems } from '../SavedItems.tsx';
import { SavedListState } from '../SavedListState.tsx';
import { EmptyState } from '../States.tsx';
import { StatusChip } from '../StatusChip.tsx';
import { FieldProblem } from './fields.tsx';
import { freshId } from './ids.ts';
import { QuestionnairePreview } from './QuestionnairePreview.tsx';
import { QuestionnaireRules } from './QuestionnaireRules.tsx';
import { QuestionRow, withField } from './QuestionRow.tsx';
import { useReportNames } from './use-report-names.ts';
import { conditionGroupWords, SUBJECT_WORDS } from './words.ts';

interface QuestionnaireRow {
  id: string;
  slug: string;
  version: number;
  name: string;
  subjectType: 'person' | 'business';
  definition: QuestionnaireTemplate;
}

const pickQuestionnaires = (response: { questionnaires: QuestionnaireRow[] }) => response.questionnaires;
const NO_VALUES: ReadonlySet<string> = new Set();

/** What the schema says is wrong under one path, keyed from it: `label` for `sections.0.fields.2.label`. */
function under(issues: ReadonlyMap<string, string>, prefix: string): Map<string, string> {
  return new Map(
    [...issues].flatMap(([path, message]) =>
      path.startsWith(prefix) ? [[path.slice(prefix.length), message] as const] : [],
    ),
  );
}

export function QuestionnaireBuilder({
  canPublish,
  onUnpublished,
  onStepUpNeeded,
}: {
  canPublish: boolean;
  /** Told the names of the questionnaires with unpublished edits, whenever they change. */
  onUnpublished: (names: string[]) => void;
  onStepUpNeeded: () => void;
}) {
  const { list, setList, load, reload, refresh } = useSavedList('/api/v1/questionnaires', pickQuestionnaires);
  const drafts = useDrafts(list);
  useReportNames(
    drafts.unpublished.map((q) => q.name),
    onUnpublished,
  );
  const [previewMode, setPreviewMode] = useState(false);
  const [previewAnswers, setPreviewAnswers] = useState<QuestionnaireAnswers>({});
  const { busy, noticeFor, clearNotice, publish } = usePublish(onStepUpNeeded);
  const nameInput = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLDivElement>(null);

  const template = drafts.current;
  const slug = drafts.slug;
  const saved = list.find((q) => q.slug === slug);
  const edited = slug !== undefined && drafts.changed(slug);
  const issues = useMemo(() => {
    const parsed = template ? QuestionnaireTemplateSchema.safeParse(template) : null;
    return new Map(
      parsed?.success === false ? parsed.error.issues.map((i) => [i.path.join('.'), i.message]) : [],
    );
  }, [template]);
  const problems = useMemo(() => (template ? questionnaireProblems(template) : []), [template]);

  // Someone else may have published while this tab was away. With nothing edited here, show theirs.
  const nothingEdited = drafts.unpublished.length === 0 && !busy;
  useWindowFocus(
    useCallback(() => {
      if (nothingEdited) refresh();
    }, [nothingEdited, refresh]),
  );

  if (load !== 'ready') {
    return (
      <SavedListState
        load={load}
        what="Questionnaires"
        testId="questionnaires"
        onRetry={() => void reload()}
      />
    );
  }
  if (!template || !saved || slug === undefined) {
    return (
      <div className="surface-card">
        <EmptyState icon={ClipboardList} title="No questionnaires yet" testId="questionnaires-empty">
          A questionnaire is the set of questions a flow can ask an applicant. Each new workspace gets one for
          people and one for businesses; this one has none, so publish one through the API to start again.
        </EmptyState>
      </div>
    );
  }

  const find = (testId: string) =>
    editor.current?.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);
  const change = (next: QuestionnaireTemplate) => {
    clearNotice();
    drafts.edit(next);
  };
  const addField = (section: QuestionSection) => {
    const taken = new Set(template.sections.flatMap((s) => s.fields.map((f) => f.id)));
    const field: QuestionField = {
      id: freshId('q_', taken),
      type: 'short_text',
      label: 'New question',
      required: false,
    };
    thenFocus(
      () =>
        change({
          ...template,
          sections: template.sections.map((s) =>
            s.id === section.id ? { ...s, fields: [...s.fields, field] } : s,
          ),
        }),
      () => find(`question-label-${field.id}`),
    );
    // The words are a placeholder to type over.
    find(`question-label-${field.id}`)?.select();
  };
  const publishedOptions = (fieldId: string): ReadonlySet<string> => {
    const field = saved.definition.sections.flatMap((s) => s.fields).find((f) => f.id === fieldId);
    return field?.options ? new Set(field.options.map((option) => option.value)) : NO_VALUES;
  };
  const problemsAt = (match: (at: QuestionnaireProblem['at']) => boolean) =>
    problems.filter((problem) => match(problem.at));

  const publishQuestionnaire = async () => {
    const row = await publish(slug, async () => {
      const res = await apiFetch<{ questionnaire: QuestionnaireRow }>('/api/v1/questionnaires', {
        method: 'POST',
        body: JSON.stringify(template),
      });
      return res.questionnaire;
    });
    if (!row) return;
    setList((rows) => withPublished(rows, row));
    drafts.published(row.slug);
  };

  const blocked = issues.size + problems.length;
  const nameProblem = issues.get('name');
  return (
    <div className="grid gap-4 sm:gap-6 lg:grid-cols-[260px_1fr]" data-testid="questionnaire-builder">
      <SavedItems
        label="Questionnaires"
        items={list}
        selected={slug}
        onSelect={(next) => {
          drafts.select(next);
          setPreviewAnswers({});
        }}
        changed={drafts.changed}
        disabled={busy}
        testId="questionnaire"
        changedTestId="questionnaire-changed"
        detail={(q) => {
          const questions = q.definition.sections.reduce((count, s) => count + s.fields.length, 0);
          const rules = q.definition.rules.length;
          return `${plural(questions, 'question', 'questions')}${
            rules > 0 ? ` · ${plural(rules, 'rule', 'rules')}` : ''
          }`;
        }}
      />

      <div className="surface-card min-w-0 space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-border pb-4">
          {/* The name keeps room to be read; the controls move under it when there is not enough. */}
          <div className="min-w-0 flex-[1_1_22rem]">
            <div className="flex items-center gap-2">
              <input
                ref={nameInput}
                value={template.name}
                onChange={(e) => change({ ...template, name: e.target.value })}
                disabled={!canPublish || busy}
                data-testid="questionnaire-name-input"
                aria-label="Questionnaire name"
                aria-invalid={Boolean(nameProblem)}
                aria-describedby={nameProblem ? 'questionnaire-name-problem' : undefined}
                placeholder="Name this questionnaire"
                className={`-ml-1 w-full max-w-lg min-w-[12ch] rounded-lg border bg-transparent px-1 text-[17px] font-semibold text-ink-950 transition-colors field-sizing-content supports-[field-sizing:content]:w-auto ${
                  nameProblem ? 'border-declined' : 'border-transparent enabled:hover:border-border'
                } focus:border-ink-400`}
              />
              <StatusChip tone="brand" size="xs">
                v{saved.version}
              </StatusChip>
            </div>
            {nameProblem && (
              <FieldProblem id="questionnaire-name-problem" testId="questionnaire-name-error">
                {nameProblem}
              </FieldProblem>
            )}
            <div className="mt-0.5 flex min-h-5 flex-wrap items-center gap-x-3 text-[12.5px] text-ink-600">
              <p>
                {SUBJECT_WORDS[template.subjectType]} ·{' '}
                <span className="font-mono text-[12px]">{template.slug}</span>
              </p>
              {edited && (
                <UnpublishedChanges
                  onDiscard={() => {
                    clearNotice();
                    drafts.discard();
                  }}
                  disabled={busy}
                  testId="questionnaire-unpublished"
                />
              )}
              {!edited && drafts.discarded?.slug === slug && (
                <DiscardedChanges
                  onUndo={drafts.undoDiscard}
                  onForget={drafts.forgetDiscarded}
                  after={() => nameInput.current}
                  testId="questionnaire-discarded"
                />
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="toggle-questionnaire-preview"
              onClick={() => setPreviewMode((was) => !was)}
              className="btn-press flex items-center gap-1.5 rounded-xl border border-border bg-white px-3 py-2 text-[13px] font-medium text-ink-800 transition-colors hover:bg-ink-50"
            >
              {previewMode ? <Pencil size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
              {previewMode ? 'Back to the questions' : 'Try it out'}
            </button>
            <PublishButton
              canPublish={canPublish}
              busy={busy}
              disabled={!edited || blocked > 0}
              label={publishLabel(edited, saved.version)}
              testId="publish-questionnaire-button"
              onPublish={publishQuestionnaire}
            />
          </div>
        </div>

        <PublishNotice notice={noticeFor(slug)} testId="questionnaire-published" />
        <PublishBlocked count={edited ? blocked : 0} testId="questionnaire-issues" />

        {previewMode ? (
          <QuestionnairePreview template={template} answers={previewAnswers} onAnswers={setPreviewAnswers} />
        ) : (
          // Read-only for anyone who cannot publish it, and held still while it is being published.
          <div ref={editor} inert={busy} aria-busy={busy}>
            <fieldset disabled={!canPublish} data-testid="questionnaire-editor" className="min-w-0 space-y-5">
              {template.sections.map((section, sectionAt) => {
                const sectionProblem = problemsAt(
                  (at) => at.kind === 'section' && at.sectionId === section.id,
                )[0];
                return (
                  <section
                    key={section.id}
                    className={`space-y-3 rounded-xl border bg-ink-50/50 p-2.5 sm:p-4 ${
                      sectionProblem ? 'border-declined/60' : 'border-border'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-semibold text-ink-950">{section.title}</h4>
                      {canPublish && (
                        <button
                          type="button"
                          data-testid={`add-field-${section.id}`}
                          onClick={() => addField(section)}
                          className="btn-press flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-ink-800 transition-colors hover:bg-ink-50"
                        >
                          <Plus size={13} aria-hidden /> Add a question
                        </button>
                      )}
                    </div>
                    {section.visibility && section.visibility.conditions.length > 0 && (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-600">
                        <span>Shown only when {conditionGroupWords(template, section.visibility)}.</span>
                        {sectionProblem && canPublish && (
                          <button
                            type="button"
                            onClick={() => {
                              const { visibility: _visibility, ...rest } = section;
                              change({
                                ...template,
                                sections: template.sections.map((s) => (s.id === section.id ? rest : s)),
                              });
                            }}
                            data-testid={`section-always-show-${section.id}`}
                            className="btn-press rounded-md px-1.5 py-0.5 font-medium text-brand transition-colors hover:bg-brand-soft"
                          >
                            Always show it
                          </button>
                        )}
                      </div>
                    )}
                    {sectionProblem && (
                      <FieldProblem testId={`section-problem-${section.id}`}>
                        {sectionProblem.message}
                      </FieldProblem>
                    )}

                    {section.fields.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-border bg-white px-3 py-4 text-center text-[12.5px] text-ink-600">
                        No questions in this section yet.
                      </p>
                    ) : (
                      <ul className="space-y-2.5">
                        {section.fields.map((field, fieldAt) => (
                          <QuestionRow
                            key={field.id}
                            template={template}
                            field={field}
                            publishedOptions={publishedOptions(field.id)}
                            issues={under(issues, `sections.${sectionAt}.fields.${fieldAt}.`)}
                            problems={problemsAt((at) => at.kind === 'field' && at.fieldId === field.id)}
                            canEdit={canPublish}
                            onChange={change}
                            onRemove={() => {
                              // The row that held the keyboard goes: on to the next question, or to Add.
                              const next = section.fields[fieldAt + 1] ?? section.fields[fieldAt - 1];
                              thenFocus(
                                () => change(withField(template, field.id, null)),
                                () => find(next ? `question-label-${next.id}` : `add-field-${section.id}`),
                              );
                            }}
                          />
                        ))}
                      </ul>
                    )}
                  </section>
                );
              })}

              <QuestionnaireRules
                template={template}
                problems={problems}
                canEdit={canPublish}
                onChange={change}
              />
            </fieldset>
          </div>
        )}
      </div>
    </div>
  );
}
