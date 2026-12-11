# Shared Design Token Contract (R3)

**Canonical source of truth:** `src/index.css` (`:root` / `.dark` `--avp-*` variables)

## Required families

| Family | Examples | Notes |
|---|---|---|
| Surfaces | `--avp-bg`, `--avp-surface`, `--avp-surface-secondary`, `--avp-bg-subtle` | Light product chrome; deep canvas for waveform |
| Text | `--avp-text`, `--avp-text-secondary`, `--avp-text-muted`, `--avp-text-faint` | Faint text must meet ≥4.5:1 on white surfaces |
| Brand / accent | `--avp-brand`, `--avp-accent`, soft variants | Action/selection only — not decoration flood |
| Status | `--avp-success|warning|danger` + `-soft` / `-text` | Always pair color with text/icon |
| Borders / radius | `--avp-border`, `--avp-radius-*` | Base spacing unit 4px |
| Focus | focus rings via shared button/input classes | Keyboard-visible on all interactive controls |

## Host rules

- **Web Studio:** consume tokens via Tailwind/`avp-*` utility classes and `index.css`.
- **CEP panel:** map the same semantic names in `packages/audition-cep-plugin/client/styles.css` (see `:root` bridge). Layout may differ (narrow panel) but color/type semantics must match.
- **RTL:** prefer logical properties (`margin-inline`, `inset-inline`, `text-align: start`).

## Out of scope for R3

Forcing identical layout between full-bleed Web Studio and 440×760 CEP panel.

## Button variants (UX audit §30)

| Class | Use |
|---|---|
| `.avp-btn-primary` | Product create / play / export only |
| `.avp-btn-lab` | Enable lab mode & R&D entry — never primary brand solid |
| `.avp-btn-runtime` | Engine / runtime identity actions |

## Workspace chrome layer budget

See `CHROME_LAYERS.md` — Studio may stack at most: Header → Stage coach → Runtime identity (collapsed) → Failure banner (conditional) → Pane toolbars → Selection bar → Transport.
