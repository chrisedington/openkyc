import type { APIRoute } from 'astro';
import { site, productNav } from '../config/site';

// A plain-text summary for language models, per the llms.txt convention.
export const GET: APIRoute = ({ site: origin }) => {
  const url = (path: string) => new URL(path, origin).href;
  const body = `# ${site.name}

> ${site.description}

Status: ${site.status}. Nothing is installable yet; the repository holds the vision, product definition, architecture and contribution framework. License: Apache-2.0.

## Pages
${productNav.map((l) => `- [${l.label}](${url(l.href)}): ${l.description}`).join('\n')}
- [Security](${url('/security')}): principles, threat model and vulnerability reporting
- [Open source](${url('/open-source')}): licence, governance and contributing
- [Roadmap](${url('/roadmap')}): phases and current status
- [Brand](${url('/brand')}): logo, colour, type and voice

## Repository
- [Source](${site.repo})
- [Vision](${site.links.vision})
- [Product definition](${site.links.product})
- [Architecture](${site.links.architecture})
- [Case lifecycle](${site.links.caseLifecycle})
- [Threat model](${site.links.threatModel})
- [AGENTS.md](${site.links.agents})
`;
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
