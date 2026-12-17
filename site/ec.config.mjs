// @ts-check
// Code blocks, in paper and ink only: no hues, so red stays the one signal and
// nothing turns blue. Comments and punctuation are the quiet gray, keywords bold,
// strings italic. Expressive Code computes from these colours, so they are real
// values per theme (the same as src/styles/dojo.css), not CSS variables.
import { defineEcConfig, ExpressiveCodeTheme } from "@astrojs/starlight/expressive-code";

/** @param {"light" | "dark"} type */
function dojoTheme(type) {
  const c =
    type === "light"
      ? { paper: "#ffffff", ink: "#0a0a0a", quiet: "#5c5c5a", rule: "#c9c9c6", wash: "#e6e6e3" }
      : { paper: "#141413", ink: "#f2f2f0", quiet: "#a3a3a0", rule: "#3a3a38", wash: "#1d1d1c" };
  return new ExpressiveCodeTheme({
    name: `dojo-${type}`,
    type,
    colors: {
      "editor.background": c.paper,
      "editor.foreground": c.ink,
      "editor.selectionBackground": c.wash,
      "editorGroupHeader.tabsBackground": c.paper,
      "tab.activeBackground": c.paper,
      "tab.activeForeground": c.ink,
      "tab.border": c.rule,
      focusBorder: c.rule,
    },
    tokenColors: [
      { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: c.quiet, fontStyle: "italic" } },
      { scope: ["punctuation", "meta.brace", "keyword.operator"], settings: { foreground: c.quiet } },
      { scope: ["keyword", "storage", "entity.name.function", "support.function", "entity.name.tag"], settings: { foreground: c.ink, fontStyle: "bold" } },
      { scope: ["string", "constant.other.symbol"], settings: { foreground: c.ink, fontStyle: "italic" } },
      { scope: ["markup.deleted"], settings: { foreground: c.quiet, fontStyle: "strikethrough" } },
      { scope: ["markup.inserted", "markup.heading", "markup.bold"], settings: { foreground: c.ink, fontStyle: "bold" } },
      { scope: ["variable", "constant", "entity", "support", "meta", "source"], settings: { foreground: c.ink } },
    ],
  });
}

export default defineEcConfig({
  themes: [dojoTheme("dark"), dojoTheme("light")],
  // Every block is the same ruled box: no window dots on shell blocks.
  defaultProps: { frame: "code" },
  styleOverrides: {
    borderRadius: "0",
    borderColor: ({ theme }) => (theme.type === "dark" ? "#3a3a38" : "#c9c9c6"),
    codeFontFamily: "'JetBrains Mono Variable', ui-monospace, monospace",
    uiFontFamily: "'Archivo Variable', sans-serif",
    frames: {
      shadowColor: "transparent",
      editorActiveTabIndicatorTopColor: "#e30613",
      frameBoxShadowCssValue: "none",
    },
  },
});
