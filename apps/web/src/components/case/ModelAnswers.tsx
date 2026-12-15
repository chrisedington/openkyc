import { Scale } from 'lucide-react';
import {
  activityAnswers,
  adverseArticleAnswers,
  documentAnswers,
  modelsAgree,
  type JudgmentFinding,
  type ModelAnswer,
} from '@openkyc/core/browser';
import type { CheckRow } from './types.ts';

const FINDINGS: Record<JudgmentFinding, { says: string; measure: string }> = {
  same_person: { says: 'May be the same person', measure: 'same person' },
  not_same_person: { says: 'Likely not the same person', measure: 'same person' },
  altered: { says: 'May be altered', measure: 'tamper risk' },
  not_altered: { says: 'No sign of alteration', measure: 'tamper risk' },
  prohibited: { says: 'May be a prohibited activity', measure: 'prohibited' },
  activity_mismatch: { says: 'Does not clearly match the declared activity', measure: 'match' },
  activity_match: { says: 'Matches the declared activity', measure: 'match' },
  adverse: { says: 'Reports financial crime by the subject', measure: 'relevance' },
  not_adverse: { says: 'Not adverse for the subject', measure: 'relevance' },
};

/** A model's name without the provider before it, which the tooltip keeps. */
const nameOf = (modelId: string) => modelId.slice(modelId.indexOf(':') + 1) || modelId;

/**
 * What each judging model answered, when several did. Combined, the most cautious answer counts, so
 * where they differ the cautious answers are the ones that decided. Shows nothing for one model.
 */
export function ModelAnswers({
  answers,
  testId,
  className = '',
}: {
  answers: ModelAnswer[];
  testId: string;
  className?: string;
}) {
  if (answers.length < 2) return null;
  const agree = modelsAgree(answers);
  return (
    <div className={className} data-testid={testId} data-agree={agree}>
      <p
        className={`flex items-center gap-1.5 text-[12px] font-medium ${agree ? 'text-agent' : 'text-review'}`}
      >
        <Scale size={13} className="shrink-0" aria-hidden />
        {agree
          ? `${answers.length} judging models agree`
          : `${answers.length} judging models differ · the most cautious answer counts`}
      </p>
      <ul className="mt-1 ml-[6px] space-y-0.5 border-l border-border pl-3">
        {answers.map((answer) => {
          const finding = FINDINGS[answer.finding];
          return (
            <li key={answer.modelId} className="flex flex-wrap items-baseline gap-x-2 text-[12.5px]">
              <span className="font-mono text-[11.5px] text-ink-500" title={answer.modelId}>
                {nameOf(answer.modelId)}
              </span>
              <span className={answer.cautious ? 'text-review' : 'text-ink-700'}>{finding.says}</span>
              <span className="font-mono text-[11px] text-ink-500 tabular">
                {finding.measure} {Math.round(answer.probability * 100)}%
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** What several models answered for a check, one group per thing judged: a news check judges each article. */
function judgedIn(check: CheckRow): Array<{ key: string; about?: string; answers: ModelAnswer[] }> {
  switch (check.kind) {
    case 'id_document':
      return [{ key: check.id, answers: documentAnswers(check.data['judgment']) }];
    case 'business_activity':
      return [{ key: check.id, answers: activityAnswers(check.data['activity']) }];
    case 'adverse_media':
      return adverseArticleAnswers(check.data).map((article, i) => ({
        key: `${check.id}-${i}`,
        about: article.title,
        answers: article.answers,
      }));
    default:
      return [];
  }
}

/** The answers behind a check that several decision models judged, under the check's own heading. */
export function CheckAnswers({ check }: { check: CheckRow }) {
  return judgedIn(check).map(({ key, about, answers }) =>
    about ? (
      <div key={key} className="mt-2.5">
        <p className="mb-1 truncate text-[12.5px] text-ink-700" title={about}>
          {about}
        </p>
        <ModelAnswers answers={answers} testId={`model-answers-${key}`} />
      </div>
    ) : (
      <ModelAnswers key={key} answers={answers} testId={`model-answers-${key}`} className="mt-2.5" />
    ),
  );
}
