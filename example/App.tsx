import { computed, mount, Scroll, signal, Text, View } from "nsh";
import { Button, Input, TextView, type TextViewMath } from "nsh/base";
import { MathFormula, MathRenderer } from "nsh-math";

const FONT_PRESETS = [13, 15, 18] as const;
type FontPreset = (typeof FONT_PRESETS)[number];

const INITIAL_PLAYGROUND_TEX =
  "\\operatorname{Attention}(Q, K, V) = \\operatorname{softmax}\\!\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right)V";
const MALFORMED_STREAMING_TEX = "\\frac{1}{";

const SHOWCASE_MARKDOWN = `## Transformer & Analysis Notes

Inline expressions sit smoothly inside prose: mass–energy equivalence $E = mc^2$, linear projections in $\\mathbb{R}^{d \\times k}$, and indexed coefficients $\\alpha_i + \\beta_j$.

### Scaled Dot-Product Attention

$$
\\operatorname{Attention}(Q, K, V) = \\operatorname{softmax}\\!\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right)V
$$

### Series, Integrals & Linear Algebra

$$
\\sum_{i=1}^{n} x_i^2 = \\frac{n(n+1)(2n+1)}{6}
$$

$$
\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}
$$

$$
\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\begin{pmatrix} x \\\\ y \\end{pmatrix} = \\begin{pmatrix} ax + by \\\\ cx + dy \\end{pmatrix}
$$
`;

interface RenderSvgPayload {
  ok: boolean;
  svg?: string;
  data_uri?: string;
  width?: number;
  height?: number;
  error?: string;
}

