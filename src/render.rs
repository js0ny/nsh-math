use std::collections::HashMap;
use std::fmt;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Mutex, OnceLock};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use ratex_layout::{LayoutOptions, layout, to_display_list, validate_layout};
use ratex_svg::{SvgColorSyntax, SvgOptions, render_to_svg_with_color_syntax};
use ratex_types::{Color, MathStyle};

pub const DEFAULT_INLINE_FONT_SIZE_PT: f32 = 15.0;
pub const DEFAULT_DISPLAY_FONT_SIZE_PT: f32 = 18.0;
pub const DEFAULT_CACHE_CAPACITY: usize = 512;

const MAX_TEX_BYTES: usize = 32 * 1024;
const MIN_FONT_SIZE_PT: f32 = 1.0;
const MAX_FONT_SIZE_PT: f32 = 512.0;

#[derive(Debug, Clone, PartialEq)]
pub struct RenderedMath {
    pub svg: String,
    pub data_uri: String,
    pub width_pt: f32,
    pub height_pt: f32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MathError {
    EmptyInput,
    InputTooLong { len: usize, max: usize },
    InvalidFontSize(String),
    InvalidColor(String),
    Parse(String),
    Layout(String),
    Internal(String),
}

impl fmt::Display for MathError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::EmptyInput => write!(f, "empty TeX expression"),
            Self::InputTooLong { len, max } => {
                write!(f, "TeX expression length {len} exceeds maximum {max} bytes")
            }
            Self::InvalidFontSize(msg) => write!(f, "invalid font size: {msg}"),
            Self::InvalidColor(msg) => write!(f, "invalid colour: {msg}"),
            Self::Parse(msg) => write!(f, "TeX parse error: {msg}"),
            Self::Layout(msg) => write!(f, "TeX layout error: {msg}"),
            Self::Internal(msg) => write!(f, "internal math renderer error: {msg}"),
        }
    }
}

