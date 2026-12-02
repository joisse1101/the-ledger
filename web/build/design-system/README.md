# The Ledger

A dashboard for your local Claude Code sessions and projects: Overview, Sessions, Projects. This system is the visual language of its React + Vite frontend (`web/`), taken from `web/src/theme/tokens.css`. It also carries four components built from the app: Button, Switch, ButtonSelector and ConfirmDialog.

## Content fundamentals

- Plain, short labels: "Live", "All", "Projects". Name things by what people recognise, not how the system is built.
- Sentence case everywhere. Numbers use tabular figures where they line up in columns.
- Errors say what went wrong and how to fix it.

## Visual foundations

- **Rosewood on warm neutral.** The identity is one muted rosewood (`brand-accent`) on a pinkish off-white page (`bg-main`) in light, and on near-black (`bg-main`) in dark. Everything else is neutral or a signal colour.
- **Two themes, same names.** Light is the default. Dark applies when `<html data-theme="dark">` is set, or when the device prefers dark and nothing is set. Components use the token names only, never literals.
- **Surfaces.** Page `bg-main`, cards `bg-surface`, hover `bg-surface-hover`, menus and dialogs `bg-overlay`, header and tab bar `bg-glass`.
- **Text.** `text-main`, then `text-muted`, then `text-dim`. Brand-coloured text uses `brand-text`, not `brand-accent`, because it is lighter in dark theme.
- **Borders.** `border-subtle` for row dividers, `border-color` for card edges, `input-border` (3:1) for controls, `border-focus` for focus outlines.
- **Feedback.** `color-success`, `color-warning`, `color-danger`, `color-info`. Danger text on a 15% danger tint uses `danger-text`. Toasts use the `toast-*-icon` colours. Warning chips use `warn-bg` with `warn-text`.
- **Charts.** Eight categorical slots `cat-0` to `cat-7` in a fixed order: a project keeps its slot, so only how many are used may vary. The "Other" bucket is `muted-ink`, identical in both themes.
- **Shape.** `radius-md` (0.5rem) for buttons and inputs, `radius` (0.625rem) for cards.
- **Elevation.** `shadow-sm`, `shadow-md`, `shadow-lg`; a rose glow (`shadow-glow`, `shadow-glow-md`) for hovered or featured cards; `shadow-focus-ring` for focus.
- **Layout.** Touch targets are at least `tap` (2.75rem). Page padding is `page-gutter-x`: 1rem on a phone, 1.5rem medium, 2rem wide. Header and tab bar are `header-h` and `tabbar-h` (3.5rem).

## Typography

- **Display (headings): Urbanist**, weights 600, 700, 800, letter spacing -0.02em. Variable `--font-family-display`.
- **Body: Figtree**, weights 400, 500, 600, 0.9375rem with line height 1.45. Variable `--font-family-body`.
- **Mono (code): JetBrains Mono**, weights 400, 500. Variable `--font-family-mono`.
- All three are hosted by Google Fonts and loaded by the link in `index.html`; no font files are stored here, so a page using this system must load the same stylesheet. The font variables use the app's own names (`--font-family-*`), so code copied from the app works unchanged.
- Scale: `heading-1` 1.4rem/800, `heading-2` 700, `heading-3` 600, `text-body`, `font-sm`, `font-xs`, `code`.
- Small text floors: `font-xs` 12px and `font-sm` 13px on a phone. On wide screens the desktop root is 80%, so the rem values rise (0.9375rem, 1rem) to stay at about the same pixel size.

## Iconography

Not captured here. The source tokens carry no icon set.

## Not synced

- The library's component variables (`--btn-*`) and the `-rgb` channel variables are left out; they are not colours a page can use directly.
- Breakpoints live in `web/src/lib/breakpoints.ts`, not in tokens.
- Components are built from the app's own source (`web/src/components/`, `web/src/styles/app.css`) by `npm run design-system` in `web/`, so they match the app. React 19 in the app, React 18 in the previews. Not included: app-specific components (Nav, StatGrid, session and terminal views).
- No assets yet.
- The source says it is a manual copy of `@joisse1101/ui-library` v2.0.0 theme variables, so names follow that library.
