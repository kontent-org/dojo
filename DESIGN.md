---
name: dojo
description: Kontent's internal tool for learning by building; its docs as one series of Swiss posters on one grid.
colors:
  signal-red: "#E30613"
  signal-red-pressed: "#B0040E"
  red-text: "#C0040E"
  red-text-on-ink: "#FF4A52"
  paper: "#F2F2F0"
  ink: "#0A0A0A"
  rule: "#C9C9C6"
  quiet: "#5C5C5A"
  wash: "#E6E6E3"
  code-paper: "#FFFFFF"
  paper-dark: "#0C0C0C"
  ink-dark: "#F2F2F0"
  rule-dark: "#3A3A38"
  quiet-dark: "#A3A3A0"
  wash-dark: "#1D1D1C"
  code-paper-dark: "#141413"
typography:
  display:
    fontFamily: "Archivo Variable, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(5rem, 16vw, 12rem)"
    fontWeight: 900
    lineHeight: 0.8
    letterSpacing: "-0.04em"
    fontVariation: "'wdth' 88"
  headline:
    fontFamily: "Archivo Variable, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(2.75rem, 5.5vw, 5rem)"
    fontWeight: 850
    lineHeight: 0.92
    letterSpacing: "-0.035em"
    fontVariation: "'wdth' 92"
  title:
    fontFamily: "Archivo Variable, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 800
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  title-small:
    fontFamily: "Archivo Variable, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.3125rem"
    fontWeight: 750
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Archivo Variable, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.65
  label:
    fontFamily: "Archivo Variable, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 700
    letterSpacing: "0.06em"
    fontVariation: "'wdth' 75"
  action:
    fontFamily: "Archivo Variable, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 700
    letterSpacing: "0.08em"
    fontVariation: "'wdth' 80"
  code:
    fontFamily: "JetBrains Mono Variable, ui-monospace, monospace"
    fontSize: "0.875em"
rounded:
  none: "0"
spacing:
  gutter: "1.5rem"
  section: "3rem"
  reading-measure: "36em"
  content-width: "46rem"
  cover-width: "76rem"
  sidebar-width: "17rem"
  nav-height: "4.25rem"
components:
  action-primary:
    backgroundColor: "{colors.signal-red}"
    textColor: "{colors.code-paper}"
    typography: "{typography.action}"
    rounded: "{rounded.none}"
    padding: "0 1.5rem"
    height: "3rem"
  action-primary-hover:
    backgroundColor: "{colors.signal-red-pressed}"
    textColor: "{colors.code-paper}"
  action-secondary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.action}"
    rounded: "{rounded.none}"
    padding: "0 1.5rem"
    height: "3rem"
  action-secondary-hover:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  sidebar-item:
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "0.35rem 0.5rem"
  sidebar-item-hover:
    backgroundColor: "{colors.wash}"
    textColor: "{colors.ink}"
  sidebar-item-current:
    backgroundColor: "{colors.signal-red}"
    textColor: "{colors.code-paper}"
  toc-item-current:
    textColor: "{colors.red-text}"
  code-inline:
    backgroundColor: "{colors.wash}"
    textColor: "{colors.ink}"
    typography: "{typography.code}"
    rounded: "{rounded.none}"
    padding: "0.1em 0.3em"
  code-block:
    backgroundColor: "{colors.code-paper}"
    textColor: "{colors.ink}"
    typography: "{typography.code}"
    rounded: "{rounded.none}"
---

# Design System: dojo

## Overview

**Creative North Star: "The Swiss Grid Wall"**

dojo's docs are one series of Swiss International Style posters pasted on one wall. Every page is a poster in the series: the same grid, the same top rule, the same heavy flush-left title, told apart only by its own geometric figure and its number. The register is calm and objective; the reader is here to read an answer, so the reading column is quiet and the poster energy lives in the title module, the cover and the numbered index.

