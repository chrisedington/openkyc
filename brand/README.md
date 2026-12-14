# OpenKYC brand

**Know your customer. Show your work.**

OpenKYC should look like a document made to be checked: calm ink on paper, one green-blue for verification, and fine security-print line-work. The full guide, with live examples, is the site's `/brand` page ([source](../apps/www/src/pages/brand.astro)). This file covers the assets and how they are built.

## Files

| File | Use |
| --- | --- |
| `logo/logo-light.svg` | Full logo on light backgrounds |
| `logo/logo-dark.svg` | Full logo on dark backgrounds |
| `logo/logo-mono-ink.svg`, `logo/logo-mono-white.svg` | One-colour logo for print, embossing, or busy backgrounds |
| `logo/mark.svg`, `logo/mark-dark.svg`, `logo/mark-mono.svg` | The mark alone, under 96 px wide or where the name is already shown |
| `logo/app-icon.svg` | App icon and favicon source |
| `social/og-image.png` | Open Graph image, 1200 × 630 |
| `social/github-social-preview.png` | GitHub repository social preview, 1280 × 640 |
| `geometry.json` | Mark and wordmark paths. The site's `Logo` component draws from it, so the two never drift. |

## The mark

An open ring and a check that leaves through its gap. The ring is the O of Open; the check passing through the gap is verification that is not locked inside a black box.

Built on a 64-unit grid (`scripts/tokens.mjs`):

- Ring centred at (31, 33), radius 20, stroke 6, round caps.
- Gap from 8° to 72°, counter-clockwise from three o'clock.
- Check from (−9.5, 0.5) to a knee at (−2.5, 7.5) relative to the centre, then out through the gap, extending 12 units past the ring.
- Two colours: ink ring, verdigris check. On dark backgrounds, a white ring and the bright verdigris check.

The wordmark is "OpenKYC" in Inter Display SemiBold, outlined, at −0.012 em tracking, with the cap height centred on the ring.

**Clear space:** a quarter of the mark's height on every side. **Minimum size:** the mark at 16 px; the full logo at 96 px wide. **Do not** recolour the check outside the palette, close the ring, rotate the mark, add effects, or retype the wordmark.

## Colour

| Name | Hex | Role |
| --- | --- | --- |
| Ink | `#0B1517` | Text, primary buttons, the ring |
| Verdigris | `#0E7A6D` | The check, links, focus |
| Verdigris bright | `#4FD8C1` | The check on dark backgrounds |
| Sand / Mist / Lilac | `#F3ECE0` / `#E4EEF0` / `#E9E5F6` | Paper tones for textured panels |
| Approved / Review / Declined | `#15803D` / `#B45309` / `#B91C1C` | Case outcomes, always with an icon and a word |
| Agent | `#5B47D6` | Anything an agent did |

The full scale is in [`apps/www/src/styles/tokens.css`](../apps/www/src/styles/tokens.css). Keep `scripts/tokens.mjs` in step with it.

## Type

Inter (with optical sizing) for words; JetBrains Mono for evidence: IDs, tool calls, MRZ lines and labels. Both are under the SIL Open Font License.

## Texture

Guilloche rosettes and waves, the line-work used on passports and banknotes, generated from code in `scripts/guilloche.mjs`. They are used as CSS masks over soft paper gradients. Never trace texture from a real document.

## Voice

Plain over clever. Specific over impressive. Calm, not alarming. Open about limits. Agents recommend; people decide. See the `/brand` page for examples and the words we avoid.

## Rebuilding the assets

Outputs are committed, so you only rebuild when the mark, the wordmark or a colour changes.

```sh
# Fetch the fonts once (both SIL Open Font License)
mkdir -p /tmp/openkyc-fonts && cd /tmp/openkyc-fonts
curl -LO https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip
curl -LO https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip
unzip -jo Inter-4.1.zip 'extras/ttf/InterDisplay-SemiBold.ttf' 'extras/ttf/InterDisplay-Medium.ttf'
unzip -jo JetBrainsMono-2.304.zip 'fonts/ttf/JetBrainsMono-Medium.ttf'
cd -

pnpm brand --fonts /tmp/openkyc-fonts
```

The script writes `logo/`, `social/` and `geometry.json`, and copies the logos, favicons, Open Graph image and textures into `apps/www/public/`.

## Using the name and logo

The code is Apache 2.0; the name and logo are not. Use them to refer or link to OpenKYC. Forks and products built on it use their own name. See [`GOVERNANCE.md`](../GOVERNANCE.md#name-and-logo).
