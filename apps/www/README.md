# OpenKYC website

The marketing site: Astro with Tailwind CSS, fully static, no client framework.

```sh
pnpm dev      # http://localhost:4321
pnpm check    # astro check: types and templates
pnpm build    # static output in dist/
```

## Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `PUBLIC_SITE_URL` | In CI and deploys | The public origin, e.g. `https://example.org`. Canonical links, Open Graph URLs, the sitemap, `robots.txt` and `llms.txt` are built from it. A build with `CI` set fails without it. |

Copy `.env.example` to `.env` for local overrides. The origin is read in exactly one place, `src/config/site-url.mjs`; never build a URL from a request.

## Layout

| Path | What lives there |
| --- | --- |
| `src/pages/` | One file per route. Pages compose sections; they hold layout, not long copy. |
| `src/content/` | Page copy and lists (`home.ts`, `pages.ts`, `brand.ts`, `roadmap.ts`, `faq.ts`), and the fictional case used by the mocks. |
| `src/components/sections/` | Reusable page sections: heroes, intros, lists, panels, FAQ, CTA. |
| `src/components/mocks/` | Product mocks, drawn in HTML at a fixed width and scaled by `ScaledStage`. Hidden from assistive technology, with a text caption. |
| `src/components/ui/` | Icon, Logo, Button, StatusChip. |
| `src/styles/` | `tokens.css` (colour, radius, shadow), `global.css` (type, buttons, cards), `textures.css` (guilloche panels). |
| `src/config/` | Site name, links and navigation; the site origin. |
| `public/` | Generated brand files, favicons and textures. Rebuild them with `pnpm brand` (see `brand/README.md`). |

## Rules

- Mocks use fictional data only, and say they are illustrative.
- Claim nothing the software cannot do: no customers, numbers, certifications or compliance promises. `pnpm checks` at the repository root catches the common cases.
- `roadmap.ts` mirrors `ROADMAP.md`. Change both together.
- Icons: Lucide through `Icon`; brand marks from Simple Icons, added to the `BRAND` map in `Icon.astro`.
- Interactive elements carry a `data-testid`.
- Check every change at desktop and mobile widths.
