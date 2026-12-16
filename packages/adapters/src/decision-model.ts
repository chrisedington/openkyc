import { choice, noul, score, TypeSafeClient } from '@typesafe-ai/sdk';
import { sameCountry } from '@openkyc/core';
import type {
  ActivityJudgment,
  AdapterDescriptor,
  AdverseMediaJudgment,
  DecisionModelAdapter,
  DocumentJudgment,
  ScreeningJudgment,
} from './contracts.ts';

/** The broad industries a business's website is sorted into, with what each covers. */
export const INDUSTRY_CATEGORIES = {
  software_saas: 'Software, developer tools, or cloud services',
  ecommerce_retail: 'Online or physical retail and consumer goods',
  logistics_trade: 'Wholesale, manufacturing, shipping, or B2B trade',
  professional_services: 'Consulting, legal, accounting, or agency services',
  financial_services: 'Payments, lending, brokerage, or money services',
  digital_assets: 'Cryptocurrency, tokens, or Web3 services',
  other_unclear: 'Unrelated, parked page, or insufficient information',
} as const;

/**
 * All TypeSafe Jev question wording and criteria live here so compliance teams
 * can inspect, audit, and version every System One judgment in one module.
 */
export const JEV_QUESTIONS = {
  screening: {
    sameEntity: noul('Do `subject` and `watchlistEntry` refer to the same real individual or legal entity?', {
      true: 'Name, birth year, and nationality align closely enough that they likely refer to the same person or company',
      false:
        'Clear distinguishing facts such as a large birth-year gap or conflicting nationality indicate different people or entities',
    }),
    matchStrength: score('How strong is the identity overlap between `subject` and `watchlistEntry`?', [
      'Unrelated entities with superficial name similarity only',
      'Partial name match with conflicting biographical identifiers',
      'Plausible match requiring a human compliance reviewer to investigate',
      'Strong multi-field match across name, birth year, and nationality',
    ] as const),
  },
  document: {
    legible: noul('Does `document` contain complete, legible identity fields without truncation?', {
      true: 'All key identity fields are clearly readable',
      false: 'Key fields are missing, garbled, or unreadable',
    }),
    tamperRisk: noul(
      'Do the MRZ warnings or field inconsistencies in `document` indicate possible tampering or mismatch?',
      {
        true: 'Check digits failed or extracted identity data conflicts with declared applicant details',
        false: 'All check digits and identity fields are internally consistent',
      },
    ),
    quality: choice('Classify the usability of `document` for identity verification.', {
      clear: 'Complete, valid check digits, and consistent with applicant profile',
      usable: 'Readable with minor formatting differences that a reviewer can verify',
      blurry: 'Missing or garbled fields making verification unreliable',
      suspicious: 'Failed check digits or contradictory identity attributes',
    }),
  },
  activity: {
    matchesDeclared: noul(
      'Does `websiteExcerpt` describe products or services consistent with `declaredActivity` for `legalName`?',
      {
        true: 'The public website reflects the same business model and industry declared in onboarding',
        false:
          'The website describes a different business, is parked/empty, or contradicts the declared activity',
      },
    ),
    prohibitedRisk: noul(
      'Does `websiteExcerpt` suggest unlicensed gambling, sanctions evasion, adult content, or illicit financial services?',
      {
        true: 'Explicit indicators of prohibited or unlicensed high-risk activity appear in the text',
        false: 'The text describes ordinary commercial or regulated activity',
      },
    ),
    industryCategory: choice(
      'Which broad industry category best describes `websiteExcerpt`?',
      INDUSTRY_CATEGORIES,
    ),
  },
  media: {
    relevantCrime: noul(
      'Does `article` report fraud, money laundering, sanctions evasion, bribery, or regulatory enforcement involving `subjectName`?',
      {
        true: 'The article directly links the named subject to financial crime or regulatory sanctions',
        false: 'The article is routine business news, unrelated, or refers to a different party',
      },
    ),
    severity: score('How severe is the compliance risk described in `article` for `subjectName`?', [
      'No adverse compliance risk reported',
      'Minor civil dispute or routine regulatory filing',
      'Active regulatory investigation, fine, or fraud allegation',
      'Criminal indictment, conviction, or sanctions enforcement',
    ] as const),
  },
} as const;

export class TypeSafeJevAdapter implements DecisionModelAdapter {
  readonly judgingModels = 1;
  readonly descriptor: AdapterDescriptor = {
    id: 'typesafe-jev',
    family: 'decision_model',
    name: 'TypeSafe Jev (System One)',
    description: 'Calibrated System One decision model returning typed probabilities (noul, choice, score).',
    costTier: 'low_cost',
    requiresCredentials: true,
  };

