---
name: Kairos
description: A calm, flat quota dashboard that tells you which AI provider to use right now.
colors:
  paper: "#ffffff"
  paper-warm: "#f5f5f3"
  paper-sunk: "#eeece6"
  ink: "#1a1a18"
  ink-muted: "#5f5e5a"
  ink-faint: "#6b6a65"
  hairline: "rgba(0,0,0,0.12)"
  hairline-strong: "rgba(0,0,0,0.22)"
  signal-green: "#1D9E75"
  signal-amber: "#EF9F27"
  signal-red: "#E24B4A"
  green-text: "#0b6b4c"
  amber-text: "#7a4a00"
  red-text: "#b3261e"
  green-wash: "#eaf3de"
  amber-wash: "#faeeda"
  red-wash: "#fcebeb"
  action: "#0b6b4c"
  danger: "#c62f2d"
  select-blue: "#185fa5"
  select-blue-wash: "#e6f1fb"
  night: "#1a1a18"
  night-raised: "#242422"
  night-sunk: "#2c2c2a"
  night-ink: "#f0ece4"
  night-ink-muted: "#b4b2a9"
  night-ink-faint: "#989690"
  night-green-wash: "#16352b"
  night-amber-wash: "#3a2c12"
  night-red-wash: "#3d1f1e"
  night-action: "#3fc79b"
  night-select-border: "#6aa8e6"
  night-select-wash: "#1d2e42"
typography:
  title:
    fontFamily: "system-ui, -apple-system, sans-serif"
    fontSize: "22px"
    fontWeight: 500
    lineHeight: 1.5
  answer:
    fontFamily: "system-ui, -apple-system, sans-serif"
    fontSize: "24px"
    fontWeight: 500
    lineHeight: 1.5
  headline:
    fontFamily: "system-ui, -apple-system, sans-serif"
    fontSize: "20px"
    fontWeight: 500
    lineHeight: 1.5
  value:
    fontFamily: "system-ui, -apple-system, sans-serif"
    fontSize: "18px"
    fontWeight: 500
    lineHeight: 1.5
  subhead:
    fontFamily: "system-ui, -apple-system, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.5
  title-small:
    fontFamily: "system-ui, -apple-system, sans-serif"
    fontSize: "15px"
    fontWeight: 500
    lineHeight: 1.5
  body:
    fontFamily: "system-ui, -apple-system, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  reason:
    fontFamily: "system-ui, -apple-system, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "system-ui, -apple-system, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.5
    letterSpacing: "0.08em"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  xs: "2px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "32px"
components:
  card:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "16px 20px"
  button-action:
    backgroundColor: "{colors.action}"
    textColor: "{colors.paper}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
  task-tile:
    backgroundColor: "{colors.paper-warm}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "10px 12px"
  task-tile-selected:
    backgroundColor: "{colors.select-blue-wash}"
    textColor: "{colors.ink}"
  badge:
    backgroundColor: "{colors.paper-sunk}"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.md}"
    padding: "3px 8px"
  badge-ok:
    backgroundColor: "{colors.green-wash}"
    textColor: "{colors.green-text}"
  badge-warn:
    backgroundColor: "{colors.amber-wash}"
    textColor: "{colors.amber-text}"
  badge-crit:
    backgroundColor: "{colors.red-wash}"
    textColor: "{colors.red-text}"
  input-number:
    backgroundColor: "{colors.paper-warm}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "4px 8px"
    width: "80px"
---

# Design System: Kairos

<!-- impeccable:design-map -->
Name: Kairos
Colors: paper #ffffff, paper-warm #f5f5f3, paper-sunk #eeece6, ink #1a1a18, ink-muted #5f5e5a, ink-faint #6b6a65, hairline rgba(0,0,0,0.12), hairline-strong rgba(0,0,0,0.22), signal-green #1D9E75, signal-amber #EF9F27, signal-red #E24B4A (+22 more in the frontmatter)
Fonts: system-ui (title, answer, headline, value, subhead, title-small, body, reason, label); ui-monospace (mono)
Spacing: xs 4px, sm 8px, md 12px, lg 16px, xl 32px
Radius: xs 2px, sm 6px, md 8px, lg 12px, pill 999px
North Star: "The Dispatch Board"
Rules:
- The Chroma-Is-Meaning Rule. Colour appears only to say something about a quota or a selection.
- The Text-Safe Rule. Status colour on text always uses the `*-text` variant; the raw signal colours are for fills, dots and bars.
- The Tokenise-The-Status Rule. Every status, selection and action surface is a `--color-*` token with a dark counterpart in `index.css`.
- The One Family Rule. One sans family, one mono.
- The Reason-Reads-Easily Rule. The reason is 14px at 1.6 line height in Muted Ink: smaller than the provider name, never tighter than body.
- The Flat-By-Default Rule. No shadows.
Don't:
- Don't add box-shadows, gradients or glass effects; depth is tonal.
- Don't introduce a second font family or weights above 600.
- Don't hardcode hex values in a component.
- Don't set text below 12px or show a number without its direction.
- Don't use raw signal colours for text on pale backgrounds.
- Don't add decorative colour, illustration or iconography with no quota meaning.
Do:
- Do use the `--color-*` and `--radius-md` / `--radius-lg` tokens for every new surface, border and radius, with a dark counterpart.
- Do ask before an action that wipes data (Clear readings, Delete), let Esc back out, and start focus on the safe choice.
- Do pair every status colour with a text label or badge so meaning survives without colour.
- Do use the `*-text` colour variants for any coloured text.
- Do keep controls at least 32px (36-40px on phones) and add `touch-action: manipulation`.
- Do give every interactive control a visible `:focus-visible` treatment (a 2px Ink outline, offset 2px, is the established pattern).
Full: .impeccable/design-full.md (read a section when you need its detail)
