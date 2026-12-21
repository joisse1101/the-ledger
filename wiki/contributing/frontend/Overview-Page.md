# Frontend: overview page

This page explains how the Overview page and its charts are built. Read it before changing them. The same chart components also serve the Projects panel (see [Frontend projects](Projects-Page.md)).

> Requirements live in `openspec/specs/web-dashboard/spec.md`. This page describes how the code meets them, not what it must do.

## Where the code is

- `web/src/components/overview/` holds the Overview components.
- `web/src/pages/OverviewPage.tsx` is the page.

## Time range

`TimeRangeSelector` is a `ButtonSelector` (single-select, hidden label) over the same seven ranges as `overview_stats.TIME_RANGES`.

## Shared chart colors and group props

`chartTheme.ts` centralizes how charts get their colors. Its `chartColors()`, `groupColorScale()` and `groupColorMap()` read the CSS-variable palette and turn the API's `group_order` into a Vega-Lite domain and range, with `"Other"` always the muted ink. `GroupDonutChart` and `GroupBarChart` share this.

Both charts take `groups`, `groupOrder` and a `groupLabel`. The label is `"project"` on Overview and `"worktree"` in the Projects panel, worded "branch / worktree". It drives their headings, aria labels, tooltip titles and captions.

`GroupBarChart` and `ActivityLineChart` also take an optional `headingLevel` prop (`2` or `3`, default `2`) that picks the tag of the chart title. Overview keeps the default h2. The Projects panel passes `3`, so the titles sit under the panel's h2 title without skipping a level.

## The charts

### `GroupDonutChart`

It draws its own color key as a plain HTML list (`GroupLegend`) instead of a Vega-Lite legend, so long group names wrap instead of clipping. Each legend entry ends with the slice's share of the chosen metric as a whole percent ("<1%" for a sliver), and the chart's aria label lists every slice with that share. The label sits on a `role="img"` wrapper around the Vega target (vega-embed overwrites `role` and `aria-label` on its own target, so the target is `aria-hidden`). The bar and activity charts label their wrappers the same way. The centre total uses the `--font-heading-1` size token (1.4rem, the page title size).

### `GroupBarChart`

Chart headings are 1.125rem bold, a clear step below the page title. The bars read `messages_pct` and `cost_pct` as 0 to 100 (not fractions) on a 0 to 115 axis. Its heading is "Messages & Cost by Project", or "…by Branch / Worktree" in the Projects panel. It normalizes each measure to a percent of its own peak. This is a non-dual-axis choice, so two differently scaled measures can share one axis.

The two measures differ by more than colour: Cost bars, and their legend swatch, are filled with a diagonal hatch (an SVG `<pattern>` the component renders hidden, drawn in `--cat-1`) and outlined in the Cost hue, while Messages bars are solid. The x labels are horizontal and wrap onto up to three lines (`wrapLabel`), each line clipped to its bar group's width. When the chart gives each group under 90 px (`MIN_HORIZONTAL_LABEL_PX_PER_GROUP`, so a phone with many groups), `chooseLabelLayout` switches them to labels tilted -40 degrees, right-aligned to the tick and cut with an ellipsis at 80 px. The choice follows the chart's own measured width (`useElementWidth`), not the window. The y axis has no rotated title; its ticks read 100%, 50% and 0, and the caption explains the normalization.

### `ActivityLineChart`

Its heading is "Activity by Hour of Day". It is a layered dual-axis line chart of absolute counts, in 30-minute blocks with smoothed lines. Sessions sit on the left axis and Messages on the right (`resolve.scale.y: "independent"`), with gridlines on the left only.

The lines differ by dash as well as colour: Sessions is dashed, Messages solid and the Activity trend dotted, and the single legend draws each swatch as a short line in the same style. One caption under the heading names all three.

It adds a grey "Activity trend" layer from `web/src/lib/activityTrend.ts`. The layer takes each measure as a share of its own peak, averages them, then applies a 3-block moving average. It sits on its own hidden 0-100 scale. The full explanation of the calculation, like the explanations of the other two charts, sits in a `Tooltip` "?" beside the heading or caption, not in a paragraph.

### Shared behavior

`GroupBarChart` and `ActivityLineChart` both keep "Messages" on the same categorical hue (`hues[0]`). All three charts use the shared `useVegaEmbed` hook (`useVegaEmbed.ts`), which lazily imports `vega-embed` and re-embeds when the spec changes. It is the general form of the pattern `TokensChart` uses directly.

## Summary tiles

`SummaryStats` renders the KPI tiles. The four extreme figures are buttons that toggle an inline disclosure naming their project or session, plus a `title` attribute for hover on pointer devices. Buttons are used because a touchscreen has no hover-only affordance.

The figures lead with a headline row of four tiles (Sessions, Messages, Total cost, Total tokens) whose values are larger and set in the display font. The other twelve sit below as quiet groups titled Volume, Time, Cost and Tokens, without tile borders. Values use tabular figures so digits line up. The columns follow the width of the figures block (a CSS container query on `.stat-summary` in `web/src/styles/overview.css`), not the window, so the Projects panel's narrow column behaves like a phone. The headline tiles form a 2x2 grid until the block is 46rem wide (room for a ten-character value at 1.75rem in each tile), then one row of four. The groups run in two columns until the block is 40rem wide, then four. `StatGrid` takes `head` and `groups` and is shared with the Projects panel.

An estimated cost shows as `$0.23*` (see `CostFigure`). When the most expensive or cheapest session has an estimated cost, `CostEstimateNote` prints one sentence under the stat grid that explains the asterisk. It prints nothing when both figures are exact. `OverviewPage` and `ProjectDetailPanel` each wrap the stats and the note in a plain `div`, so the `overview-top` grid keeps two children. The note wraps like normal text.

## Empty state

When a range has no sessions, the page says so instead of drawing charts. For "All time" it reads "No Claude session transcripts found." For any other range it names the range and adds a hint, for example "No sessions found for today. Pick a longer time range above."