  private readonly client: TypeSafeClient;
  private readonly model: string;

  /** `apiKey` is the workspace's own. Passing it always keeps the client from reading TYPESAFE_API_KEY. */
  constructor(options: { apiKey: string; baseURL?: string; model?: string; fetch?: typeof fetch }) {
    this.client = new TypeSafeClient({
      apiKey: options.apiKey,
      baseURL: options.baseURL,
      fetch: options.fetch,
    });
    this.model = options.model ?? 'jev';
  }

  async judgeScreeningMatch(input: {
    subjectName: string;
    subjectBirthYear?: number;
    subjectNationality?: string;
    matchedName: string;
    matchedBirthYear?: number;
    matchedNationality?: string;
    listName: string;
    programs: string[];
  }): Promise<ScreeningJudgment> {
    const { answers } = await this.client.systemOne({
      model: this.model,
      state: {
        subject: {
          name: input.subjectName,
          birthYear: input.subjectBirthYear ?? null,
          nationality: input.subjectNationality ?? null,
        },
        watchlistEntry: {
          name: input.matchedName,
          birthYear: input.matchedBirthYear ?? null,
          nationality: input.matchedNationality ?? null,
          listName: input.listName,
          programs: input.programs,
        },
      },
      questions: JEV_QUESTIONS.screening,
    });

    const sameEntityProb = answers.sameEntity.noul;
    const scorePos = answers.matchStrength.score;
    const matchStrength: ScreeningJudgment['matchStrength'] =
      scorePos >= 2.2 ? 'strong' : scorePos >= 1.1 ? 'possible' : 'weak';

    return {
      sameEntityProbability: Number(sameEntityProb.toFixed(4)),
      falsePositiveProbability: Number((1 - sameEntityProb).toFixed(4)),
      matchStrength,
      modelId: this.model,
      probabilities: {
        sameEntity: sameEntityProb,
        matchScoreIndex: scorePos,
      },
    };
  }

  async judgeDocumentQuality(input: {
    documentType: string;
    mrzValid: boolean;
    mrzWarnings: string[];
    extractedTextSummary: string;
    declaredName?: string;
  }): Promise<DocumentJudgment> {
    const { answers } = await this.client.systemOne({
      model: this.model,
      state: {
        document: {
          documentType: input.documentType,
          mrzValid: input.mrzValid,
          mrzWarnings: input.mrzWarnings,
          extractedTextSummary: input.extractedTextSummary.slice(0, 2000),
          declaredName: input.declaredName ?? null,
        },
      },
      questions: JEV_QUESTIONS.document,
    });

    const quality = answers.quality.choice as DocumentJudgment['documentQuality'];
    return {
      legibleProbability: Number(answers.legible.noul.toFixed(4)),
      tamperRiskProbability: Number(answers.tamperRisk.noul.toFixed(4)),
      consistentProbability: Number((1 - answers.tamperRisk.noul).toFixed(4)),
      documentQuality: quality,
      modelId: this.model,
    };
  }

  async judgeBusinessActivity(input: {
    legalName: string;
    declaredActivity: string;
    websiteExcerpt: string;
  }): Promise<ActivityJudgment> {
    const { answers } = await this.client.systemOne({
      model: this.model,
      state: {
        legalName: input.legalName,
        declaredActivity: input.declaredActivity,
        websiteExcerpt: input.websiteExcerpt.slice(0, 3500),
      },
      questions: JEV_QUESTIONS.activity,
    });

    return {
      matchesDeclaredActivityProbability: Number(answers.matchesDeclared.noul.toFixed(4)),
      prohibitedRiskProbability: Number(answers.prohibitedRisk.noul.toFixed(4)),
      industryCategory: String(answers.industryCategory.choice),
      modelId: this.model,
    };
  }

  async judgeAdverseMedia(input: {
    subjectName: string;
    articleTitle: string;
    articleSnippet: string;
  }): Promise<AdverseMediaJudgment> {
    const { answers } = await this.client.systemOne({
      model: this.model,
      state: {
        subjectName: input.subjectName,
        article: {
          title: input.articleTitle,
          snippet: input.articleSnippet.slice(0, 1500),
        },
      },
      questions: JEV_QUESTIONS.media,
    });

    const sevScore = answers.severity.score;
    const severity: AdverseMediaJudgment['severity'] =
      sevScore >= 2.5 ? 'severe' : sevScore >= 1.5 ? 'moderate' : sevScore >= 0.6 ? 'low' : 'none';

    return {
      relevantFinancialCrimeProbability: Number(answers.relevantCrime.noul.toFixed(4)),
      severity,
      modelId: this.model,
    };
  }
}

/**
 * Deterministic offline fallback when no external decision model is configured.
 * Uses transparent rules in code to return calibrated probability estimates.
 */
