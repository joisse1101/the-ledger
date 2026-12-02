// Assembles the design system's files from the app's source, after
// `vite build -c vite.design-system.config.ts`. Usage: node build/design-system/assemble.mjs [outDir]
// Everything that can come from the app does (tokens, component code and CSS, button styles);
// only the READMEs, the cover and the preview scripts in this folder are written by hand.
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PREVIEWS } from "./previews.mjs";
import { buildTokens } from "./tokens.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "../..");
const outDir = resolve(process.argv[2] ?? join(webRoot, "dist-design-system", "project"));
const components = join(outDir, "components");

// Fonts are hosted by Google, so every preview links the same stylesheet index.html does.
const FONT_LINK = "https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Urbanist:wght@600;700;800&display=swap";
const COMPONENT_NAMES = ["Button", "Switch", "ButtonSelector", "ConfirmDialog"];

async function writeOut(relativePath, text) {
  const target = join(outDir, relativePath);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, text, "utf8");
}

/** The global `.button` rules in app.css: the app has no Button component, only these classes. */
function extractButtonCss(appCss) {
  const start = appCss.indexOf("/* ---- buttons */");
  const end = appCss.indexOf(".spin {", start);
  if (start < 0 || end < 0) throw new Error("app.css: the buttons section moved; update extractButtonCss");
  return appCss.slice(start, end);
}

/** The app's base typography: font families, sizes and heading weights come from rules on
 *  body, h1-h6 and code in app.css, not from the components, so previews need them too. */
function extractBaseTypeCss(appCss) {
  const css = appCss.replace(/\r\n/g, "\n"); // a Windows checkout has \r\n
  const start = css.indexOf("body {");
  const end = css.indexOf("\ncode {", start);
  if (start < 0 || end < 0) throw new Error("app.css: the body/heading/code rules moved; update extractBaseTypeCss");
  return css.slice(start, end);
}

/** Pulls the :root { --font-family-... } stylesheet link out of index.html so a font change
 *  there fails this build instead of silently diverging. */
function checkFontLink(indexHtml) {
  if (!indexHtml.includes(FONT_LINK)) throw new Error("index.html font link changed; update FONT_LINK in assemble.mjs");
}

function previewHtml(group, height, script) {
  return `<!-- @dsCard group="${group}" height=${height} -->
<link rel="stylesheet" href="${FONT_LINK}">
<div id="root" style="padding:1rem"></div>
<script>
var L = window.Ledger, h = React.createElement;
${script}
ReactDOM.createRoot(document.getElementById("root")).render(h(App));
</script>
`;
}

const [tokensCss, appCss, indexHtml, bundleJs, bundleCss, brandBook, cover] = await Promise.all([
  readFile(join(webRoot, "src/theme/tokens.css"), "utf8"),
  readFile(join(webRoot, "src/styles/app.css"), "utf8"),
  readFile(join(webRoot, "index.html"), "utf8"),
  readFile(join(webRoot, "dist-design-system/raw/bundle.js"), "utf8"),
  readFile(join(webRoot, "dist-design-system/raw/bundle.css"), "utf8"),
  readFile(join(here, "README.md"), "utf8"),
  readFile(join(here, "cover.html"), "utf8"),
]);
checkFontLink(indexHtml);

const header = `/* @ds-bundle: ${JSON.stringify({ format: 4, namespace: "Ledger", components: COMPONENT_NAMES.map((name) => ({ name })) })} */\n`;
if (/<\/script|<!--/.test(bundleJs)) throw new Error("bundle.js contains </script or <!--; the design system refuses it");

await writeOut("tokens.json", JSON.stringify(buildTokens(tokensCss), null, 1));
await writeOut("README.md", brandBook);
await writeOut("components/bundle.js", header + bundleJs);
await writeOut("components/bundle.css", `${extractBaseTypeCss(appCss)}\n${extractButtonCss(appCss)}\n${bundleCss}`);
await writeOut("components/Cover/preview.html", cover.replace("__FONT_LINK__", FONT_LINK));
for (const name of COMPONENT_NAMES) {
  const [group, height, script] = PREVIEWS[name];
  await writeOut(`components/${name}/preview.html`, previewHtml(group, height, script));
  await cp(join(here, "components", name, "README.md"), join(components, name, "README.md"));
}
console.log(`design system files written to ${outDir}`);
