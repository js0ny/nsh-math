import { describe, expect, open, test } from "nsh/test";

const OPEN_OPTS = {
  width: 1200,
  height: 900,
  platform: "linux" as const,
};

function findMetricsLine(texts: string[]): string | undefined {
  return texts.find(
    (line) => line.startsWith("OK · ") || line.startsWith("Fallback · "),
  );
}

describe("nsh-math example showcase", () => {
  test("renders Markdown inline and display math formulas with theme and font-size controls", async () => {
    const app = await open("./App.tsx", OPEN_OPTS);

    expect(app.shows("id:showcase-textview")).toBe(true);
    expect(app.count("id:md-math-inline")).toBe(3);
    expect(app.count("id:md-math-display")).toBe(4);

    const textViewLayout = app.layout("id:showcase-textview");
    expect(textViewLayout).not.toBeNull();
    expect(textViewLayout!.width).toBeGreaterThan(0);
    expect(textViewLayout!.height).toBeGreaterThan(0);

    const playgroundFormulaLayout = app.layout("id:playground-formula");
    expect(playgroundFormulaLayout).not.toBeNull();
    expect(playgroundFormulaLayout!.width).toBeGreaterThan(0);
    expect(playgroundFormulaLayout!.height).toBeGreaterThan(0);

    expect(app.texts()).toContain("Theme: Dark");
    expect(app.texts()).toContain("Inline 15pt · Display 18pt");

    await app.press("id:toggle-theme");
    expect(app.texts()).toContain("Theme: Light");

    await app.press("id:font-size-13");
    expect(app.texts()).toContain("Inline 13pt · Display 16pt");
    const metrics13 = findMetricsLine(app.texts());
    expect(metrics13).toBeDefined();

    await app.press("id:font-size-18");
    expect(app.texts()).toContain("Inline 18pt · Display 21pt");
    const metrics18 = findMetricsLine(app.texts());
    expect(metrics18).toBeDefined();
    expect(metrics18).not.toBe(metrics13);
  });

  test("updates live playground formula, toggles inline/display mode, and falls back on malformed TeX", async () => {
    const app = await open("./App.tsx", OPEN_OPTS);

    const initialMetrics = findMetricsLine(app.texts());
    expect(initialMetrics).toMatch(/^OK · \d+\.\d+ × \d+\.\d+ pt · \d+ B SVG · display$/);

    // Toggle from Display to Inline mode and verify readout switches cleanly.
    await app.press("id:playground-mode-inline");
    const inlineMetrics = findMetricsLine(app.texts());
    expect(inlineMetrics).toMatch(/^OK · \d+\.\d+ × \d+\.\d+ pt · \d+ B SVG · inline$/);
    expect(inlineMetrics).not.toBe(initialMetrics);

    // Toggle back to Display mode.
    await app.press("id:playground-mode-display");
    expect(findMetricsLine(app.texts())).toBe(initialMetrics);

    // Edit the live playground input with a custom formula.
    await app.clear("id:playground-input");
    await app.type("id:playground-input", "e^{i\\pi} + 1 = 0");
    expect(app.value("id:playground-input")).toBe("e^{i\\pi} + 1 = 0");

    const eulerMetrics = findMetricsLine(app.texts());
    expect(eulerMetrics).toMatch(/^OK · \d+\.\d+ × \d+\.\d+ pt · \d+ B SVG · display$/);
    expect(eulerMetrics).not.toBe(initialMetrics);

    // Trigger malformed streaming TeX via quick button and verify graceful fallback.
    await app.press("id:playground-malformed-btn");
    expect(app.value("id:playground-input")).toBe("\\frac{1}{");
    const fallbackMetrics = findMetricsLine(app.texts());
    expect(fallbackMetrics).toMatch(/^Fallback · .+ · display$/);
    expect(app.texts()).toContain("\\frac{1}{");

    // Reset recovers immediately to a valid rendered formula.
    await app.press("id:playground-reset-btn");
    expect(findMetricsLine(app.texts())).toBe(initialMetrics);
  });
});