Paper and ink carry everything. Unprinted paper (#F2F2F0) is the default ground, whatever the system setting; ink is an opt-in theme in the theme menu and it sticks. Signal red is the one hue on the wall and it means "here": the page you are on, the heading you are reading, the action to take, the reader's own selection. Code is set in paper and ink too, so nothing on the page turns blue.

Depth is refused outright: square corners, hairline and 2px ink rules between modules, no shadows anywhere (Starlight's and Expressive Code's are switched off).

**Key Characteristics:**
- Paper ground, ink type, one signal red that marks the current selection.
- Archivo across three widths: heavy tight display, narrow caps labels, regular body.
- Modules divided by rules, never boxed in cards.
- Numbered series: two-digit page numbers in the sidebar, the index and the figures' seeds.
- One seeded figure per page: a quarter arc plus a run of bars on a 6 x 6 module field.

## Colors

A two-value palette (paper and ink, with three grays between) and one signal red held back for the current selection.

### Primary
- **Signal Red** (signal-red): the current selection and nothing else. The current page's filled block in the sidebar, the current section's underline in the header, the primary action's fill, the current page's figure arc, the focus ring, the text selection, the active code tab indicator, and the hover underline on links and pagination. Pressed and hover state of a red fill is **Pressed Red** (signal-red-pressed).
- **Red Text** (red-text on paper, red-text-on-ink on ink): red set as type rather than fill, for the active "On this page" entry. The fill red is too light to read as small text on paper, so text uses this darker value (about 5.5:1); on ink it lifts to the lighter value.

### Neutral
- **Unprinted Paper** (paper): the ground of every page, sidebar and header. Dark theme: **Night Paper** (paper-dark).
- **Poster Ink** (ink): titles, body emphasis, links, structural 2px rules, the secondary action's border, figure fills. Dark theme: ink-dark.
- **Hairline Gray** (rule / rule-dark): 1px module rules, table row rules, the sidebar edge, code block borders, link underlines at rest.
- **Quiet Gray** (quiet / quiet-dark): page numbers, group labels, list markers, the "On this page" entries at rest, code comments and punctuation.
- **Wash** (wash / wash-dark): inline code ground, sidebar hover, code selection.
- **Code Paper** (code-paper / code-paper-dark): the ground inside code blocks, a step brighter than the page so the block reads as a sheet laid on the wall. Also the white type on red fills.

### Named Rules
**The Here Rule.** Red marks where the reader is or what they do next: current page, current section, active heading, primary action, focus, selection. It never decorates, never colours a category, and never appears twice in one module except the current page's figure arc.

**The No Hue Rule.** Code is paper and ink: keywords bold, strings italic, comments and punctuation quiet gray. No syntax hues, so red stays the only signal on the page.

## Typography

**Display Font:** Archivo Variable (with Helvetica Neue, Arial)
**Body Font:** Archivo Variable
**Label/Mono Font:** Archivo at 75–80% width for labels; JetBrains Mono Variable for code

**Character:** One grotesque family stretched across its width axis does all the work: wide and black for posters, narrow capitals for the labels that index them, regular width for reading. Mono appears only where the reader types.

### Hierarchy
- **Display** (900, 88% width, clamp 5–12rem, line-height 0.8, -0.04em): the home page's "dojo" only. The header wordmark is the same voice at 1.75rem.
- **Headline** (850, 92% width, clamp 2.75–5rem, line-height 0.92, -0.035em, balanced): every page title, flush left in the title module with the figure at the right edge. The cover claim (700, clamp 1.5–2.25rem, 22ch) and the "Every page" heading (850, 2.5rem) sit in this voice.
- **Title** (800, 1.875rem, line-height 1.1, -0.02em): h2 sections in the reading column, each opening on a full-width 1px ink rule. h3 steps down to 750 at 1.3125rem. Pagination titles use 800 at 1.5rem.
- **Body** (400, 1.0625rem / 17px, line-height 1.65): the reading column, held to 36em (about 66 characters) on every page including the home page; strong text is ink at 700.
- **Label** (700, 75% width, 0.8125rem, uppercase, 0.06–0.08em): header section links, sidebar group labels, page numbers (tabular, two-digit), table heads, "On this page", pagination direction, the search button, the index's group column.
- **Action** (700, 80% width, 0.9375rem, uppercase, 0.08em): button labels.

### Named Rules
**The Three Widths Rule.** Wide and heavy is for titles, narrow caps for labels and numbers, regular width for reading. Don't mix them inside one role.

**The Numbered Series Rule.** Pages are counted, in two digits, tabular, in narrow caps quiet gray: in the sidebar (a CSS counter) and in the index. The number is the reader's place in the series.

## Layout

Starlight's three-pane docs frame, restyled: a 4.25rem header closed by a 2px ink rule, a 17rem sidebar separated by a 1px hairline, a 46rem content column, and the "On this page" list on the right. The page title and the text are one poster: there is no rule between Starlight's title and content panels, only the 2px ink rule under the title module.

The home page widens to 76rem and sets a 12-column grid with a 1.5rem gutter: title, claim and explanation across columns 1–8, the figure in 9–12 aligned to the bottom right, the install command and actions in 1–7, closed by a 2px ink rule. Below it, the README's lede and the numbered index: each group is a row with a 10rem label column and an auto-fill grid of tiles (min 16rem), rows divided by hairlines.

Rhythm: h2 sections open 3rem down with 1rem under their rule; the first element after a heading sits 0.75rem below it. Reading paragraphs never exceed 36em.

Responsive: under 50rem the cover collapses to one column with a 120px figure top right above the title, page-title figures shrink to 72px, and index groups stack their label over the tiles. Header section links appear only from 72rem; below that the menu carries them. Code wider than the column (the TUI picture) shrinks its type with the container (clamp 0.625–0.875rem) rather than scrolling.

## Elevation & Depth

None. The system is flat: no box shadows, no tonal layering for lift. Starlight's pagination shadows and Expressive Code's frame shadows are explicitly set to none. Hierarchy comes from rule weight (2px ink for structure, 1px ink to open a section, 1px hairline gray between rows) and from type scale.

### Named Rules
**The Rules Not Boxes Rule.** Modules are separated by horizontal rules, never enclosed in cards. The only boxes are code blocks, the search field and the secondary action, each a 1–2px square outline.

## Shapes

Square corners everywhere (0 radius): actions, sidebar items, inline code, code blocks, the search button. The only curve on the site is the figure's quarter arc.

**The Figure.** Each page owns one SVG figure on a 120-unit field of 6 x 6 modules, generated from the page number so it never changes: a quarter arc anchored in a corner (3–6 modules wide) and, on the opposite side, a run of 2–5 bars (half a module thick, half a module apart), vertical or horizontal. All ink, except the arc turns signal red on the current page (title module, cover) and on a hovered or focused index tile. Sizes: 300px on the cover, 132px in a page title (72px under 50rem), 64px in the index.

## Components

### Actions
Blunt, square, capitalised.
- **Shape:** square (0), 3rem tall, 1.5rem side padding, 2px border.
- **Primary:** signal red fill and border, white label, with a 4px x 1.5rem white bar after the label (one bar from the figure's vocabulary). Hover: pressed red.
- **Secondary:** transparent with a 2px ink border and ink label. Hover inverts to ink fill with paper label.
- **Transition:** background and colour, 150ms ease-out.

### Links
Ink text with a 1px hairline-gray underline offset 0.22em. Hover: the underline turns signal red and thickens to 2px.

### Navigation
- **Header:** the "dojo" wordmark (900, 90% width, 1.75rem), then section links in narrow caps. Hover shows a 2px ink underline; the current section carries a 2px red underline. The search button is a square hairline box with a narrow-caps quiet "SEARCH" label that goes ink on hover.
- **Sidebar:** group labels in narrow caps quiet gray, each group opened by a hairline. Page items are ink, 0.9375rem at 500, prefixed with their two-digit number. Hover: wash fill. Current page: a full signal-red block with white bold text and a white number; no side bars.
- **On this page:** heading in narrow caps ink; entries quiet gray, ink on hover; the active entry in red text, bold.
- **Pagination:** a 2px ink rule above; direction in narrow caps quiet gray; the page title below at 800, 1.5rem, ink, with a red 2px underline on hover. No boxes.

### Code
- **Inline:** wash ground, ink text, square, 0.875em.
- **Blocks:** a single ruled frame (1px hairline, square, no shadow, no window dots) on code paper. The active tab indicator is red.

### Tables
Rules, not boxes: head in narrow caps ink over a 2px ink rule, rows divided by 1px hairlines, no fills or zebra, tabular numbers, 0.9375rem.

### Index Tile (signature)
A tile in the home page's numbered grid: number top left in narrow caps quiet gray, page name (700, 1.125rem) bottom left, the page's 64px figure bottom right, min 6.5rem tall, no border. Hover or focus underlines the name at 2px and turns the figure's arc red.

### Page Title Module (signature)
The headline flush left and the page's 132px figure flush right, aligned on their bottoms, closed by a 2px ink rule. The arc is red because this is the current page.

## Do's and Don'ts

### Do:
- **Do** open every page on paper (#F2F2F0) and leave ink as a reader's choice in the theme menu.
- **Do** keep signal red for the current selection: current page, current section, active heading, primary action, focus and selection.
- **Do** set red as text in red-text (#C0040E) on paper and red-text-on-ink (#FF4A52) on ink, never the fill red.
- **Do** separate modules with rules: 2px ink for structure, 1px ink to open a section, 1px hairline between rows.
- **Do** give every new page its own seeded figure from its number, with the arc red only where it is the current page.
- **Do** keep reading lines at 36em or less and body at 17px / 1.65.
- **Do** set labels, numbers and table heads in Archivo at 75% width, uppercase, 0.06–0.08em.

### Don't:
- **Don't** round a corner or add a shadow; the quarter arc is the only curve.
- **Don't** use any hue but signal red, in the UI or in code highlighting.
- **Don't** tell pages apart by layout; the grid is the same on every page, only the figure and number change.
- **Don't** enclose content in cards; use rules.
- **Don't** fill or zebra table rows.
- **Don't** mark the current item with a side bar; it is a filled red block.
