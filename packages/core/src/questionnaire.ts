import { z } from 'zod';
import { isChoiceType } from './questionnaire-checks.ts';

export * from './questionnaire-checks.ts';

export const QUESTION_FIELD_TYPES = [
  'short_text',
  'long_text',
  'single_choice',
  'multi_choice',
  'date',
  'number',
  'boolean',
  'country',
  'file',
  'statement',
] as const;

export type QuestionFieldType = (typeof QUESTION_FIELD_TYPES)[number];

export const ConditionOperatorSchema = z.enum([
  'equals',
  'not_equals',
  'in',
  'not_in',
  'contains',
  'gt',
  'gte',
  'lt',
  'lte',
  'is_set',
]);
export type ConditionOperator = z.infer<typeof ConditionOperatorSchema>;

export const FieldConditionSchema = z.object({
  fieldId: z.string().min(1),
  operator: ConditionOperatorSchema,
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
});
export type FieldCondition = z.infer<typeof FieldConditionSchema>;

export const ConditionGroupSchema = z.object({
  logic: z.enum(['and', 'or']).default('and'),
  conditions: z.array(FieldConditionSchema),
});
export type ConditionGroup = z.infer<typeof ConditionGroupSchema>;

export const QuestionOptionSchema = z.object({
  value: z.string().min(1, 'Give the answer a value.'),
  label: z.string().min(1, 'Write the answer.'),
  riskPoints: z.number('Enter points from 0 to 50.').min(0, 'At least 0.').max(50, 'At most 50.').default(0),
});
export type QuestionOption = z.infer<typeof QuestionOptionSchema>;

export const QuestionFieldSchema = z.object({
  id: z.string().min(1).max(80),
  type: z.enum(QUESTION_FIELD_TYPES),
  label: z.string().min(1, 'Write the question.').max(240, 'Keep the question under 240 characters.'),
  description: z.string().max(600).optional(),
  placeholder: z.string().max(160).optional(),
  required: z.boolean().default(false),
  options: z.array(QuestionOptionSchema).optional(),
  visibility: ConditionGroupSchema.optional(),
});
export type QuestionField = z.infer<typeof QuestionFieldSchema>;

export const QuestionSectionSchema = z.object({
  id: z.string().min(1).max(80),
  title: z.string().min(1).max(160),
  description: z.string().max(500).optional(),
  visibility: ConditionGroupSchema.optional(),
  fields: z.array(QuestionFieldSchema),
});
export type QuestionSection = z.infer<typeof QuestionSectionSchema>;

export const QuestionnaireRuleSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(160),
  when: ConditionGroupSchema,
  effect: z.enum(['flag_review', 'require_edd', 'add_risk_points', 'require_second_approval']),
  riskPoints: z.number().min(0).max(60).default(15),
  reason: z.string().min(1).max(240),
});
export type QuestionnaireRule = z.infer<typeof QuestionnaireRuleSchema>;

export const QuestionnaireTemplateSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1).max(80),
  name: z.string().min(1, 'Give the questionnaire a name.').max(160, 'Keep the name under 160 characters.'),
  description: z.string().max(500).default(''),
  subjectType: z.enum(['person', 'business']),
  version: z.number().int().positive().default(1),
  sections: z.array(QuestionSectionSchema).min(1, 'A questionnaire needs at least one section.'),
  rules: z.array(QuestionnaireRuleSchema).default([]),
});
export type QuestionnaireTemplate = z.infer<typeof QuestionnaireTemplateSchema>;

export type QuestionnaireAnswers = Record<string, string | number | boolean | string[] | null | undefined>;

