# Design

How OpenKYC's interfaces should look and behave: the marketing site today, the reviewer dashboard and applicant flow later. Token values live in [`apps/www/src/styles/tokens.css`](apps/www/src/styles/tokens.css); the brand rules (logo, voice, texture) are in [`brand/README.md`](brand/README.md) and on the site's `/brand` page.

## Principles

1. **Evidence first.** A reviewer should see what was checked, what it found and where it came from before they read any summary. Sources are one click away from every claim.
2. **Agent work looks different from human work.** Anything an agent did carries the agent colour and icon. A person's decision never does.
3. **Status is never colour alone.** Every outcome pairs a colour with an icon and a word.
4. **One primary action per screen.** On a case that is the decision. Everything else is secondary.
5. **No dead ends.** Every empty, loading, partial and error state says what the area is for, what is happening, and offers the next step. Background work shows that it started and what happens next.
6. **Calm density.** Reviewers read for hours. Prefer more rows with clear rhythm over large cards and decoration.

## Token roles

| Role | Token | Use |
| --- | --- | --- |
| Text | `--foreground` (ink 950) | Headings and primary text |
| Secondary text | `--muted-foreground` (ink 500) | Body copy, metadata |
| Faint text | `--faint-foreground` (ink 400) | Labels, timestamps |
| Surfaces | `--background`, `--surface-2`, `--surface-3` | Page, bands, wells |
| Lines | `--border`, `--border-strong` | Dividers, inputs |
| Brand | `--brand` (verdigris 600) | Links, focus, verification marks. Rare. |
| Primary action | `--primary` (ink 950) | The one main button |
| Approved | `--approved`, `--approved-soft` | Passed checks, approved cases |
| Needs review | `--review`, `--review-soft` | Possible matches, waiting on a person |
| Declined | `--declined`, `--declined-soft` | Failed checks, declined cases |
| Agent | `--agent`, `--agent-soft` | Agent steps, recommendations, traces |
| Paper | `--sand`, `--mist`, `--lilac` | Textured panels on marketing pages only |

Radius is 14 px for cards (`--radius`), smaller for controls. Shadows (`--elev-*`) are soft and used for floating layers, not for every card.

## Type

- **Inter** with optical sizing. Display headings at weight 640 and tight tracking; body at 400.
- **JetBrains Mono** for anything a machine produced or a reviewer might cite: IDs, tool calls, MRZ lines, policy files, timestamps in traces.
- Tabular figures for numbers that line up (percentages, counts, amounts).

## Icons

Lucide for interface icons, at a 1.75 stroke. Simple Icons for third-party brand marks, and only where a link goes to that brand.

## Accessibility

WCAG 2.2 AA as the floor. Keyboard access to every action, visible focus rings, labels on every control, and reduced-motion support. Mocks on the marketing site are hidden from assistive technology and described in text.

## Testing hooks

Interactive elements and meaningful regions carry a `data-testid`.
