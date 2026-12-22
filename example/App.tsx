import { Clipboard, computed, effect, mount, Scroll, signal, Text, View } from "nsh";
import { Button, Input, TextView, type TextViewMath } from "nsh/base";
import { MathFormula, MathRenderer } from "nsh-math";

const FONT_PRESETS = [13, 15, 18] as const;
type FontPreset = (typeof FONT_PRESETS)[number];
type Tab = "document" | "gallery" | "playground" | "streaming";

type Formula = {
  id: string;
  name: string;
  category: string;
  tex: string;
  display: boolean;
  note: string;
};

const HERO_TEX = "\\operatorname{Attention}(Q, K, V) = \\operatorname{softmax}\\!\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right)V";
const INITIAL_PLAYGROUND_TEX = HERO_TEX;
const MALFORMED_STREAMING_TEX = "\\frac{1}{";
const CJK_DISPLAY_TEX = "\\text{注意力} = \\frac{\\text{分子}}{\\text{分母}}";

const DOCUMENT_MARKDOWN = `## A formula is still text

A good math renderer should fit inside a real document. Inline expressions such as mass–energy equivalence $E = mc^2$, projections in $\\mathbb{R}^{d \\times k}$, and coefficients $\\alpha_i + \\beta_j$ stay aligned with the surrounding prose.

### The attention mechanism

The scaled dot-product attention used by modern transformers is compact enough to read, but rich enough to stress layout, fractions, operators and superscripts:

$$
\\operatorname{Attention}(Q, K, V) = \\operatorname{softmax}\\!\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right)V
$$

### A small working set

$$
\\sum_{i=1}^{n} x_i^2 = \\frac{n(n+1)(2n+1)}{6}
$$

$$
\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}
$$

$$
\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\begin{pmatrix} x \\\\ y \\end{pmatrix} = \\begin{pmatrix} ax + by \\\\ cx + dy \\end{pmatrix}
$$

### 中文公式

Chinese text inside math is outlined from a system CJK font, so $\\text{能量守恒：} E = mc^2$ stays crisp beside Latin symbols:

$$
${CJK_DISPLAY_TEX}
$$
`;

const FORMULAS: Formula[] = [
  {
    id: "attention",
    name: "Scaled dot-product attention",
    category: "Machine learning",
    tex: HERO_TEX,
    display: true,
    note: "Operators, nested fractions and matrix-shaped superscripts.",
  },
  {
    id: "euler",
    name: "Euler's identity",
    category: "Complex analysis",
    tex: "e^{i\\pi} + 1 = 0",
    display: true,
    note: "The classic sanity check for symbols and superscripts.",
  },
  {
    id: "matrix",
    name: "Linear transformation",
    category: "Linear algebra",
    tex: "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\begin{pmatrix} x \\\\ y \\end{pmatrix} = \\begin{pmatrix} ax + by \\\\ cx + dy \\end{pmatrix}",
    display: true,
    note: "Multi-line matrices remain vector output, not a screenshot.",
  },
  {
    id: "integral",
    name: "Gaussian integral",
    category: "Calculus",
    tex: "\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}",
    display: true,
    note: "Limits, radicals and differential spacing in one line.",
  },
  {
    id: "series",
    name: "Sum of squares",
    category: "Discrete maths",
    tex: "\\sum_{i=1}^{n} x_i^2 = \\frac{n(n+1)(2n+1)}{6}",
    display: true,
    note: "Subscripts and a dense rational expression with clean baselines.",
  },
  {
    id: "piecewise",
    name: "Piecewise function",
    category: "Functions",
    tex: "f(x) = \\begin{cases} x^2 & x \\ge 0 \\\\ -x & x < 0 \\end{cases}",
    display: true,
    note: "A useful stress case for grouped rows and relational operators.",
  },
  {
    id: "cjk",
    name: "中文标注",
    category: "Mixed script",
    tex: CJK_DISPLAY_TEX,
    display: true,
    note: "CJK glyphs outlined from a system font, still pure vector output.",
  },
];

