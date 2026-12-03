// Builds tokens.json for the design system straight from web/src/theme/tokens.css.
// The parsing is mechanical; only the usage notes below are written by hand.
const USAGE = {
  "bg-main": "Page background behind everything.", "bg-surface": "Cards, panels and table rows.", "bg-surface-hover": "Hover fill for rows and list items.",
  "bg-overlay": "Menus, dialogs and popovers.", "bg-glass": "Translucent header and tab bar over scrolling content.",
  "text-main": "Primary text on bg-main and bg-surface.", "text-muted": "Secondary text: labels, timestamps.", "text-dim": "Tertiary text and placeholders; use at 13px or larger.",
  "brand-accent": "Primary buttons and active controls (rosewood). Pair with text-on-accent.", "brand-hover": "Hover state of brand-accent.", "brand-active": "Pressed state of brand-accent.",
  "text-on-accent": "Text on brand-accent fills.", "brand-text": "Brand-coloured text and links on surfaces.", "brand-text-hover": "Hover state of brand-text.",
  "syntax-keyword": "Keywords in code and transcript views.", "syntax-string": "Strings in code and transcript views.",
  "brand-border-muted": "Soft brand-tinted borders and dividers.", "brand-border-strong": "Emphasised brand borders.", "accent-pink-soft": "Pink highlight accent; the light and dark values differ in role.",
  "brand-surface-subtle": "Subtle brand-tinted fill.", "brand-text-dark": "Dark brand text for use on light brand tints.", "brand-disabled": "Disabled brand control text.",
  "color-stretch": "Teal signal for stretch and info-adjacent states.", "color-success": "Success text and icons.", "color-warning": "Warning text and icons.", "color-danger": "Error and destructive actions.", "color-info": "Informational text and icons.",
  "disabled-bg": "Disabled control background.", "disabled-text": "Disabled control text.", "border-subtle": "Hairline dividers between rows.", "border-color": "Default borders on cards and tables.",
  "border-focus": "Focus outline colour.", "border-hover": "Border on hover.", "border-active": "Border on pressed controls.", "input-bg": "Input and select background.",
  "input-border": "Input borders, 3:1 against surfaces.", "input-focus-border": "Input border when focused.", "input-focus-ring": "Translucent ring around a focused input.",
  "danger-text": "Danger text on its own 15% danger tint; 4.5:1 or more.", "toast-success-icon": "Success icon in toasts.", "toast-warning-icon": "Warning icon in toasts.",
  "toast-danger-icon": "Danger icon in toasts.", "toast-info-icon": "Info icon in toasts.", "warn-bg": "Warning chip background (app-only, theme-aware).", "warn-text": "Warning chip text on warn-bg.",
  "muted-ink": "The \"Other\" bucket in charts. Same in both themes.",
  "shadow-sm": "Small lift on chips and inputs.", "shadow-md": "Cards and dropdowns.", "shadow-lg": "Dialogs and popovers.", "shadow-glow-md": "Soft rose glow on hovered cards.",
  "shadow-glow": "Large rose glow on featured items.", "shadow-focus-ring": "3px focus halo.", "shadow-hover-glow": "Neutral hover glow.", "shadow-text-sm": "Text shadow over images.", "shadow-text": "Stronger text shadow.",
};
for (let i = 0; i < 8; i++) USAGE[`cat-${i}`] = `Categorical chart slot ${i}. Fixed order: a project keeps its slot.`;

const NOT_COLORS = /-rgb$/;
const LAYOUT_TOKENS = new Set(["tap", "gutter", "page-gutter-x", "tabbar-h", "header-h"]);