export function evaluateCondition(condition: FieldCondition, answers: QuestionnaireAnswers): boolean {
  const actual = answers[condition.fieldId];
  const expected = condition.value;

  switch (condition.operator) {
    case 'is_set':
      if (Array.isArray(actual)) return actual.length > 0;
      return actual !== undefined && actual !== null && actual !== '';
    case 'equals':
      return actual === expected;
    case 'not_equals':
      return actual !== expected;
    case 'in': {
      const list = Array.isArray(expected) ? expected : [];
      if (Array.isArray(actual)) return actual.some((v) => list.includes(String(v)));
      return actual !== undefined && actual !== null && list.includes(String(actual));
    }
    case 'not_in': {
      const list = Array.isArray(expected) ? expected : [];
      if (Array.isArray(actual)) return !actual.some((v) => list.includes(String(v)));
      return actual === undefined || actual === null || !list.includes(String(actual));
    }
    case 'contains': {
      if (Array.isArray(actual)) return actual.includes(String(expected ?? ''));
      return (
        typeof actual === 'string' && actual.toLowerCase().includes(String(expected ?? '').toLowerCase())
      );
    }
    case 'gt':
      return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
    case 'gte':
      return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
    case 'lt':
      return typeof actual === 'number' && typeof expected === 'number' && actual < expected;
    case 'lte':
      return typeof actual === 'number' && typeof expected === 'number' && actual <= expected;
  }
}

export function evaluateConditionGroup(
  group: ConditionGroup | undefined,
  answers: QuestionnaireAnswers,
): boolean {
  if (!group || group.conditions.length === 0) return true;
  if (group.logic === 'and') {
    return group.conditions.every((cond) => evaluateCondition(cond, answers));
  }
  return group.conditions.some((cond) => evaluateCondition(cond, answers));
}

export interface QuestionnaireEvaluation {
  valid: boolean;
  missingRequiredFieldIds: string[];
  invalidFieldIds: string[];
  visibleFieldIds: string[];
  riskPoints: number;
  requiresReview: boolean;
  requiresEdd: boolean;
  requiresSecondApproval: boolean;
  triggeredRules: Array<{
    ruleId: string;
    name: string;
    effect: QuestionnaireRule['effect'];
    reason: string;
  }>;
}

function isEmptyAnswer(value: QuestionnaireAnswers[string]): boolean {
  return (
    value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)
  );
}

