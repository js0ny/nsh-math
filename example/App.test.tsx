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
  test("renders the document surface and its display controls", async () => {
    const app = await open("./App.tsx", OPEN_OPTS);

    expect(app.shows("id:showcase-textview")).toBe(true);
    expect(app.count("id:md-math-inline")).toBe(4);
    expect(app.count("id:md-math-display")).toBe(5);
    expect(app.layout("id:showcase-textview")).not.toBeNull();
    expect(app.texts()).toContain("Dark");
    expect(app.texts()).toContain("Inline 15pt · Display 18pt");

    await app.press("id:toggle-theme");
    expect(app.texts()).toContain("Light");

    await app.press("id:font-size-13");
    expect(app.texts()).toContain("Inline 13pt · Display 16pt");

    await app.press("id:font-size-18");
    expect(app.texts()).toContain("Inline 18pt · Display 21pt");
  });

  test("supports gallery selection and source-aware playground actions", async () => {
    const app = await open("./App.tsx", OPEN_OPTS);

    await app.press("id:tab-gallery");
    expect(app.shows("id:gallery-attention")).toBe(true);
    expect(app.shows("id:gallery-piecewise")).toBe(true);

    await app.press("id:gallery-euler");
    expect(app.shows("id:playground-input")).toBe(true);
    expect(app.value("id:playground-input")).toBe("e^{i\\pi} + 1 = 0");
    expect(findMetricsLine(app.texts())).toMatch(/^OK · .+ · display$/);

    await app.press("id:playground-mode-inline");
    expect(findMetricsLine(app.texts())).toMatch(/^OK · .+ · inline$/);

    await app.press("id:playground-malformed-btn");
    expect(app.value("id:playground-input")).toBe("\\frac{1}{");
    expect(findMetricsLine(app.texts())).toMatch(/^Fallback · .+ · inline$/);

    await app.press("id:playground-reset-btn");
    expect(app.value("id:playground-input")).toContain("Attention");
    expect(findMetricsLine(app.texts())).toMatch(/^OK · .+ · display$/);
  });

  test("typesets CJK text inside math", async () => {
    const app = await open("./App.tsx", OPEN_OPTS);

    expect(app.texts()).toContain("中文公式");

    await app.press("id:tab-gallery");
    expect(app.shows("id:gallery-cjk")).toBe(true);
    expect(app.texts()).toContain("中文标注");

    await app.press("id:gallery-cjk");
    expect(app.value("id:playground-input")).toBe(
      "\\text{注意力} = \\frac{\\text{分子}}{\\text{分母}}",
    );
    expect(findMetricsLine(app.texts())).toMatch(/^OK · .+ · display$/);

    await app.press("id:playground-mode-inline");
    expect(findMetricsLine(app.texts())).toMatch(/^OK · .+ · inline$/);
  });

  test("demonstrates recoverable streaming TeX", async () => {
    const app = await open("./App.tsx", OPEN_OPTS);

    await app.press("id:tab-streaming");
    expect(app.shows("id:stream-preview")).toBe(true);
    expect(app.texts()).toContain("Receiving fragment 1 of 4");

    await app.press("id:stream-step");
    expect(app.texts()).toContain("Receiving fragment 2 of 4");
    await app.press("id:stream-step");
    await app.press("id:stream-step");
    expect(app.texts()).toContain("Complete · rendered as SVG");

    await app.press("id:stream-reset");
    expect(app.texts()).toContain("Receiving fragment 1 of 4");
  });
});