function declarations(css, startMarker) {
  const start = css.indexOf(startMarker);
  if (start < 0) throw new Error(`tokens.css: block not found: ${startMarker}`);
  const end = css.indexOf("}", start);
  return Object.fromEntries([...css.slice(start, end).matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

export function buildTokens(rawCss) {
  const css = rawCss.replace(/\r\n/g, "\n"); // the markers below contain \n; a Windows checkout has \r\n
  const light = declarations(css, ":root {\n  color-scheme: light;");
  const dark = declarations(css, ':root[data-theme="dark"]');
  const fonts = declarations(css, ":root {\n  --font-family-display");
  const colors = [];
  const shadows = [];
  for (const [name, value] of Object.entries(light)) {
    if (NOT_COLORS.test(name) || name.startsWith("font-") || name.startsWith("radius") || LAYOUT_TOKENS.has(name)) continue;
    if (!USAGE[name]) throw new Error(`design-system tokens: no usage note for --${name}; add one in tokens.mjs`);
    const entry = { name, value: { light: value, dark: dark[name] ?? value }, usage: USAGE[name] };
    (name.startsWith("shadow-") ? shadows : colors).push(entry);
  }
  return {
    name: "The Ledger", version: 1,
    color: { themes: [{ id: "light", name: "Light" }, { id: "dark", name: "Dark" }], tokens: colors },
    type: {
      fonts: [],
      // Keys chosen so the generated variables match the app's: --font-family-display, etc.
      families: { "family-display": fonts["font-family-display"], "family-body": fonts["font-family-body"], "family-mono": fonts["font-family-mono"] },
      groups: [
        { name: "Headings", family: "family-display", styles: [
          { name: "heading-1", fontSize: "1.4rem", lineHeight: "1.25", fontWeight: 800, usage: "Page title (h1). Letter spacing -0.02em." },
          { name: "heading-2", fontSize: "1.40625rem", lineHeight: "1.25", fontWeight: 700, usage: "Section heading (h2): browser default 1.5em of the 0.9375rem body." },
          { name: "heading-3", fontSize: "1.0968rem", lineHeight: "1.25", fontWeight: 600, usage: "Sub-heading (h3): browser default 1.17em of the body." } ] },
        { name: "Text", family: "family-body", styles: [
          { name: "text-body", fontSize: "0.9375rem", lineHeight: "1.45", fontWeight: 400, usage: "Default body text." },
          { name: "font-sm", fontSize: "0.8125rem", lineHeight: "1.4", fontWeight: 400, usage: "Secondary text, 13px on a phone; 1rem on wide screens (the desktop root is 80%)." },
          { name: "font-xs", fontSize: "0.75rem", lineHeight: "1.4", fontWeight: 400, usage: "Smallest text, 12px on a phone; 0.9375rem on wide screens." } ] },
        { name: "Code", family: "family-mono", styles: [
          { name: "code", fontSize: "0.92em", lineHeight: "1.45", fontWeight: 400, usage: "Inline code, never below font-xs." } ] },
      ],
    },
    spacing: { tokens: [
      { name: "tap", value: "2.75rem", usage: "Minimum touch target." },
      { name: "gutter", value: "1rem", usage: "Base page gutter on a phone." },
      { name: "page-gutter-x", value: "1rem", usage: "Left and right page padding; 1.5rem on medium and 2rem on wide screens." },
      { name: "header-h", value: "3.5rem", usage: "App header height." },
      { name: "tabbar-h", value: "3.5rem", usage: "Bottom tab bar height on phones." } ] },
    radius: { tokens: [{ name: "radius-md", value: "0.5rem", usage: "Buttons, inputs, chips." }, { name: "radius", value: "0.625rem", usage: "Cards and panels." }] },
    // Variables the components read (var(--font-sm)); the wide-screen rem bump is in the usage note.
    fontSize: { tokens: [
      { name: "font-heading-1", value: "1.4rem", usage: "Page title (h1)." },
      { name: "font-xs", value: "0.75rem", usage: "Smallest text floor. 0.9375rem on wide screens." },
      { name: "font-sm", value: "0.8125rem", usage: "Small text floor. 1rem on wide screens." } ] },
    shadow: { tokens: shadows },
  };
}
