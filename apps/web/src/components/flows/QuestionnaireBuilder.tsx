import { Eye, Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  evaluateQuestionnaire,
  QUESTION_FIELD_TYPES,
  STARTER_KYC_QUESTIONNAIRE,
  type QuestionField,
  type QuestionnaireAnswers,
  type QuestionnaireTemplate,
} from '@openkyc/core/browser';
import { apiFetch } from '../../lib/api.ts';
import { publishedMessage } from '../../lib/published.ts';
import { StatusChip } from '../StatusChip.tsx';

interface QuestionnaireRow {
  id: string;
  slug: string;
  version: number;
  name: string;
  subjectType: 'person' | 'business';
  definition: QuestionnaireTemplate;
}

export function QuestionnaireBuilder() {
  const [list, setList] = useState<QuestionnaireRow[]>([]);
  const [template, setTemplate] = useState<QuestionnaireTemplate>(STARTER_KYC_QUESTIONNAIRE);
  const [previewMode, setPreviewMode] = useState(false);
  const [previewAnswers, setPreviewAnswers] = useState<QuestionnaireAnswers>({});
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');

  const load = async () => {
    const res = await apiFetch<{ questionnaires: QuestionnaireRow[] }>('/api/v1/questionnaires');
    setList(res.questionnaires);
    if (res.questionnaires[0]) setTemplate(res.questionnaires[0].definition);
  };

  useEffect(() => {
    let active = true;
    apiFetch<{ questionnaires: QuestionnaireRow[] }>('/api/v1/questionnaires')
      .then((res) => {
        if (!active) return;
        setList(res.questionnaires);
        if (res.questionnaires[0]) setTemplate(res.questionnaires[0].definition);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const addField = (sectionId: string) => {
    const newField: QuestionField = {
      id: `field_${Date.now().toString().slice(-4)}`,
      type: 'short_text',
      label: 'New question',
      required: false,
    };
    setTemplate({
      ...template,
      sections: template.sections.map((s) =>
        s.id === sectionId ? { ...s, fields: [...s.fields, newField] } : s,
      ),
    });
  };

  const updateField = (sectionId: string, fieldId: string, patch: Partial<QuestionField>) => {
    setTemplate({
      ...template,
      sections: template.sections.map((s) =>
        s.id === sectionId
          ? { ...s, fields: s.fields.map((f) => (f.id === fieldId ? { ...f, ...patch } : f)) }
          : s,
      ),
    });
  };

  const removeField = (sectionId: string, fieldId: string) => {
    setTemplate({
      ...template,
      sections: template.sections.map((s) =>
        s.id === sectionId ? { ...s, fields: s.fields.filter((f) => f.id !== fieldId) } : s,
      ),
    });
  };

  const publish = async () => {
    setSaving(true);
    setSavedMsg('');
    try {
      const res = await apiFetch<{ questionnaire: QuestionnaireRow }>('/api/v1/questionnaires', {
        method: 'POST',
        body: JSON.stringify(template),
      });
      setTemplate(res.questionnaire.definition);
      setSavedMsg(publishedMessage(res.questionnaire.slug, res.questionnaire.version));
      await load();
    } finally {
      setSaving(false);
    }
  };

  const previewEval = evaluateQuestionnaire(template, previewAnswers);

  return (
    <div className="grid gap-6 lg:grid-cols-[260px_1fr]" data-testid="questionnaire-builder">
      <div className="surface-card p-3 space-y-1.5 self-start">
        <p className="px-2 py-1 font-mono text-[10px] tracking-wider text-ink-400 uppercase">Templates</p>
        {list.map((q) => (
          <button
            key={q.id}
            type="button"
            data-testid={`select-questionnaire-${q.slug}`}
            onClick={() => {
              setTemplate(q.definition);
              setPreviewAnswers({});
            }}
            className={`w-full rounded-xl p-2.5 text-left transition-colors ${
              template.id === q.id ? 'bg-ink-950 text-white' : 'hover:bg-ink-50'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="truncate font-medium text-[13px]">{q.name}</span>
              <span className="font-mono text-[11px] opacity-75">v{q.version}</span>
            </div>
            <p className="mt-0.5 font-mono text-[11px] opacity-70">
              {q.definition.sections.reduce((acc, s) => acc + s.fields.length, 0)} questions ·{' '}
              {q.definition.rules.length} rules
            </p>
          </button>
        ))}
      </div>

      <div className="surface-card p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="min-w-0 flex-1">
            <input
              value={template.name}
              onChange={(e) => setTemplate({ ...template, name: e.target.value })}
              data-testid="questionnaire-name-input"
              className="w-full max-w-lg rounded-lg border border-transparent px-1 -ml-1 text-[17px] font-semibold text-ink-950 hover:border-border"
            />
            <p className="mt-0.5 text-[12.5px] text-ink-500">
              Sections, 10 field types, AND/OR conditional visibility, and compliance routing rules.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="toggle-questionnaire-preview"
              onClick={() => setPreviewMode((p) => !p)}
              className="btn-press flex items-center gap-1.5 rounded-xl border border-border bg-white px-3 py-2 text-[12.5px] font-medium text-ink-800 hover:bg-ink-50"
            >
              <Eye size={14} /> {previewMode ? 'Back to builder' : 'Live preview'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={publish}
              data-testid="publish-questionnaire-button"
              className="btn-press flex items-center gap-1.5 rounded-xl bg-ink-950 px-3.5 py-2 text-[13px] font-medium text-white hover:bg-ink-800"
            >
              <Save size={14} /> {saving ? 'Publishing…' : 'Publish version'}
            </button>
          </div>
        </div>

        {savedMsg && (
          <div className="rounded-xl bg-approved-soft px-3.5 py-2 text-[13px] text-approved">{savedMsg}</div>
        )}

        {previewMode ? (
          <div className="space-y-5" data-testid="questionnaire-live-preview">
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-ink-50 p-3 text-[12px]">
              <span className="font-medium text-ink-800">Live rules engine:</span>
              <StatusChip tone={previewEval.requiresReview ? 'review' : 'approved'} size="xs">
                {previewEval.requiresReview ? 'Routes to review' : 'Low risk'}
              </StatusChip>
              <span className="font-mono text-ink-500 tabular">Risk points: +{previewEval.riskPoints}</span>
              {previewEval.triggeredRules.map((r) => (
                <StatusChip key={r.ruleId} tone="review" size="xs">
                  {r.name}
                </StatusChip>
              ))}
            </div>

            {template.sections.map((sec) => (
              <div key={sec.id} className="space-y-3 rounded-xl border border-border p-4">
                <h4 className="font-semibold text-ink-950">{sec.title}</h4>
                {sec.fields
                  .filter((f) => previewEval.visibleFieldIds.includes(f.id))
                  .map((field) => (
                    <div key={field.id}>
                      <label className="block text-[12.5px] font-medium text-ink-800">
                        {field.label} {field.required && <span className="text-declined">*</span>}
                      </label>
                      {field.type === 'single_choice' && (
                        <select
                          value={String(previewAnswers[field.id] ?? '')}
                          onChange={(e) =>
                            setPreviewAnswers({ ...previewAnswers, [field.id]: e.target.value })
                          }
                          className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-[13px]"
                        >
                          <option value="">Select…</option>
                          {field.options?.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      )}
                      {field.type === 'multi_choice' && (
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {field.options?.map((o) => {
                            const cur = Array.isArray(previewAnswers[field.id])
                              ? (previewAnswers[field.id] as string[])
                              : [];
                            const checked = cur.includes(o.value);
                            return (
                              <button
                                key={o.value}
                                type="button"
                                onClick={() =>
                                  setPreviewAnswers({
                                    ...previewAnswers,
                                    [field.id]: checked
                                      ? cur.filter((x) => x !== o.value)
                                      : [...cur, o.value],
                                  })
                                }
                                className={`rounded-lg border px-2.5 py-1 text-[12px] ${
                                  checked ? 'border-brand bg-brand-soft text-brand-strong' : 'border-border'
                                }`}
                              >
                                {o.label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {field.type === 'boolean' && (
                        <div className="mt-1.5 flex gap-2">
                          {[true, false].map((val) => (
                            <button
                              key={String(val)}
                              type="button"
                              onClick={() => setPreviewAnswers({ ...previewAnswers, [field.id]: val })}
                              className={`rounded-lg border px-3 py-1 text-[12.5px] ${
                                previewAnswers[field.id] === val
                                  ? 'border-brand bg-brand-soft text-brand-strong'
                                  : 'border-border'
                              }`}
                            >
                              {val ? 'Yes' : 'No'}
                            </button>
                          ))}
                        </div>
                      )}
                      {(field.type === 'short_text' ||
                        field.type === 'long_text' ||
                        field.type === 'number' ||
                        field.type === 'date' ||
                        field.type === 'country') && (
                        <input
                          type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
                          value={String(previewAnswers[field.id] ?? '')}
                          onChange={(e) =>
                            setPreviewAnswers({
                              ...previewAnswers,
                              [field.id]: field.type === 'number' ? Number(e.target.value) : e.target.value,
                            })
                          }
                          placeholder={field.placeholder}
                          className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-[13px]"
                        />
                      )}
                    </div>
                  ))}
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-5">
            {template.sections.map((sec) => (
              <div key={sec.id} className="rounded-xl border border-border bg-ink-50/40 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-semibold text-ink-950">{sec.title}</h4>
                  <button
                    type="button"
                    data-testid={`add-field-${sec.id}`}
                    onClick={() => addField(sec.id)}
                    className="btn-press flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1 text-[12px] font-medium text-ink-800"
                  >
                    <Plus size={12} /> Add question
                  </button>
                </div>

                {sec.fields.map((field) => (
                  <div
                    key={field.id}
                    className="flex flex-wrap items-center gap-2.5 rounded-xl border border-border bg-white p-3"
                  >
                    <input
                      value={field.label}
                      onChange={(e) => updateField(sec.id, field.id, { label: e.target.value })}
                      className="min-w-[200px] flex-1 rounded-lg border border-border px-2.5 py-1.5 text-[13px] font-medium"
                    />
                    <select
                      value={field.type}
                      onChange={(e) =>
                        updateField(sec.id, field.id, { type: e.target.value as QuestionField['type'] })
                      }
                      className="rounded-lg border border-border bg-ink-50 px-2.5 py-1.5 font-mono text-[11.5px]"
                    >
                      {QUESTION_FIELD_TYPES.map((ft) => (
                        <option key={ft} value={ft}>
                          {ft}
                        </option>
                      ))}
                    </select>
                    <label className="flex items-center gap-1.5 text-[12px] text-ink-600">
                      <input
                        type="checkbox"
                        checked={field.required}
                        onChange={(e) => updateField(sec.id, field.id, { required: e.target.checked })}
                      />
                      Required
                    </label>
                    {field.visibility && (
                      <StatusChip tone="agent" size="xs">
                        Conditional
                      </StatusChip>
                    )}
                    <button
                      type="button"
                      onClick={() => removeField(sec.id, field.id)}
                      className="rounded-lg p-1.5 text-ink-400 hover:bg-declined-soft hover:text-declined"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            ))}

            <div className="rounded-xl border border-border p-4">
              <h4 className="text-[13.5px] font-semibold text-ink-950">Compliance status rules</h4>
              <div className="mt-2.5 space-y-2">
                {template.rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-ink-50 px-3 py-2 text-[12.5px]"
                  >
                    <span className="font-medium text-ink-900">{rule.name}</span>
                    <span className="text-ink-500">{rule.reason}</span>
                    <StatusChip tone="review" size="xs">
                      {rule.effect.replace(/_/g, ' ')} (+{rule.riskPoints})
                    </StatusChip>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
