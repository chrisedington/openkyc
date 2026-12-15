// An OpenAI-compatible model server for the suite, at the instance's OLLAMA_BASE_URL. Two judging
// models give fixed answers, one wary and one calm, so a case they both judge shows where they
// differ; about one listed person they agree. It answers the four decision-model questions and
// nothing else, and nothing leaves the machine.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { E2E_MODEL_STUB_PORT } from './settings.ts';

export const STUB_JUDGES = { wary: 'judge-wary', calm: 'judge-calm' } as const;
type Judge = keyof typeof STUB_JUDGES;

// Keyed by a field only that question's answer has.
const ANSWERS: Record<string, Record<Judge, Record<string, unknown>>> = {
  sameEntityProbability: {
    wary: { sameEntityProbability: 0.8, matchStrength: 'strong' },
    calm: { sameEntityProbability: 0.15, matchStrength: 'weak' },
  },
  tamperRiskProbability: {
    wary: {
      legibleProbability: 0.9,
      tamperRiskProbability: 0.75,
      consistentProbability: 0.9,
      documentQuality: 'suspicious',
    },
    calm: {
      legibleProbability: 0.95,
      tamperRiskProbability: 0.05,
      consistentProbability: 0.95,
      documentQuality: 'clear',
    },
  },
  matchesDeclaredActivityProbability: {
    wary: {
      matchesDeclaredActivityProbability: 0.3,
      prohibitedRiskProbability: 0.1,
      industryCategory: 'logistics_trade',
    },
    calm: {
      matchesDeclaredActivityProbability: 0.9,
      prohibitedRiskProbability: 0.05,
      industryCategory: 'logistics_trade',
    },
  },
  relevantFinancialCrimeProbability: {
    wary: { relevantFinancialCrimeProbability: 0.8, severity: 'moderate' },
    calm: { relevantFinancialCrimeProbability: 0.1, severity: 'none' },
  },
};

/** Both models find this person is not the one on the list. */
export const AGREED_PERSON = 'Amara Okafor';
const AGREED: Record<Judge, Record<string, unknown>> = {
  wary: { sameEntityProbability: 0.3, matchStrength: 'weak' },
  calm: { sameEntityProbability: 0.1, matchStrength: 'weak' },
};

const judgeOf = (model: unknown): Judge | undefined =>
  (Object.keys(STUB_JUDGES) as Judge[]).find((judge) => STUB_JUDGES[judge] === model);

async function bodyOf(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** The answer a chat completion request gets, as an OpenAI-compatible server sends it. */
function answer(raw: string): { status: number; body: unknown } {
  const request = JSON.parse(raw) as { model?: unknown };
  const judge = judgeOf(request.model);
  if (!judge) return { status: 404, body: { error: { message: 'No such model.', type: 'not_found' } } };
  // The question is the one whose answer the requested schema describes.
  const field = Object.keys(ANSWERS).find((key) => raw.includes(`"${key}"`));
  if (!field) return { status: 400, body: { error: { message: 'Not a question this stub answers.' } } };
  const agreed = field === 'sameEntityProbability' && raw.includes(AGREED_PERSON);
  const content = agreed ? AGREED[judge] : ANSWERS[field]?.[judge];
  return {
    status: 200,
    body: {
      id: 'chatcmpl-e2e',
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: request.model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: JSON.stringify(content) },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    },
  };
}

/** Starts the stub. The Docker image suite listens on every address, so its containers reach it. */
export function startModelStub(hostname = '127.0.0.1', port = E2E_MODEL_STUB_PORT): Promise<Server> {
  const server = createServer((req, res) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && req.url === '/health') return reply(200, { ok: true });
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return reply(404, {});
    bodyOf(req).then(
      (raw) => {
        const { status, body } = answer(raw);
        reply(status, body);
      },
      () => reply(400, {}),
    );
  });
  return new Promise((resolve) => server.listen(port, hostname, () => resolve(server)));
}
