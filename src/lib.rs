#[cfg(not(target_arch = "wasm32"))]
pub mod cjk_font;
pub mod render;

use nsh_core::element::ImageSrc;
use nsh_core::prelude::*;
use serde::Serialize;

pub use crate::render::{
    CacheStats, DEFAULT_CACHE_CAPACITY, DEFAULT_DISPLAY_FONT_SIZE_PT, DEFAULT_INLINE_FONT_SIZE_PT,
    MathError, RenderedMath, cache_stats, clear_cache, render_tex_to_svg,
};

#[native_module("nsh-math")]
fn native(registry: &mut Registry) {
    #[cfg(not(target_arch = "wasm32"))]
    cjk_font::ensure_unicode_font_env();
    registry.module::<MathRenderer>();
    registry.register::<MathFormula>();
}

#[derive(Serialize)]
struct RenderOkPayload {
    ok: bool,
    svg: String,
    data_uri: String,
    width: f32,
    height: f32,
}

#[derive(Serialize)]
struct RenderErrPayload {
    ok: bool,
    error: String,
}

fn serialise_json<T: Serialize>(value: &T) -> String {
    serde_json::to_string(value).unwrap_or_else(|err| {
        format!(r#"{{"ok":false,"error":"failed to serialise math payload: {err}"}}"#)
    })
}

/// Offline LaTeX-to-SVG typesetting bridge exported to TSX.
#[module]
pub struct MathRenderer;

#[module]
impl MathRenderer {
    /// Renders a LaTeX math expression to an embedded-path SVG and returns a JSON payload:
    /// `{ ok, svg?, data_uri?, width?, height?, error? }`.
    pub fn render_svg_json(
        tex: String,
        display: bool,
        color: Option<String>,
        font_size: Option<f32>,
    ) -> String {
        match render_tex_to_svg(&tex, display, color.as_deref(), font_size) {
            Ok(rendered) => serialise_json(&RenderOkPayload {
                ok: true,
                svg: rendered.svg,
                data_uri: rendered.data_uri,
                width: rendered.width_pt,
                height: rendered.height_pt,
            }),
            Err(err) => serialise_json(&RenderErrPayload {
                ok: false,
                error: err.to_string(),
            }),
        }
    }

    /// Clears the in-memory rendered formula cache.
    pub fn clear_cache() {
        clear_cache();
    }
}

/// Props for the native [`MathFormula`] component.
#[derive(Debug, Clone, PartialEq, Props)]
pub struct MathFormulaProps {
    /// Raw LaTeX expression without surrounding `$` or `$$` delimiters.
    pub tex: Prop<SharedString>,
    /// Renders in display math style (`$$...$$`) when true, or inline style (`$...$`) when false.
    #[prop(default)]
    pub display: Prop<bool>,
    /// Foreground colour (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb(...)`, `rgba(...)`, or `currentColor`).
    pub color: Prop<Option<SharedString>>,
    /// Font size in logical points (defaults to 15pt inline, 18pt display).
    pub font_size: Prop<Option<f32>>,
}

/// Renders a LaTeX formula as a vector SVG (rasterised when it still needs font-backed text),
/// falling back to raw TeX text while streaming or on error.
#[component]
pub fn MathFormula(props: MathFormulaProps, _cx: Scope<NoEvent>) -> impl IntoElement {
    let tex_copy = props.tex;
    let display_copy = props.display;
    let tex_render = props.tex;
    let display_render = props.display;
    let color_render = props.color;
    let font_size_render = props.font_size;

    view()
        .copy_text(move || {
            let source = tex_copy.get();
            if display_copy.get() {
                SharedString::from(format!("$${source}$$"))
            } else {
                SharedString::from(format!("${source}$"))
            }
        })
        .child(dynamic(move || {
            let source = tex_render.get();
            let display = display_render.get();
            let color = color_render.get();
            let font_size = font_size_render.get();

            match render_tex_to_svg(source.as_str(), display, color.as_deref(), font_size) {
                Ok(rendered) => {
                    let src = ImageSrc::from(rendered.data_uri)
                        .size(Size::new(px(rendered.width_pt), px(rendered.height_pt)));
                    let (w, h) = (px(rendered.width_pt), px(rendered.height_pt));
                    // nsh's vector svg() replay drops <text>, which ratex-svg emits for glyphs
                    // it could not outline; image() rasterises via resvg with system fonts.
                    if rendered.svg.contains("<text ") {
                        image(src).w(w).h(h).flex_none().into_element()
                    } else {
                        svg(src).w(w).h(h).flex_none().into_element()
                    }
                }
                Err(_) => text(source).into_element(),
            }
        }))
}

#[cfg(test)]
mod tests {
    use std::sync::RwLock;

    use base64::Engine as _;
    use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;

    use super::*;

    // Exclusive lock for cache counter assertions; concurrent read lock for other render tests.
    static CACHE_TEST_LOCK: RwLock<()> = RwLock::new(());

    fn assert_valid_svg(rendered: &RenderedMath, label: &str) {
        assert!(
            rendered.svg.starts_with("<svg ") && rendered.svg.ends_with("</svg>"),
            "{label}: invalid svg wrapper: {}",
            &rendered.svg[..rendered.svg.len().min(120)]
        );
        let open_tag = rendered.svg.split('>').next().unwrap_or_default();
        assert!(
            !open_tag.contains("pt\""),
            "{label}: expected unitless root width/height matching logical points: {open_tag}"
        );
        assert!(
            rendered.svg.contains("<path ")
                || rendered.svg.contains("<rect ")
                || rendered.svg.contains("<line "),
            "{label}: expected vector geometry in svg"
        );
        assert!(
            !rendered.svg.contains("<text "),
            "{label}: expected self-contained glyph paths without <text> font dependency"
        );
        assert!(
            rendered.width_pt.is_finite() && rendered.width_pt > 0.0,
            "{label}: expected positive width_pt, got {}",
            rendered.width_pt
        );
        assert!(
            rendered.height_pt.is_finite() && rendered.height_pt > 0.0,
            "{label}: expected positive height_pt, got {}",
            rendered.height_pt
        );

        let b64 = rendered
            .data_uri
            .strip_prefix("data:image/svg+xml;base64,")
            .expect("data_uri must use svg+xml base64 prefix");
        let decoded = BASE64_STANDARD
            .decode(b64)
            .expect("data_uri must contain valid base64");
        assert_eq!(decoded, rendered.svg.as_bytes(), "{label}: base64 mismatch");
    }

    #[test]
    fn renders_inline_math_formulas() {
        let _guard = CACHE_TEST_LOCK.read().unwrap_or_else(|e| e.into_inner());
        for tex in [
            "E = mc^2",
            r"\alpha_i + \beta_j",
            r"\mathbb{R}^{d \times k}",
        ] {
            let rendered = render_tex_to_svg(tex, false, None, None)
                .unwrap_or_else(|err| panic!("inline formula `{tex}` failed: {err}"));
            assert_valid_svg(&rendered, tex);
        }
    }

    #[test]
    fn renders_display_math_formulas() {
        let _guard = CACHE_TEST_LOCK.read().unwrap_or_else(|e| e.into_inner());
        let attention = r"\operatorname{Attention}(Q, K, V) = \operatorname{softmax}\!\left(\frac{QK^\top}{\sqrt{d_k}}\right)V";
        for tex in [
            attention,
            r"\sum_{i=1}^{n} x_i^2",
            r"\begin{pmatrix} a & b \\ c & d \end{pmatrix}",
        ] {
            let rendered = render_tex_to_svg(tex, true, Some("#e5e7ebff"), Some(18.0))
                .unwrap_or_else(|err| panic!("display formula `{tex}` failed: {err}"));
            assert_valid_svg(&rendered, tex);
            assert!(
                rendered.svg.contains("rgb(229,231,235)"),
                "{tex}: expected parsed #rrggbbaa foreground colour in SVG"
            );
        }
    }

    #[test]
    fn renders_cjk_text_as_outlined_paths() {
        let _guard = CACHE_TEST_LOCK.read().unwrap_or_else(|e| e.into_inner());
        if std::env::var_os(cjk_font::UNICODE_FONT_ENV).is_none()
            && cjk_font::discover_cjk_font_spec().is_none()
        {
            eprintln!("no outlineable CJK font installed; skipping CJK outline assertions");
            return;
        }
        for (tex, display) in [
            (r"\text{能量守恒 } E = mc^2", false),
            (r"\frac{\text{分子}}{\text{分母}}", true),
            (r"f(x) = \text{最大值}", false),
        ] {
            let rendered = render_tex_to_svg(tex, display, None, None)
                .unwrap_or_else(|err| panic!("CJK formula `{tex}` failed: {err}"));
            assert_valid_svg(&rendered, tex);
        }
    }

    #[test]
    fn handles_incomplete_and_malformed_streaming_tex_gracefully() {
        let _guard = CACHE_TEST_LOCK.read().unwrap_or_else(|e| e.into_inner());
        let malformed_cases = [
            "",
            "   \n\t  ",
            r"\frac{1}{",
            r"\frac{a",
            r"\begin{pmatrix} a & b",
            r"\sqrt{",
            r"\left( x + 1",
        ];

        for tex in malformed_cases {
            let result = render_tex_to_svg(tex, false, None, None);
            assert!(
                result.is_err(),
                "expected error for malformed streaming TeX `{tex}`, got Ok"
            );
        }

        let deep_braces = "{".repeat(2000);
        assert!(render_tex_to_svg(&deep_braces, false, None, None).is_err());
    }

    #[test]
    fn validates_colours_and_font_sizes() {
        let _guard = CACHE_TEST_LOCK.read().unwrap_or_else(|e| e.into_inner());
        let white_short = render_tex_to_svg("x^2", false, Some("#fff"), Some(16.0)).unwrap();
        assert!(white_short.svg.contains("rgb(255,255,255)"));

        let rgba =
            render_tex_to_svg("x^2", false, Some("rgba(10, 20, 30, 0.5)"), Some(16.0)).unwrap();
        assert!(rgba.svg.contains("rgb(10,20,30)"));
        assert!(rgba.svg.contains("opacity=\"0.5\""));

        let current = render_tex_to_svg("x^2", false, Some("currentColor"), Some(16.0)).unwrap();
        assert!(current.svg.contains("currentColor"));

        assert!(matches!(
            render_tex_to_svg("x^2", false, Some("not-a-colour"), None),
            Err(MathError::InvalidColor(_))
        ));
        assert!(matches!(
            render_tex_to_svg("x^2", false, None, Some(0.0)),
            Err(MathError::InvalidFontSize(_))
        ));
        assert!(matches!(
            render_tex_to_svg("x^2", false, None, Some(f32::NAN)),
            Err(MathError::InvalidFontSize(_))
        ));
    }

    #[test]
    fn cache_hits_on_repeated_and_equivalent_renders() {
        let _guard = CACHE_TEST_LOCK.write().unwrap_or_else(|e| e.into_inner());
        clear_cache();

        let first = render_tex_to_svg(r"\alpha + \beta", false, Some("#ffffff"), Some(15.0))
            .expect("first render");
        let after_first = cache_stats();
        assert_eq!(after_first.misses, 1);
        assert_eq!(after_first.hits, 0);
        assert_eq!(after_first.entries, 1);

        let second = render_tex_to_svg(r"\alpha + \beta", false, Some("#FFF"), Some(15.0))
            .expect("cached render");
        let after_second = cache_stats();
        assert_eq!(first, second);
        assert_eq!(after_second.misses, 1);
        assert_eq!(after_second.hits, 1);
        assert_eq!(after_second.entries, 1);

        let display_variant =
            render_tex_to_svg(r"\alpha + \beta", true, Some("#ffffff"), Some(15.0))
                .expect("display variant");
        let after_third = cache_stats();
        assert_eq!(after_third.misses, 2);
        assert_eq!(after_third.hits, 1);
        assert_eq!(after_third.entries, 2);
        assert_valid_svg(&display_variant, "display_variant");
    }

    #[test]
    fn math_renderer_json_bridge_returns_structured_payloads() {
        let _guard = CACHE_TEST_LOCK.read().unwrap_or_else(|e| e.into_inner());
        let ok_raw = MathRenderer::render_svg_json(
            "E = mc^2".to_owned(),
            false,
            Some("#112233".to_owned()),
            Some(15.0),
        );
        let ok_val: serde_json::Value = serde_json::from_str(&ok_raw).expect("parse ok json");
        assert_eq!(ok_val["ok"], true);
        assert!(
            ok_val["svg"]
                .as_str()
                .is_some_and(|s| s.starts_with("<svg "))
        );
        assert!(
            ok_val["data_uri"]
                .as_str()
                .is_some_and(|s| s.starts_with("data:image/svg+xml;base64,"))
        );
        assert!(ok_val["width"].as_f64().is_some_and(|w| w > 0.0));
        assert!(ok_val["height"].as_f64().is_some_and(|h| h > 0.0));
        assert!(ok_val.get("error").is_none());

        let err_raw = MathRenderer::render_svg_json(r"\frac{1}{".to_owned(), true, None, None);
        let err_val: serde_json::Value = serde_json::from_str(&err_raw).expect("parse err json");
        assert_eq!(err_val["ok"], false);
        assert!(err_val["error"].as_str().is_some_and(|s| !s.is_empty()));
        assert!(err_val.get("svg").is_none());
        assert!(err_val.get("data_uri").is_none());
    }

    #[test]
    fn registers_module_and_component_in_nsh_registry() {
        let mut registry = Registry::new();
        registry.module::<MathRenderer>();
        registry.register::<MathFormula>();
    }
}
