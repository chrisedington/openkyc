import type {
  CheckKind,
  ConditionGroup,
  FieldCondition,
  QuestionFieldType,
  QuestionnaireRule,
  QuestionnaireTemplate,
  WorkflowBranchRule,
  WorkflowStepKind,
} from '@openkyc/core/browser';
import { countryName } from '../../lib/country-name.ts';
import { listed } from '../../lib/text.ts';

/** The words this page uses for what the schema names. One place, so no screen shows an identifier. */

export const SUBJECT_WORDS: Record<'person' | 'business', string> = {
  person: 'For people',
  business: 'For businesses',
};

export interface StepOption {
  kind: WorkflowStepKind;
  label: string;
  desc: string;
  /** The applicant does it, as opposed to a check that runs on its own. */
  interactive: boolean;
  /** Offered only to flows for this kind of subject. */
  only?: 'person' | 'business';
}

export const STEP_OPTIONS: readonly StepOption[] = [
  {
    kind: 'id_document',
    label: 'Identity document',
    interactive: true,
    desc: 'A photo of a passport, national ID or driving licence, read and checked.',
  },
  {
    kind: 'liveness_selfie',
    label: 'Selfie',
    interactive: true,
    desc: 'A short live selfie, compared with the photo on the document.',
  },
  {
    kind: 'proof_of_address',
    label: 'Proof of address',
    interactive: true,
    desc: 'A utility bill or bank statement, no older than the policy allows.',
  },
  {
    kind: 'questionnaire',
    label: 'Questionnaire',
    interactive: true,
    desc: 'Your own questions, such as source of funds or what the business does.',
  },
  {
    kind: 'company_details',
    label: 'Company details',
    interactive: true,
    desc: 'Legal name, registration number, country and what the business does.',
    only: 'business',
  },
  {
    kind: 'registry_ownership',
    label: 'Registry and owners',
    interactive: true,
    desc: 'The company is looked up in its official register, and its owners traced through holding companies.',
    only: 'business',
  },
  {
    kind: 'corporate_documents',
    label: 'Company documents',
    interactive: true,
    desc: 'A certificate of incorporation or a shareholder register.',
    only: 'business',
  },
  {
    kind: 'sanctions_screening',
    label: 'Sanctions and PEP screening',
    interactive: false,
    desc: 'The applicant, and a business’s owners, are looked for on sanctions and politically exposed person lists.',
  },
  {
    kind: 'adverse_media',
    label: 'Adverse media search',
    interactive: false,
    desc: 'News is searched for the applicant’s name, and each result is judged for whether it is about them.',
  },
  {
    kind: 'device_ip',
    label: 'Device and network',
    interactive: false,
    desc: 'Looks for a VPN, Tor or data-centre connection, a location far from the stated country, and a device seen on other cases.',
  },
  {
    kind: 'identity_records',
    label: 'Records check',
    interactive: false,
    desc: 'Name, date of birth, ID number and address against government and credit records. The provider bills each check.',
    only: 'person',
  },
];

export const CHECK_WORDS: Record<CheckKind, string> = {
  id_document: 'Identity document',
  liveness_face: 'Selfie',
  proof_of_address: 'Proof of address',
  questionnaire: 'Questionnaire',
  company_registry: 'Company registry',
  ownership_ubo: 'Owners',
  directors: 'Directors',
  corporate_documents: 'Company documents',
  business_activity: 'Business activity',
  sanctions_pep: 'Sanctions and PEP screening',
  adverse_media: 'Adverse media',
  device_ip: 'Device and network',
  identity_records: 'Records check',
};

type Condition = WorkflowBranchRule['condition'];
type Action = WorkflowBranchRule['action'];

/** What a rule can look at, as the choice in its editor. */
export const CONDITION_CHOICES: ReadonlyArray<{ kind: Condition['kind']; label: string }> = [
  { kind: 'risk_score_gte', label: 'The risk score reaches a number' },
  { kind: 'country_in', label: 'The case names a country' },
  { kind: 'check_status', label: 'A check fails or needs a review' },
  { kind: 'questionnaire_flag', label: 'The questionnaire raises a flag' },
  { kind: 'sanctions_possible_match', label: 'Screening finds a possible match' },
  { kind: 'device_vpn_detected', label: 'The device is on a VPN or Tor' },
];

/** What a rule can do, as the choice in its editor. */
export const ACTION_CHOICES: ReadonlyArray<{ kind: Action['kind']; label: string }> = [
  { kind: 'route_review', label: 'A person reviews the case' },
  { kind: 'require_second_approval', label: 'A second reviewer must agree' },
  { kind: 'add_tag', label: 'Tag the case' },
];

export const FLAG_WORDS: Record<'review' | 'edd' | 'second_approval', string> = {
  review: 'a review',
  edd: 'enhanced due diligence',
  second_approval: 'a second approval',
};

const countryWords = (code: string) => countryName(code) ?? code;