impl std::error::Error for MathError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CacheStats {
    pub entries: usize,
    pub hits: u64,
    pub misses: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum ResolvedColor {
    Rgba([u32; 4]),
    CurrentColor,
}

impl ResolvedColor {
    fn as_layout_color(self) -> Color {
        match self {
            Self::Rgba([r, g, b, a]) => Color::new(
                f32::from_bits(r),
                f32::from_bits(g),
                f32::from_bits(b),
                f32::from_bits(a),
            ),
            Self::CurrentColor => Color::BLACK,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct CacheKey {
    tex: String,
    display: bool,
    color: ResolvedColor,
    font_size_bits: u32,
}

struct CacheEntry {
    rendered: RenderedMath,
    last_used: u64,
}

struct MathCache {
    capacity: usize,
    clock: u64,
    hits: u64,
    misses: u64,
    entries: HashMap<CacheKey, CacheEntry>,
}

impl MathCache {
    fn new(capacity: usize) -> Self {
        Self {
            capacity: capacity.max(1),
            clock: 0,
            hits: 0,
            misses: 0,
            entries: HashMap::new(),
        }
    }

    fn next_tick(&mut self) -> u64 {
        self.clock = self.clock.wrapping_add(1);
        self.clock
    }

    fn get(&mut self, key: &CacheKey) -> Option<RenderedMath> {
        if self.entries.contains_key(key) {
            let tick = self.next_tick();
            if let Some(entry) = self.entries.get_mut(key) {
                entry.last_used = tick;
                self.hits += 1;
                return Some(entry.rendered.clone());
            }
        }
        self.misses += 1;
        None
    }

    fn insert(&mut self, key: CacheKey, rendered: RenderedMath) {
        if !self.entries.contains_key(&key)
            && self.entries.len() >= self.capacity
            && let Some(evict_key) = self
                .entries
                .iter()
                .min_by_key(|(_, entry)| entry.last_used)
                .map(|(k, _)| k.clone())
        {
            self.entries.remove(&evict_key);
        }
        let tick = self.next_tick();
        self.entries.insert(
            key,
            CacheEntry {
                rendered,
                last_used: tick,
            },
        );
    }

    fn clear(&mut self) {
        self.entries.clear();
        self.clock = 0;
        self.hits = 0;
        self.misses = 0;
    }

    fn stats(&self) -> CacheStats {
        CacheStats {
            entries: self.entries.len(),
            hits: self.hits,
            misses: self.misses,
        }
    }
}

fn global_cache() -> &'static Mutex<MathCache> {
    static CACHE: OnceLock<Mutex<MathCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(MathCache::new(DEFAULT_CACHE_CAPACITY)))
}

pub fn cache_stats() -> CacheStats {
    global_cache()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .stats()
}

pub fn clear_cache() {
    global_cache()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clear();
}

pub fn render_tex_to_svg(
    tex: &str,
    display: bool,
    color: Option<&str>,
    font_size_pt: Option<f32>,
) -> Result<RenderedMath, MathError> {
    let trimmed = tex.trim();
    if trimmed.is_empty() {
        return Err(MathError::EmptyInput);
    }
    if trimmed.len() > MAX_TEX_BYTES {
        return Err(MathError::InputTooLong {
            len: trimmed.len(),
            max: MAX_TEX_BYTES,
        });
    }

    let resolved_font_size = resolve_font_size(display, font_size_pt)?;
    let resolved_color = resolve_color(color)?;

    let cache_key = CacheKey {
        tex: trimmed.to_owned(),
        display,
        color: resolved_color,
        font_size_bits: resolved_font_size.to_bits(),
    };

    if let Some(hit) = global_cache()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .get(&cache_key)
    {
        return Ok(hit);
    }

    let rendered = catch_unwind(AssertUnwindSafe(|| {
        render_uncached(trimmed, display, resolved_color, resolved_font_size)
    }))
    .map_err(|_| MathError::Internal("unexpected panic while typesetting TeX".to_owned()))??;

    global_cache()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .insert(cache_key, rendered.clone());

    Ok(rendered)
}

fn render_uncached(
    tex: &str,
    display: bool,
    resolved_color: ResolvedColor,
    font_size_pt: f32,
) -> Result<RenderedMath, MathError> {
    #[cfg(not(target_arch = "wasm32"))]
    crate::cjk_font::ensure_unicode_font_env();

    let nodes = ratex_parser::parse(tex).map_err(|err| MathError::Parse(err.to_string()))?;

    let options = LayoutOptions {
        style: if display {
            MathStyle::Display
        } else {
            MathStyle::Text
        },
        color: resolved_color.as_layout_color(),
        ..LayoutOptions::default()
    };

    let root = layout(&nodes, &options);
    validate_layout(&root).map_err(|err| MathError::Layout(err.to_string()))?;

    let list = to_display_list(&root);
    if !list.width.is_finite() || !list.height.is_finite() || !list.depth.is_finite() {
        return Err(MathError::Layout(
            "non-finite formula dimensions".to_owned(),
        ));
    }

    let em = f64::from(font_size_pt);
    let padding = (em * 0.08).max(0.5);
    let stroke_width = (em * 0.045).max(0.75);

    let width_pt = (list.width * em + 2.0 * padding) as f32;
    let height_pt = ((list.height + list.depth) * em + 2.0 * padding) as f32;
    if !width_pt.is_finite() || !height_pt.is_finite() || width_pt <= 0.0 || height_pt <= 0.0 {
        return Err(MathError::Layout(
            "formula produced zero or non-finite bounding box".to_owned(),
        ));
    }

    let svg_opts = SvgOptions {
        font_size: em,
        padding,
        stroke_width,
        embed_glyphs: true,
        font_dir: String::new(),
    };

    let mut svg = render_to_svg_with_color_syntax(&list, &svg_opts, SvgColorSyntax::Rgb);
    svg = normalise_svg_root_units(&svg);

    if matches!(resolved_color, ResolvedColor::CurrentColor) {
        svg = svg.replace("rgb(0,0,0)", "currentColor");
    }

    let data_uri = format!(
        "data:image/svg+xml;base64,{}",
        BASE64_STANDARD.encode(svg.as_bytes())
    );

    Ok(RenderedMath {
        svg,
        data_uri,
        width_pt,
        height_pt,
    })
}

// ratex-svg emits `width="...pt" height="...pt"`, which CSS/resvg scales by 96/72.
// Stripping the `pt` unit on the root <svg> aligns user units 1:1 with nsh logical points.
fn normalise_svg_root_units(svg: &str) -> String {
    let Some(tag_end) = svg.find('>') else {
        return svg.to_owned();
    };
    let (open_tag, rest) = svg.split_at(tag_end);
    let normalised_tag = open_tag.replace("pt\"", "\"");
    let mut out = String::with_capacity(normalised_tag.len() + rest.len());
    out.push_str(&normalised_tag);
    out.push_str(rest);
    out
}

fn resolve_font_size(display: bool, font_size_pt: Option<f32>) -> Result<f32, MathError> {
    let size = font_size_pt.unwrap_or(if display {
        DEFAULT_DISPLAY_FONT_SIZE_PT
    } else {
        DEFAULT_INLINE_FONT_SIZE_PT
    });
    if !size.is_finite() || !(MIN_FONT_SIZE_PT..=MAX_FONT_SIZE_PT).contains(&size) {
        return Err(MathError::InvalidFontSize(format!(
            "expected finite value in {MIN_FONT_SIZE_PT}..={MAX_FONT_SIZE_PT}, got {size}"
        )));
    }
    Ok(size)
}

fn resolve_color(raw: Option<&str>) -> Result<ResolvedColor, MathError> {
    let Some(raw) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(ResolvedColor::Rgba(rgba_bits(0.0, 0.0, 0.0, 1.0)));
    };