export class DeterministicDecisionAdapter implements DecisionModelAdapter {
  /** Rules in code, not a model. */
  readonly judgingModels = 0;
  readonly descriptor: AdapterDescriptor = {
    id: 'deterministic-decision',
    family: 'decision_model',
    name: 'Built-in Deterministic Rules',
    description: 'Zero-dependency rule-based fallback when TypeSafe Jev is not configured.',
    costTier: 'free',
    requiresCredentials: false,
  };

  async judgeScreeningMatch(input: {
    subjectName: string;
    subjectBirthYear?: number;
    subjectNationality?: string;
    matchedName: string;
    matchedBirthYear?: number;
    matchedNationality?: string;
    listName: string;
    programs: string[];
  }): Promise<ScreeningJudgment> {
    let sameProb = 0.55;
    if (input.subjectBirthYear !== undefined && input.matchedBirthYear !== undefined) {
      const delta = Math.abs(input.subjectBirthYear - input.matchedBirthYear);
      if (delta === 0) sameProb += 0.3;
      else if (delta >= 10) sameProb -= 0.4;
    }
    // Compared as countries: `GBR` and `GB` agree, and a list that writes `Iran` neither agrees nor
    // differs, so it cannot make a match look less likely.
    const nationality = sameCountry(input.subjectNationality, input.matchedNationality);
    if (nationality === true) sameProb += 0.1;
    else if (nationality === false) sameProb -= 0.1;
    sameProb = Math.min(0.98, Math.max(0.04, Number(sameProb.toFixed(4))));
    return {
      sameEntityProbability: sameProb,
      falsePositiveProbability: Number((1 - sameProb).toFixed(4)),
      matchStrength: sameProb >= 0.7 ? 'strong' : sameProb >= 0.3 ? 'possible' : 'weak',
      modelId: 'deterministic-v1',
      probabilities: { sameEntity: sameProb },
    };
  }

  async judgeDocumentQuality(input: {
    mrzValid: boolean;
    mrzWarnings: string[];
    extractedTextSummary: string;
  }): Promise<DocumentJudgment> {
    const hasText = input.extractedTextSummary.trim().length > 10;
    const tamperProb = input.mrzValid && input.mrzWarnings.length === 0 ? 0.05 : 0.75;
    return {
      legibleProbability: hasText ? 0.92 : 0.35,
      tamperRiskProbability: tamperProb,
      consistentProbability: Number((1 - tamperProb).toFixed(4)),
      documentQuality: !hasText ? 'blurry' : tamperProb > 0.5 ? 'suspicious' : 'clear',
      modelId: 'deterministic-v1',
    };
  }

  async judgeBusinessActivity(input: {
    declaredActivity: string;
    websiteExcerpt: string;
  }): Promise<ActivityJudgment> {
    const declaredTokens = input.declaredActivity
      .toLowerCase()
      .split(/\W+/)
      .filter((t) => t.length > 3);
    const webLower = input.websiteExcerpt.toLowerCase();
    const hits = declaredTokens.filter((t) => webLower.includes(t)).length;
    const ratio = declaredTokens.length > 0 ? hits / declaredTokens.length : 0.5;
    const prohibited = /(unlicensed casino|darknet|mixer|sanctions bypass)/i.test(webLower);
    return {
      matchesDeclaredActivityProbability: Number(Math.min(0.95, Math.max(0.2, ratio + 0.35)).toFixed(4)),
      prohibitedRiskProbability: prohibited ? 0.88 : 0.04,
      industryCategory: 'other_unclear',
      modelId: 'deterministic-v1',
    };
  }

  async judgeAdverseMedia(input: {
    subjectName: string;
    articleTitle: string;
    articleSnippet: string;
  }): Promise<AdverseMediaJudgment> {
    const combined = `${input.articleTitle} ${input.articleSnippet}`.toLowerCase();
    const severeTerms = /(indicted|convicted|sanctioned|money laundering|fraud scheme)/i.test(combined);
    const modTerms = /(fined|investigation|penalty|regulatory enforcement)/i.test(combined);
    const mentionsSubject = combined.includes(input.subjectName.toLowerCase().split(' ')[0] ?? '');
    if (mentionsSubject && severeTerms) {
      return { relevantFinancialCrimeProbability: 0.85, severity: 'severe', modelId: 'deterministic-v1' };
    }
    if (mentionsSubject && modTerms) {
      return { relevantFinancialCrimeProbability: 0.68, severity: 'moderate', modelId: 'deterministic-v1' };
    }
    return { relevantFinancialCrimeProbability: 0.12, severity: 'none', modelId: 'deterministic-v1' };
  }
}