/** A rule's condition as the middle of a sentence: "the risk score is 50 or more". */
export function conditionWords(condition: Condition): string {
  switch (condition.kind) {
    case 'risk_score_gte':
      return `the risk score is ${Number.isFinite(condition.threshold) ? condition.threshold : '…'} or more`;
    case 'country_in':
      return condition.countries.length === 0
        ? 'the case names one of the countries below'
        : `the case names ${listed(condition.countries.map(countryWords)).replace(/ and ([^,]+)$/, ' or $1')}`;
    case 'check_status':
      return `the check “${CHECK_WORDS[condition.checkKind]}” ${
        condition.status === 'failed' ? 'fails' : 'needs a review'
      }`;
    case 'questionnaire_flag':
      return `the questionnaire asks for ${FLAG_WORDS[condition.flag]}`;
    case 'sanctions_possible_match':
      return 'screening finds a possible match';
    case 'device_vpn_detected':
      return 'the device is on a VPN or Tor';
  }
}

/** What a rule does, as the end of a sentence: "a person reviews the case". */
export function actionWords(action: Action): string {
  switch (action.kind) {
    case 'route_review':
      return 'a person reviews the case';
    case 'require_second_approval':
      return 'a person reviews the case and a second reviewer must agree';
    case 'add_tag':
      return action.tag ? `the case is tagged “${action.tag}”` : 'the case is tagged';
  }
}

/** A name for a rule nobody has named yet, from what it looks at. */
export function conditionName(condition: Condition): string {
  switch (condition.kind) {
    case 'risk_score_gte':
      return 'High risk score';
    case 'country_in':
      return 'Named country';
    case 'check_status':
      return `${CHECK_WORDS[condition.checkKind]} ${condition.status === 'failed' ? 'fails' : 'needs a review'}`;
    case 'questionnaire_flag':
      return 'Questionnaire flag';
    case 'sanctions_possible_match':
      return 'Possible screening match';
    case 'device_vpn_detected':
      return 'VPN or Tor';
  }
}

/** The reason a reviewer reads when nobody has written one: the condition as a sentence. */
export function conditionReason(condition: Condition): string {
  const words = conditionWords(condition);
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
}

/** "When the risk score is 50 or more, a person reviews the case." */
export const ruleSentence = (rule: WorkflowBranchRule): string =>
  `When ${conditionWords(rule.condition)}, ${actionWords(rule.action)}.`;

export const QUESTION_TYPE_WORDS: Record<QuestionFieldType, string> = {
  short_text: 'Short text',
  long_text: 'Long text',
  single_choice: 'One choice',
  multi_choice: 'Several choices',
  date: 'Date',
  number: 'Number',
  boolean: 'Yes or no',
  country: 'Country',
  file: 'File (applicants cannot send one yet)',
  statement: 'Text to read, no answer',
};

/** The types a question can be given. A file has no control in the applicant's form, so it is not offered. */
export const OFFERED_QUESTION_TYPES: readonly QuestionFieldType[] = [
  'short_text',
  'long_text',
  'single_choice',
  'multi_choice',
  'boolean',
  'number',
  'date',
  'country',
  'statement',
];

export const EFFECT_WORDS: Record<QuestionnaireRule['effect'], string> = {
  flag_review: 'A person reviews the case',
  require_edd: 'Enhanced due diligence',
  add_risk_points: 'Adds to the risk score',
  require_second_approval: 'A second reviewer must agree',
};

const either = (words: readonly string[]) => listed(words).replace(/ and ([^,]+)$/, ' or $1');

/** One condition on an answer: "“Are you a PEP?” is Yes". */
export function answerConditionWords(template: QuestionnaireTemplate, condition: FieldCondition): string {
  const field = template.sections.flatMap((s) => s.fields).find((f) => f.id === condition.fieldId);
  const asked = field ? `“${field.label}”` : 'a question that was removed';
  const say = (value: string | number | boolean): string => {
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'number') return value.toLocaleString('en');
    return `“${field?.options?.find((option) => option.value === value)?.label ?? value}”`;
  };
  const value = condition.value;
  const many = Array.isArray(value) ? value.map(say) : value === undefined ? [] : [say(value)];
  switch (condition.operator) {
    case 'is_set':
      return `${asked} is answered`;
    case 'equals':
      return `${asked} is ${many[0] ?? 'empty'}`;
    case 'not_equals':
      return `${asked} is not ${many[0] ?? 'empty'}`;
    case 'in':
      return `${asked} is ${either(many)}`;
    case 'not_in':
      return `${asked} is not ${either(many)}`;
    case 'contains':
      return `${asked} includes ${many[0] ?? 'nothing'}`;
    case 'gt':
      return `${asked} is more than ${many[0]}`;
    case 'gte':
      return `${asked} is ${many[0]} or more`;
    case 'lt':
      return `${asked} is less than ${many[0]}`;
    case 'lte':
      return `${asked} is ${many[0]} or less`;
  }
}

/** Every condition of a rule or of a question shown only sometimes, joined as the group joins them. */
export function conditionGroupWords(template: QuestionnaireTemplate, group: ConditionGroup): string {
  const parts = group.conditions.map((condition) => answerConditionWords(template, condition));
  return parts.join(group.logic === 'or' ? ', or ' : ', and ');
}