function parseRenderPayload(raw: string): RenderSvgPayload {
  try {
    return JSON.parse(raw) as RenderSvgPayload;
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

function App() {
  const isDark = signal(true);
  const fontSize = signal<FontPreset>(15);
  const playgroundTex = signal(INITIAL_PLAYGROUND_TEX);
  const playgroundDisplay = signal(true);

  const mathColor = computed(() => (isDark() ? "#f4f4f5" : "#18181b"));
  const displayFontSize = computed(() => fontSize() + 3);
  const playgroundFontSize = computed(() =>
    playgroundDisplay() ? displayFontSize() : fontSize(),
  );

  const fallbackClass = computed(() =>
    isDark()
      ? "font-mono text-xs text-amber-300"
      : "font-mono text-xs text-amber-700",
  );

  const playgroundStats = computed(() => {
    const raw = MathRenderer.renderSvgJson(
      playgroundTex(),
      playgroundDisplay(),
      mathColor(),
      playgroundFontSize(),
    );
    return parseRenderPayload(raw);
  });

  const playgroundMetricsText = computed(() => {
    const stats = playgroundStats();
    const mode = playgroundDisplay() ? "display" : "inline";
    if (stats.ok && stats.width != null && stats.height != null) {
      const svgBytes = stats.svg?.length ?? 0;
      return `OK · ${stats.width.toFixed(1)} × ${stats.height.toFixed(1)} pt · ${svgBytes} B SVG · ${mode}`;
    }
    return `Fallback · ${stats.error ?? "render error"} · ${mode}`;
  });

  const renderMath = (math: TextViewMath) => {
    if (math.display) {
      return (
        <View
          testID="md-math-display"
          class={
            isDark()
              ? "my-2 items-center rounded-lg border border-zinc-800 bg-zinc-900/70 px-4 py-3"
              : "my-2 items-center rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-3"
          }
        >
          <MathFormula
            tex={math.tex}
            display={true}
            color={mathColor()}
            fontSize={displayFontSize()}
            class={fallbackClass()}
          />
        </View>
      );
    }

    return (
      <View
        testID="md-math-inline"
        copyText={`$${math.tex}$`}
        style={{ verticalAlign: "middle" }}
      >
        <MathFormula
          tex={math.tex}
          display={false}
          color={mathColor()}
          fontSize={fontSize()}
          class={fallbackClass()}
        />
      </View>
    );
  };

  return (
    <View
      testID="app-root"
      class={
        isDark()
          ? "flex-1 bg-zinc-950 text-zinc-100"
          : "flex-1 bg-white text-zinc-900"
      }
    >
      <View
        testID="app-toolbar"
        class={
          isDark()
            ? "flex-row flex-wrap items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-900/80 px-5 py-3"
            : "flex-row flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-5 py-3"
        }
      >
        <View class="gap-0.5">
          <Text class="text-base font-semibold">nsh-math Showcase</Text>
          <Text
            class={
              isDark() ? "text-xs text-zinc-400" : "text-xs text-zinc-600"
            }
          >
            Offline RaTeX vector SVG math for TextView.renderMath
          </Text>
        </View>

        <View class="flex-row flex-wrap items-center gap-2">
          <View class="flex-row items-center gap-1">
            {FONT_PRESETS.map((preset) => (
              <Button
                testID={`font-size-${preset}`}
                selected={fontSize() === preset}
                onPress={() => fontSize.set(preset)}
                class={
                  fontSize() === preset
                    ? isDark()
                      ? "rounded-md border border-sky-500 bg-sky-500/20 px-2.5 py-1 text-xs font-medium text-sky-200"
                      : "rounded-md border border-sky-600 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700"
                    : isDark()
                      ? "rounded-md border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
                      : "rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs text-zinc-700 hover:bg-zinc-100"
                }
              >
                <Text>{`${preset}pt`}</Text>
              </Button>
            ))}
          </View>

          <Button
            testID="toggle-theme"
            onPress={() => isDark.update((dark) => !dark)}
            class={
              isDark()
                ? "rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-700"
                : "rounded-md border border-zinc-300 bg-zinc-900 px-3 py-1 text-xs font-medium text-white hover:bg-zinc-800"
            }
          >
            <Text>{isDark() ? "Theme: Dark" : "Theme: Light"}</Text>
          </Button>
        </View>
      </View>

      <Scroll class="flex-1">
        <View class="mx-auto w-full max-w-4xl gap-6 p-5">
          <View
            testID="markdown-section"
            class={
              isDark()
                ? "gap-3 rounded-xl border border-zinc-800 bg-zinc-900/40 p-5"
                : "gap-3 rounded-xl border border-zinc-200 bg-white p-5"
            }
          >
            <View class="flex-row items-center justify-between">
              <Text class="text-sm font-semibold">
                Markdown + TextView.renderMath
              </Text>
              <Text
                testID="active-font-summary"
                class={
                  isDark() ? "text-xs text-zinc-400" : "text-xs text-zinc-500"
                }
              >
                {`Inline ${fontSize()}pt · Display ${displayFontSize()}pt`}
              </Text>
            </View>

            <TextView
              testID="showcase-textview"
              markdown={SHOWCASE_MARKDOWN}
              selectable={true}
              options={{ math: true }}
              renderMath={renderMath}
              class={isDark() ? "text-zinc-200" : "text-zinc-800"}
            />
          </View>

          <View
            testID="playground-section"
            class={
              isDark()
                ? "gap-4 rounded-xl border border-zinc-800 bg-zinc-900/40 p-5"
                : "gap-4 rounded-xl border border-zinc-200 bg-white p-5"
            }
          >
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-sm font-semibold">Live LaTeX Playground</Text>

              <View class="flex-row flex-wrap items-center gap-2">
                <Button
                  testID="playground-mode-inline"
                  selected={!playgroundDisplay()}
                  onPress={() => playgroundDisplay.set(false)}
                  class={
                    !playgroundDisplay()
                      ? isDark()
                        ? "rounded-md border border-emerald-500 bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-200"
                        : "rounded-md border border-emerald-600 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700"
                      : isDark()
                        ? "rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300"
                        : "rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs text-zinc-700"
                  }
                >
                  <Text>Inline</Text>
                </Button>

                <Button
                  testID="playground-mode-display"
                  selected={playgroundDisplay()}
                  onPress={() => playgroundDisplay.set(true)}
                  class={
                    playgroundDisplay()
                      ? isDark()
                        ? "rounded-md border border-emerald-500 bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-200"
                        : "rounded-md border border-emerald-600 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700"
                      : isDark()
                        ? "rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300"
                        : "rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs text-zinc-700"
                  }
                >
                  <Text>Display</Text>
                </Button>

                <Button
                  testID="playground-malformed-btn"
                  onPress={() => playgroundTex.set(MALFORMED_STREAMING_TEX)}
                  class={
                    isDark()
                      ? "rounded-md border border-amber-600/60 bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-200"
                      : "rounded-md border border-amber-500 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800"
                  }
                >
                  <Text>Test Malformed TeX</Text>
                </Button>

                <Button
                  testID="playground-reset-btn"
                  onPress={() => playgroundTex.set(INITIAL_PLAYGROUND_TEX)}
                  class={
                    isDark()
                      ? "rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300"
                      : "rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs text-zinc-700"
                  }
                >
                  <Text>Reset</Text>
                </Button>
              </View>
            </View>

            <Input
              testID="playground-input"
              multiline={true}
              value={playgroundTex()}
              onChange={(e) => playgroundTex.set(e.value)}
              placeholder="Enter LaTeX without $ delimiters..."
              class={
                isDark()
                  ? "min-h-24 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 font-mono text-sm text-zinc-100"
                  : "min-h-24 w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2.5 font-mono text-sm text-zinc-900"
              }
            />

            <View
              testID="playground-preview"
              class={
                isDark()
                  ? "min-h-20 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950/80 px-4 py-5"
                  : "min-h-20 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-5"
              }
            >
              <MathFormula
                testID="playground-formula"
                tex={playgroundTex()}
                display={playgroundDisplay()}
                color={mathColor()}
                fontSize={playgroundFontSize()}
                class={fallbackClass()}
              />
            </View>

            <Text
              testID="playground-metrics"
              class={
                playgroundStats().ok
                  ? isDark()
                    ? "font-mono text-xs text-emerald-400"
                    : "font-mono text-xs text-emerald-700"
                  : isDark()
                    ? "font-mono text-xs text-amber-300"
                    : "font-mono text-xs text-amber-700"
              }
            >
              {playgroundMetricsText()}
            </Text>
          </View>
        </View>
      </Scroll>
    </View>
  );
}

mount(App);