    if raw.eq_ignore_ascii_case("currentcolor") {
        return Ok(ResolvedColor::CurrentColor);
    }

    if let Some(hex) = raw.strip_prefix('#') {
        return parse_hex_color(hex);
    }

    let lower = raw.to_ascii_lowercase();
    if let Some(inner) = lower.strip_prefix("rgb(").and_then(|s| s.strip_suffix(')')) {
        return parse_rgb_func(inner, false);
    }
    if let Some(inner) = lower
        .strip_prefix("rgba(")
        .and_then(|s| s.strip_suffix(')'))
    {
        return parse_rgb_func(inner, true);
    }

    let named = match lower.as_str() {
        "black" => Some((0.0, 0.0, 0.0, 1.0)),
        "white" => Some((1.0, 1.0, 1.0, 1.0)),
        "transparent" => Some((0.0, 0.0, 0.0, 0.0)),
        "red" => Some((1.0, 0.0, 0.0, 1.0)),
        "green" => Some((0.0, 128.0 / 255.0, 0.0, 1.0)),
        "blue" => Some((0.0, 0.0, 1.0, 1.0)),
        "gray" | "grey" => Some((128.0 / 255.0, 128.0 / 255.0, 128.0 / 255.0, 1.0)),
        _ => None,
    };

    named
        .map(|(r, g, b, a)| ResolvedColor::Rgba(rgba_bits(r, g, b, a)))
        .ok_or_else(|| MathError::InvalidColor(format!("unsupported colour `{raw}`")))
}

fn parse_hex_color(hex: &str) -> Result<ResolvedColor, MathError> {
    let bytes = hex.as_bytes();
    let nibble = |b: u8| -> Result<u8, MathError> {
        match b {
            b'0'..=b'9' => Ok(b - b'0'),
            b'a'..=b'f' => Ok(b - b'a' + 10),
            b'A'..=b'F' => Ok(b - b'A' + 10),
            _ => Err(MathError::InvalidColor(format!(
                "invalid hex digit in `#{hex}`"
            ))),
        }
    };
    let pair = |hi: u8, lo: u8| -> Result<f32, MathError> {
        let v = (nibble(hi)? << 4) | nibble(lo)?;
        Ok(f32::from(v) / 255.0)
    };
    let dup = |b: u8| -> Result<f32, MathError> {
        let n = nibble(b)?;
        Ok(f32::from((n << 4) | n) / 255.0)
    };

    let (r, g, b, a) = match bytes.len() {
        3 => (dup(bytes[0])?, dup(bytes[1])?, dup(bytes[2])?, 1.0),
        4 => (
            dup(bytes[0])?,
            dup(bytes[1])?,
            dup(bytes[2])?,
            dup(bytes[3])?,
        ),
        6 => (
            pair(bytes[0], bytes[1])?,
            pair(bytes[2], bytes[3])?,
            pair(bytes[4], bytes[5])?,
            1.0,
        ),
        8 => (
            pair(bytes[0], bytes[1])?,
            pair(bytes[2], bytes[3])?,
            pair(bytes[4], bytes[5])?,
            pair(bytes[6], bytes[7])?,
        ),
        _ => {
            return Err(MathError::InvalidColor(format!(
                "expected 3, 4, 6 or 8 hex digits in `#{hex}`"
            )));
        }
    };

    Ok(ResolvedColor::Rgba(rgba_bits(r, g, b, a)))
}

fn parse_rgb_func(inner: &str, expect_alpha: bool) -> Result<ResolvedColor, MathError> {
    let parts: Vec<&str> = inner.split(',').map(str::trim).collect();
    let expected = if expect_alpha { 4 } else { 3 };
    if parts.len() != expected {
        return Err(MathError::InvalidColor(format!(
            "expected {expected} comma-separated channels in rgb/rgba"
        )));
    }

    let parse_channel = |s: &str| -> Result<f32, MathError> {
        let v: f32 = s
            .parse()
            .map_err(|_| MathError::InvalidColor(format!("invalid channel `{s}`")))?;
        if !v.is_finite() || !(0.0..=255.0).contains(&v) {
            return Err(MathError::InvalidColor(format!(
                "channel `{s}` out of 0..=255 range"
            )));
        }
        Ok(v / 255.0)
    };

    let r = parse_channel(parts[0])?;
    let g = parse_channel(parts[1])?;
    let b = parse_channel(parts[2])?;
    let a = if expect_alpha {
        let raw_a: f32 = parts[3]
            .parse()
            .map_err(|_| MathError::InvalidColor(format!("invalid alpha `{}`", parts[3])))?;
        if !raw_a.is_finite() || !(0.0..=1.0).contains(&raw_a) {
            return Err(MathError::InvalidColor(format!(
                "alpha `{}` out of 0..=1 range",
                parts[3]
            )));
        }
        raw_a
    } else {
        1.0
    };

    Ok(ResolvedColor::Rgba(rgba_bits(r, g, b, a)))
}

fn rgba_bits(r: f32, g: f32, b: f32, a: f32) -> [u32; 4] {
    [r.to_bits(), g.to_bits(), b.to_bits(), a.to_bits()]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dummy_rendered(label: &str) -> RenderedMath {
        RenderedMath {
            svg: format!("<svg>{label}</svg>"),
            data_uri: format!("data:image/svg+xml;base64,{label}"),
            width_pt: 10.0,
            height_pt: 10.0,
        }
    }

    fn key(tex: &str) -> CacheKey {
        CacheKey {
            tex: tex.to_owned(),
            display: false,
            color: ResolvedColor::Rgba(rgba_bits(0.0, 0.0, 0.0, 1.0)),
            font_size_bits: 15.0_f32.to_bits(),
        }
    }

    #[test]
    fn lru_cache_evicts_least_recently_used_entry() {
        let mut cache = MathCache::new(2);
        let k1 = key("a");
        let k2 = key("b");
        let k3 = key("c");

        assert!(cache.get(&k1).is_none());
        cache.insert(k1.clone(), dummy_rendered("a"));
        cache.insert(k2.clone(), dummy_rendered("b"));

        // Touch k1 so k2 becomes least recently used.
        assert_eq!(cache.get(&k1), Some(dummy_rendered("a")));
        cache.insert(k3.clone(), dummy_rendered("c"));

        assert!(cache.get(&k2).is_none());
        assert_eq!(cache.get(&k1), Some(dummy_rendered("a")));
        assert_eq!(cache.get(&k3), Some(dummy_rendered("c")));
        assert_eq!(cache.stats().entries, 2);
        assert_eq!(cache.stats().hits, 3);
        assert_eq!(cache.stats().misses, 2);
    }
}