const STREAM_FRAGMENTS = [
  "\\operatorname{Attention}(Q, K, V) = \\operatorname{softmax}",
  "\\operatorname{Attention}(Q, K, V) = \\operatorname{softmax}\\!\\left(\\frac{QK^\\top}",
  "\\operatorname{Attention}(Q, K, V) = \\operatorname{softmax}\\!\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right)",
  HERO_TEX,
];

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
  const activeTab = signal<Tab>("document");
  const playgroundTex = signal(INITIAL_PLAYGROUND_TEX);
  const playgroundDisplay = signal(true);
  const copiedLabel = signal("");
  const streamStep = signal(0);
  const streamPlaying = signal(false);

  const mathColor = computed(() => (isDark() ? "#f4f4f5" : "#18181b"));
  const displayFontSize = computed(() => fontSize() + 3);
  const playgroundFontSize = computed(() =>
    playgroundDisplay() ? displayFontSize() : fontSize(),
  );
  const streamTex = computed(() => STREAM_FRAGMENTS[streamStep()]);
  const streamComplete = computed(() => streamStep() === STREAM_FRAGMENTS.length - 1);
  const streamProgressClass = computed(() =>
    streamStep() === 0 ? "w-1/4" : streamStep() === 1 ? "w-1/2" : streamStep() === 2 ? "w-3/4" : "w-full",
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

  effect(() => {
    if (!streamPlaying() || streamComplete()) {
      return;
    }
    const timer = setTimeout(() => {
      streamStep.update((step) => Math.min(step + 1, STREAM_FRAGMENTS.length - 1));
    }, 720);
    return () => clearTimeout(timer);
  });

  const copyText = async (text: string, label: string) => {
    try {
      await Clipboard.writeText(text);
      copiedLabel.set(label);
      setTimeout(() => copiedLabel.set(""), 1500);
    } catch {
      copiedLabel.set("Copy failed");
      setTimeout(() => copiedLabel.set(""), 1500);
    }
  };

  const selectFormula = (formula: Formula) => {
    playgroundTex.set(formula.tex);
    playgroundDisplay.set(formula.display);
    activeTab.set("playground");
  };

  const resetStream = () => {
    streamPlaying.set(false);
    streamStep.set(0);
  };

  const renderMath = (math: TextViewMath) => {
    const delimiter = math.display ? "$$" : "$";
    return (
      <View
        testID={math.display ? "md-math-display" : "md-math-inline"}
        copyText={`${delimiter}${math.tex}${delimiter}`}
        class={math.display ? "my-3 items-center rounded-xl border border-zinc-800/80 bg-zinc-950/70 px-4 py-4" : ""}
        style={math.display ? undefined : { verticalAlign: "middle" }}
      >
        <MathFormula
          tex={math.tex}
          display={math.display}
          color={mathColor()}
          fontSize={math.display ? displayFontSize() : fontSize()}
          class={fallbackClass()}
        />
      </View>
    );
  };

  const surface = isDark() ? "border-zinc-800/80 bg-zinc-900/55" : "border-zinc-200 bg-white";
  const muted = isDark() ? "text-zinc-400" : "text-zinc-600";
  const subtle = isDark() ? "text-zinc-500" : "text-zinc-500";
  const page = isDark() ? "bg-[#09090b] text-zinc-100" : "bg-[#f7f7f8] text-zinc-900";
  const button = isDark()
    ? "rounded-lg border border-zinc-700 bg-zinc-800/80 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
    : "rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100";
  const accentButton = "rounded-lg border border-emerald-500/70 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25";

  const renderDocument = () => (
    <View class="gap-5">
      <View class={`rounded-2xl border p-6 ${surface}`}>
        <View class="flex-row flex-wrap items-start justify-between gap-6">
          <View class="max-w-2xl gap-3">
            <Text class="text-xs font-semibold uppercase tracking-widest text-emerald-400">Offline · vector · source-aware</Text>
            <Text class="text-3xl font-semibold tracking-tight">Typeset math that keeps its source.</Text>
            <Text class={`max-w-xl text-base leading-6 ${muted}`}>
              A native LaTeX renderer for nsh. Formulas stay sharp, copyable and usable inside real Markdown documents — with no network or JavaScript math runtime.
            </Text>
            <View class="flex-row flex-wrap gap-2 pt-2">
              <Button testID="hero-gallery-button" onPress={() => activeTab.set("gallery")} class={accentButton}><Text>Browse gallery</Text></Button>
              <Button testID="hero-playground-button" onPress={() => activeTab.set("playground")} class={button}><Text>Try the editor</Text></Button>
            </View>
          </View>
          <View class={`min-w-64 flex-1 gap-3 rounded-xl border p-4 ${isDark() ? "border-emerald-500/25 bg-emerald-500/5" : "border-emerald-200 bg-emerald-50"}`}>
            <View class="flex-row items-center justify-between">
              <Text class={`text-xs font-medium ${muted}`}>Featured formula</Text>
              <Text class="text-xs text-emerald-400">SVG output</Text>
            </View>
            <MathFormula tex={HERO_TEX} display={true} color={mathColor()} fontSize={displayFontSize()} />
            <View class="flex-row flex-wrap gap-2">
              <Button testID="hero-copy-latex" onPress={() => void copyText(HERO_TEX, "LaTeX copied")} class={button}><Text>Copy LaTeX</Text></Button>
              <Button testID="hero-copy-markdown" onPress={() => void copyText(`$$${HERO_TEX}$$`, "Markdown copied")} class={button}><Text>Copy Markdown</Text></Button>
            </View>
          </View>
        </View>
      </View>

      <View class="flex-row flex-wrap gap-3">
        {[
          ["No network", "RaTeX renders locally"],
          ["Vector output", "Embedded SVG paths"],
          ["Source-aware", "Copy TeX or Markdown"],
          ["Graceful", "Readable while streaming"],
        ].map(([title, detail]) => (
          <View class={`min-w-40 flex-1 rounded-xl border px-4 py-3 ${surface}`}>
            <Text class="text-sm font-semibold">{title}</Text>
            <Text class={`mt-1 text-xs ${muted}`}>{detail}</Text>
          </View>
        ))}
      </View>

      <View testID="markdown-section" class={`rounded-2xl border p-5 ${surface}`}>
        <View class="mb-4 flex-row flex-wrap items-end justify-between gap-3">
          <View class="gap-1">
            <Text class="text-lg font-semibold">A document, not a demo grid</Text>
            <Text class={`text-sm ${muted}`}>Inline math and display blocks share one selectable text surface.</Text>
          </View>
          <View class="flex-row items-center gap-2">
            <Text testID="active-font-summary" class={`text-xs ${subtle}`}>{`Inline ${fontSize()}pt · Display ${displayFontSize()}pt`}</Text>
            <Button testID="document-copy" onPress={() => void copyText(DOCUMENT_MARKDOWN, "Document copied")} class={button}><Text>Copy document</Text></Button>
          </View>
        </View>
        <TextView testID="showcase-textview" markdown={DOCUMENT_MARKDOWN} selectable={true} options={{ math: true }} renderMath={renderMath} class={isDark() ? "text-zinc-200" : "text-zinc-800"} />
      </View>
    </View>
  );

  const renderGallery = () => (
    <View class="gap-5">
      <View class="gap-2">
        <Text class="text-2xl font-semibold">Formula gallery</Text>
        <Text class={`text-sm ${muted}`}>A compact tour of the notation that makes a renderer useful in practice. Choose one to inspect and edit its source.</Text>
      </View>
      <View class="flex-row flex-wrap gap-4">
        {FORMULAS.map((formula) => (
          <Button
            testID={`gallery-${formula.id}`}
            onPress={() => selectFormula(formula)}
            class={`min-w-72 flex-1 rounded-2xl border p-4 text-left ${surface}`}
          >
            <View class="gap-3">
              <View class="flex-row items-start justify-between gap-3">
                <View class="gap-1">
                  <Text class="text-sm font-semibold">{formula.name}</Text>
                  <Text class={`text-xs uppercase tracking-wide ${subtle}`}>{formula.category}</Text>
                </View>
                <Text class="text-xs text-emerald-400">Open →</Text>
              </View>
              <View class={`min-h-24 items-center justify-center rounded-xl border px-3 py-4 ${isDark() ? "border-zinc-800 bg-zinc-950/70" : "border-zinc-200 bg-zinc-50"}`}>
                <MathFormula tex={formula.tex} display={formula.display} color={mathColor()} fontSize={fontSize()} />
              </View>
              <Text class={`text-xs leading-5 ${muted}`}>{formula.note}</Text>
            </View>
          </Button>
        ))}
      </View>
    </View>
  );

  const renderPlayground = () => {
    const stats = playgroundStats();
    return (
      <View class="gap-5">
        <View class="gap-2">
          <Text class="text-2xl font-semibold">Live LaTeX playground</Text>
          <Text class={`text-sm ${muted}`}>Edit the source, switch presentation mode, then copy exactly what another app can consume.</Text>
        </View>
        <View class="flex-row flex-wrap gap-5">
          <View class={`min-w-80 flex-1 gap-4 rounded-2xl border p-5 ${surface}`}>
            <View class="flex-row items-center justify-between">
              <Text class="text-sm font-semibold">Source</Text>
              <Text class={`font-mono text-xs ${subtle}`}>{`${playgroundTex().length} chars`}</Text>
            </View>
            <Input testID="playground-input" multiline={true} value={playgroundTex()} onChange={(e) => playgroundTex.set(e.value)} placeholder="Enter LaTeX without $ delimiters..." class={isDark() ? "min-h-40 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-3 font-mono text-sm text-zinc-100" : "min-h-40 w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-3 font-mono text-sm text-zinc-900"} />
            <View class="flex-row flex-wrap gap-2">
              <Button testID="playground-copy-latex" onPress={() => void copyText(playgroundTex(), "LaTeX copied")} class={accentButton}><Text>Copy LaTeX</Text></Button>
              <Button testID="playground-copy-markdown" onPress={() => void copyText(`${playgroundDisplay() ? "$$" : "$"}${playgroundTex()}${playgroundDisplay() ? "$$" : "$"}`, "Markdown copied")} class={button}><Text>Copy Markdown</Text></Button>
              <Button testID="playground-copy-svg" disabled={!stats.ok} onPress={() => void copyText(stats.svg ?? "", "SVG copied")} class={button}><Text>Copy SVG</Text></Button>
            </View>
            <View class="flex-row flex-wrap items-center gap-2">
              <Button testID="playground-mode-inline" selected={!playgroundDisplay()} onPress={() => playgroundDisplay.set(false)} class={button}><Text>Inline</Text></Button>
              <Button testID="playground-mode-display" selected={playgroundDisplay()} onPress={() => playgroundDisplay.set(true)} class={button}><Text>Display</Text></Button>
              <Button testID="playground-malformed-btn" onPress={() => playgroundTex.set(MALFORMED_STREAMING_TEX)} class={button}><Text>Break it</Text></Button>
              <Button testID="playground-reset-btn" onPress={() => { playgroundTex.set(INITIAL_PLAYGROUND_TEX); playgroundDisplay.set(true); }} class={button}><Text>Reset</Text></Button>
            </View>
          </View>
          <View class={`min-w-80 flex-1 gap-4 rounded-2xl border p-5 ${surface}`}>
            <View class="flex-row items-center justify-between">
              <Text class="text-sm font-semibold">Preview</Text>
              <Text testID="playground-metrics" class={stats.ok ? "font-mono text-xs text-emerald-400" : "font-mono text-xs text-amber-400"}>{playgroundMetricsText()}</Text>
            </View>
            <View testID="playground-preview" class={`min-h-48 flex-1 items-center justify-center rounded-xl border px-4 py-6 ${isDark() ? "border-zinc-800 bg-zinc-950/80" : "border-zinc-200 bg-zinc-50"}`}>
              <MathFormula testID="playground-formula" tex={playgroundTex()} display={playgroundDisplay()} color={mathColor()} fontSize={playgroundFontSize()} class={fallbackClass()} />
            </View>
            <View class={`rounded-xl border p-3 ${isDark() ? "border-zinc-800 bg-zinc-950/50" : "border-zinc-200 bg-zinc-50"}`}>
              <Text class={`text-xs leading-5 ${muted}`}>The rendered result is an embedded SVG. The original TeX remains available independently, so copy and selection never need to OCR the pixels.</Text>
            </View>
          </View>
        </View>
      </View>
    );
  };

  const renderStreaming = () => (
    <View class="gap-5">
      <View class="gap-2">
        <Text class="text-2xl font-semibold">Streaming without ugly gaps</Text>
        <Text class={`text-sm ${muted}`}>Simulate an AI response arriving token by token. Incomplete TeX falls back to readable source and resolves into the final vector formula.</Text>
      </View>
      <View class={`rounded-2xl border p-5 ${surface}`}>
        <View class="flex-row flex-wrap items-center justify-between gap-3">
          <View class="gap-1">
            <Text class="text-sm font-semibold">Attention formula · live source</Text>
            <Text testID="stream-status" class={`text-xs ${streamComplete() ? "text-emerald-400" : "text-amber-400"}`}>{streamComplete() ? "Complete · rendered as SVG" : `Receiving fragment ${streamStep() + 1} of ${STREAM_FRAGMENTS.length}`}</Text>
          </View>
          <View class="flex-row flex-wrap gap-2">
            <Button testID="stream-step" disabled={streamComplete()} onPress={() => streamStep.update((step) => Math.min(step + 1, STREAM_FRAGMENTS.length - 1))} class={button}><Text>Step</Text></Button>
            <Button testID="stream-play" onPress={() => { if (streamComplete()) streamStep.set(0); streamPlaying.update((playing) => !playing); }} class={accentButton}><Text>{streamPlaying() ? "Pause" : "Play stream"}</Text></Button>
            <Button testID="stream-reset" onPress={resetStream} class={button}><Text>Reset</Text></Button>
          </View>
        </View>
        <View class="mt-4 h-1 overflow-hidden rounded-full bg-zinc-800">
          <View class={`h-full rounded-full bg-emerald-400 ${streamProgressClass()}`} />
        </View>
        <View class="mt-5 flex-row flex-wrap gap-5">
          <View class={`min-w-72 flex-1 rounded-xl border p-4 ${isDark() ? "border-zinc-800 bg-zinc-950/80" : "border-zinc-200 bg-zinc-50"}`}>
            <Text class={`mb-3 text-xs uppercase tracking-widest ${subtle}`}>Incoming source</Text>
            <Text testID="stream-source" class="font-mono text-sm leading-6">{streamTex()}</Text>
          </View>
          <View testID="stream-preview" class={`min-w-72 flex-1 items-center justify-center rounded-xl border p-4 ${isDark() ? "border-emerald-500/20 bg-emerald-500/5" : "border-emerald-200 bg-emerald-50"}`}>
            <MathFormula tex={streamTex()} display={true} color={mathColor()} fontSize={displayFontSize()} class={fallbackClass()} />
          </View>
        </View>
      </View>
      <View class="flex-row flex-wrap gap-3">
        {[
          ["1", "Source first", "The raw TeX is always available to copy or inspect."],
          ["2", "Fallback while incomplete", "Malformed fragments stay readable instead of disappearing."],
          ["3", "Vector when complete", "The final result becomes crisp embedded SVG."],
        ].map(([number, title, detail]) => (
          <View class={`min-w-56 flex-1 rounded-xl border p-4 ${surface}`}>
            <Text class="text-xs font-semibold text-emerald-400">{number}</Text>
            <Text class="mt-2 text-sm font-semibold">{title}</Text>
            <Text class={`mt-1 text-xs leading-5 ${muted}`}>{detail}</Text>
          </View>
        ))}
      </View>
    </View>
  );

  return (
    <View testID="app-root" class={`flex-1 ${page}`}>
      <View class={`border-b px-5 py-4 ${isDark() ? "border-zinc-800 bg-zinc-950/90" : "border-zinc-200 bg-white/90"}`}>
        <View class="mx-auto w-full max-w-6xl gap-4">
          <View class="flex-row flex-wrap items-center justify-between gap-3">
            <View class="flex-row items-center gap-3">
              <View class="h-8 w-8 items-center justify-center rounded-lg bg-emerald-400"><Text class="font-semibold text-zinc-950">∑</Text></View>
              <View>
                <Text class="text-base font-semibold">nsh-math</Text>
                <Text class={`text-xs ${subtle}`}>Offline LaTeX → vector SVG</Text>
              </View>
            </View>
            <View class="flex-row flex-wrap items-center gap-2">
              <View class="flex-row items-center gap-1">
                {FONT_PRESETS.map((preset) => (
                  <Button testID={`font-size-${preset}`} selected={fontSize() === preset} onPress={() => fontSize.set(preset)} class={button}><Text>{`${preset}pt`}</Text></Button>
                ))}
              </View>
              <Button testID="toggle-theme" onPress={() => isDark.update((dark) => !dark)} class={button}><Text>{isDark() ? "Dark" : "Light"}</Text></Button>
            </View>
          </View>
          <View testID="app-tabs" class="flex-row flex-wrap gap-1">
            {(["document", "gallery", "playground", "streaming"] as Tab[]).map((tab) => (
              <Button testID={`tab-${tab}`} selected={activeTab() === tab} onPress={() => activeTab.set(tab)} class={activeTab() === tab ? "rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950" : `rounded-lg px-3 py-1.5 text-xs font-medium ${subtle}`}>
                <Text>{tab === "document" ? "Document" : tab === "gallery" ? "Gallery" : tab === "playground" ? "Playground" : "Streaming"}</Text>
              </Button>
            ))}
          </View>
        </View>
      </View>
      <Scroll class="flex-1">
        <View class="mx-auto w-full max-w-6xl gap-5 p-5">
          {activeTab() === "document" ? renderDocument() : activeTab() === "gallery" ? renderGallery() : activeTab() === "playground" ? renderPlayground() : renderStreaming()}
          <View class={`flex-row flex-wrap items-center justify-between gap-3 border-t py-4 ${isDark() ? "border-zinc-800" : "border-zinc-200"}`}>
            <Text class={`text-xs ${subtle}`}>nsh-math · source-aware math for native and web apps</Text>
            <Text testID="copy-status" class="text-xs text-emerald-400">{copiedLabel()}</Text>
          </View>
        </View>
      </Scroll>
    </View>
  );
}

mount(App);
