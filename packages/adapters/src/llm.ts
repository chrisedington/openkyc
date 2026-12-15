import { createOpenAI } from '@ai-sdk/openai';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { createGateway, generateText, Output, type LanguageModel } from 'ai';
import { z } from 'zod';
import type { AdapterDescriptor, ModelAdapter } from './contracts.ts';

const CaseSummarySchema = z.object({
  headline: z.string().max(180),
  notes: z.array(z.string().max(240)).max(5),
});

export type LlmGatewayProvider = 'openrouter' | 'vercel_ai_gateway' | 'ollama' | 'openai_compatible';

export interface AiSdkModelConfig {
  provider: LlmGatewayProvider;
  modelId: string;
  apiKey?: string;
  baseUrl?: string;
}

export function buildLanguageModel(config: AiSdkModelConfig): LanguageModel {
  switch (config.provider) {
    case 'openrouter': {
      const or = createOpenRouter({
        apiKey: config.apiKey ?? process.env['OPENROUTER_API_KEY'],
        headers: { 'X-Title': 'OpenKYC' },
      });
      return or.chat(config.modelId) as unknown as LanguageModel;
    }
    case 'vercel_ai_gateway': {
      const gw = createGateway({
        apiKey: config.apiKey ?? process.env['AI_GATEWAY_API_KEY'],
      });
      return gw(config.modelId) as unknown as LanguageModel;
    }
    case 'ollama':
    case 'openai_compatible': {
      const client = createOpenAI({
        apiKey: config.apiKey ?? process.env['OPENAI_API_KEY'] ?? 'ollama',
        baseURL: config.baseUrl ?? process.env['OLLAMA_BASE_URL'] ?? 'http://127.0.0.1:11434/v1',
      });
      return client.chat(config.modelId) as unknown as LanguageModel;
    }
  }
}

/**
 * The text model, through the provider-neutral Vercel AI SDK: OpenRouter, Vercel AI Gateway, or a local
 * Ollama or OpenAI-compatible server. It writes the reviewer's summary from the check results.
 */
export class AiSdkModelAdapter implements ModelAdapter {
  readonly descriptor: AdapterDescriptor;
  readonly modelId: string;
  private readonly model: LanguageModel;

  constructor(config: AiSdkModelConfig) {
    this.modelId = `${config.provider}:${config.modelId}`;
    this.model = buildLanguageModel(config);
    this.descriptor = {
      id: `llm-${config.provider}`,
      family: 'model',
      name:
        config.provider === 'openrouter'
          ? 'OpenRouter LLM Gateway'
          : config.provider === 'vercel_ai_gateway'
            ? 'Vercel AI Gateway'
            : 'Local / OpenAI-Compatible LLM',
      description: 'Writes the summary a reviewer reads first, through the provider-neutral AI SDK.',
      costTier: config.provider === 'ollama' ? 'free' : 'low_cost',
      requiresCredentials: config.provider !== 'ollama',
    };
  }

  async summarizeCaseForReviewer(input: {
    subjectType: 'person' | 'business';
    checkSummaries: Array<{ label: string; status: string; detail: string; evidenceIds: string[] }>;
    pendingMatchCount: number;
    riskLevel: 'low' | 'medium' | 'high';
  }): Promise<{ headline: string; notes: string[] }> {
    const { output } = await generateText({
      model: this.model,
      output: Output.object({ schema: CaseSummarySchema }),
      system:
        'Write a concise, calm headline for a human compliance reviewer. ' +
        'Agents recommend; people decide. Never claim certainty on sanctions hits; state facts plainly.',
      prompt: JSON.stringify(input),
    });

    return { headline: output.headline, notes: output.notes };
  }
}

export class DeterministicModelAdapter implements ModelAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'deterministic-model',
    family: 'model',
    name: 'Built-in summary',
    description: 'Writes the reviewer summary from the check results when no model is configured.',
    costTier: 'free',
    requiresCredentials: false,
  };
  readonly modelId = 'deterministic-summary-v1';

  async summarizeCaseForReviewer(input: {
    subjectType: 'person' | 'business';
    checkSummaries: Array<{ label: string; status: string; detail: string; evidenceIds: string[] }>;
    pendingMatchCount: number;
    riskLevel: 'low' | 'medium' | 'high';
  }): Promise<{ headline: string; notes: string[] }> {
    const failed = input.checkSummaries.filter((c) => c.status === 'failed');
    const review = input.checkSummaries.filter((c) => c.status === 'review');

    if (failed.length > 0) {
      return {
        headline: `Manual review required: ${failed.length} check(s) failed`,
        notes: failed.map((c) => `${c.label}: ${c.detail}`),
      };
    }
    if (input.pendingMatchCount > 0) {
      return {
        headline: `Review ${input.pendingMatchCount} possible screening match(es) before deciding`,
        notes: ['All possible screening matches require human confirmation or dismissal.'],
      };
    }
    if (review.length > 0) {
      return {
        headline: `Review flagged item(s) before approval`,
        notes: review.map((c) => `${c.label}: ${c.detail}`),
      };
    }
    return {
      headline: `All ${input.subjectType === 'business' ? 'KYB' : 'KYC'} checks passed with ${input.riskLevel} risk`,
      notes: [],
    };
  }
}