function answerMatchesField(field: QuestionField, value: QuestionnaireAnswers[string]): boolean {
  if (field.type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (field.type === 'boolean' || field.type === 'statement') return typeof value === 'boolean';
  if (field.type === 'multi_choice') {
    return (
      Array.isArray(value) &&
      value.every(
        (item) => typeof item === 'string' && (!field.options || field.options.some((o) => o.value === item)),
      )
    );
  }
  if (typeof value !== 'string') return false;
  // Only a choice is held to its options: a question changed to free text may keep the options it had.
  return field.type !== 'single_choice' || !field.options || field.options.some((o) => o.value === value);
}

export function evaluateQuestionnaire(
  template: QuestionnaireTemplate,
  answers: QuestionnaireAnswers,
): QuestionnaireEvaluation {
  const missingRequiredFieldIds: string[] = [];
  const invalidFieldIds: string[] = [];
  const visibleFieldIds: string[] = [];
  let riskPoints = 0;

  for (const section of template.sections) {
    for (const field of section.fields) {
      const value = answers[field.id];
      if (!isEmptyAnswer(value) && !answerMatchesField(field, value)) invalidFieldIds.push(field.id);
    }
  }

  for (const section of template.sections) {
    if (!evaluateConditionGroup(section.visibility, answers)) continue;
    for (const field of section.fields) {
      if (!evaluateConditionGroup(field.visibility, answers)) continue;
      visibleFieldIds.push(field.id);

      const value = answers[field.id];
      const isEmpty = isEmptyAnswer(value);

      if (field.required && field.type !== 'statement' && isEmpty) {
        missingRequiredFieldIds.push(field.id);
      }

      if (field.options && isChoiceType(field.type) && !isEmpty) {
        const selected = Array.isArray(value) ? value.map(String) : [String(value)];
        for (const opt of field.options) {
          if (selected.includes(opt.value)) {
            riskPoints += opt.riskPoints;
          }
        }
      }
    }
  }

  let requiresReview = false;
  let requiresEdd = false;
  let requiresSecondApproval = false;
  const triggeredRules: QuestionnaireEvaluation['triggeredRules'] = [];

  for (const rule of template.rules) {
    if (!evaluateConditionGroup(rule.when, answers)) continue;
    triggeredRules.push({
      ruleId: rule.id,
      name: rule.name,
      effect: rule.effect,
      reason: rule.reason,
    });
    riskPoints += rule.riskPoints;
    if (rule.effect === 'flag_review') requiresReview = true;
    if (rule.effect === 'require_edd') {
      requiresReview = true;
      requiresEdd = true;
    }
    if (rule.effect === 'require_second_approval') {
      requiresReview = true;
      requiresSecondApproval = true;
    }
  }

  return {
    valid: missingRequiredFieldIds.length === 0 && invalidFieldIds.length === 0,
    missingRequiredFieldIds,
    invalidFieldIds,
    visibleFieldIds,
    riskPoints: Math.min(100, riskPoints),
    requiresReview,
    requiresEdd,
    requiresSecondApproval,
    triggeredRules,
  };
}

export const STARTER_KYC_QUESTIONNAIRE: QuestionnaireTemplate = {
  id: 'q-kyc-sof-v1',
  slug: 'kyc-source-of-funds',
  name: 'Individual Source of Funds & Risk Profile',
  description: 'Collects employment status, expected activity, source of funds, and PEP self-declaration.',
  subjectType: 'person',
  version: 1,
  sections: [
    {
      id: 'sec-profile',
      title: 'Financial profile',
      description: 'Helps establish expected account activity.',
      fields: [
        {
          id: 'employment_status',
          type: 'single_choice',
          label: 'Employment status',
          required: true,
          options: [
            { value: 'employed', label: 'Employed full-time or part-time', riskPoints: 0 },
            { value: 'self_employed', label: 'Self-employed / Founder', riskPoints: 5 },
            { value: 'retired', label: 'Retired', riskPoints: 0 },
            { value: 'student', label: 'Student', riskPoints: 5 },
            { value: 'unemployed', label: 'Not currently employed', riskPoints: 10 },
          ],
        },
        {
          id: 'source_of_funds',
          type: 'multi_choice',
          label: 'Primary source of funds',
          required: true,
          options: [
            { value: 'salary', label: 'Salary or wages', riskPoints: 0 },
            { value: 'savings', label: 'Personal savings', riskPoints: 0 },
            { value: 'business_income', label: 'Business profits or dividends', riskPoints: 5 },
            { value: 'investments', label: 'Investments or securities', riskPoints: 5 },
            { value: 'crypto', label: 'Digital assets / cryptocurrency', riskPoints: 20 },
            { value: 'inheritance', label: 'Inheritance or gift', riskPoints: 10 },
          ],
        },
        {
          id: 'crypto_details',
          type: 'long_text',
          label: 'Describe the origin of your digital asset holdings',
          placeholder: 'Exchange name, approximate acquisition year, and supporting records',
          required: true,
          visibility: {
            logic: 'and',
            conditions: [{ fieldId: 'source_of_funds', operator: 'contains', value: 'crypto' }],
          },
        },
        {
          id: 'expected_monthly_volume_usd',
          type: 'number',
          label: 'Expected monthly volume (USD)',
          placeholder: '5000',
          required: true,
        },
      ],
    },
    {
      id: 'sec-declarations',
      title: 'Compliance declarations',
      fields: [
        {
          id: 'is_pep',
          type: 'boolean',
          label: 'Are you or an immediate family member a politically exposed person (PEP)?',
          required: true,
        },
        {
          id: 'pep_role',
          type: 'short_text',
          label: 'Specify the public office or relationship',
          required: true,
          visibility: {
            logic: 'and',
            conditions: [{ fieldId: 'is_pep', operator: 'equals', value: true }],
          },
        },
        {
          id: 'us_tax_person',
          type: 'boolean',
          label: 'Are you a US citizen or tax resident?',
          required: true,
        },
        {
          id: 'attestation',
          type: 'statement',
          label: 'I confirm that the information provided is accurate and up to date.',
          required: false,
        },
      ],
    },
  ],
  rules: [
    {
      id: 'rule-crypto-edd',
      name: 'Digital assets EDD trigger',
      when: {
        logic: 'and',
        conditions: [{ fieldId: 'source_of_funds', operator: 'contains', value: 'crypto' }],
      },
      effect: 'require_edd',
      riskPoints: 15,
      reason: 'Digital assets declared as source of funds; requires reviewer inspection.',
    },
    {
      id: 'rule-pep-review',
      name: 'Self-declared PEP',
      when: {
        logic: 'and',
        conditions: [{ fieldId: 'is_pep', operator: 'equals', value: true }],
      },
      effect: 'require_second_approval',
      riskPoints: 25,
      reason: 'Applicant self-declared PEP status; requires senior second approval.',
    },
    {
      id: 'rule-high-volume',
      name: 'High expected monthly volume',
      when: {
        logic: 'and',
        conditions: [{ fieldId: 'expected_monthly_volume_usd', operator: 'gte', value: 50000 }],
      },
      effect: 'flag_review',
      riskPoints: 15,
      reason: 'Expected monthly volume meets or exceeds $50,000 review threshold.',
    },
  ],
};

export const STARTER_KYB_QUESTIONNAIRE: QuestionnaireTemplate = {
  id: 'q-kyb-intake-v1',
  slug: 'kyb-business-profile',
  name: 'Business Profile & Operating Footprint',
  description:
    'Captures industry classification, operating countries, expected volume, and ownership confirmations.',
  subjectType: 'business',
  version: 1,
  sections: [
    {
      id: 'sec-business',
      title: 'Business operations',
      fields: [
        {
          id: 'industry',
          type: 'single_choice',
          label: 'Primary industry',
          required: true,
          options: [
            { value: 'saas', label: 'Software / SaaS', riskPoints: 0 },
            { value: 'ecommerce', label: 'E-commerce & retail', riskPoints: 5 },
            { value: 'logistics', label: 'Wholesale, trade & logistics', riskPoints: 5 },
            { value: 'professional_services', label: 'Consulting & professional services', riskPoints: 5 },
            { value: 'fintech_msb', label: 'Financial services / MSB', riskPoints: 20 },
            { value: 'digital_assets', label: 'Digital assets / Web3', riskPoints: 25 },
          ],
        },
        {
          id: 'operating_countries',
          type: 'short_text',
          label: 'Primary operating countries',
          placeholder: 'GB, NL, DE',
          required: true,
        },
        {
          id: 'expected_annual_volume_usd',
          type: 'number',
          label: 'Expected annual payment volume (USD)',
          placeholder: '250000',
          required: true,
        },
        {
          id: 'regulated_entity',
          type: 'boolean',
          label: 'Is this business licensed or regulated by a financial authority?',
          required: true,
        },
        {
          id: 'regulator_license',
          type: 'short_text',
          label: 'Regulator name and licence number',
          required: true,
          visibility: {
            logic: 'and',
            conditions: [{ fieldId: 'regulated_entity', operator: 'equals', value: true }],
          },
        },
      ],
    },
  ],
  rules: [
    {
      id: 'rule-high-risk-industry',
      name: 'Elevated industry review',
      when: {
        logic: 'or',
        conditions: [
          { fieldId: 'industry', operator: 'equals', value: 'fintech_msb' },
          { fieldId: 'industry', operator: 'equals', value: 'digital_assets' },
        ],
      },
      effect: 'require_edd',
      riskPoints: 20,
      reason: 'Industry category requires enhanced due diligence.',
    },
  ],
};
