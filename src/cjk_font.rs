use std::cmp::Reverse;
use std::path::Path;
use std::sync::Once;

use ab_glyph::{Font, FontRef};
use fontdb::{Database, FaceInfo, Language, Source, Style};

pub const UNICODE_FONT_ENV: &str = "RATEX_UNICODE_FONT";

const PROBE_CHARS: [char; 5] = ['中', '国', '的', '数', '学'];

// Earlier entries win; matched case-insensitively as substrings of any family name.
const PREFERRED_FAMILIES: [&str; 9] = [
    "noto sans cjk",
    "source han sans",
    "harmonyos sans sc",
    "pingfang",
    "microsoft yahei",
    "hiragino sans",
    "hiragino kaku gothic",
    "wenquanyi",
    "sarasa",
];

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct CandidateRank {
    simplified_chinese: bool,
    upright: bool,
    // Variable CJK collections often report a Thin/ExtraLight default instance, which is what
    // ab_glyph outlines, so near-Regular static faces must outrank family preference.
    near_regular: bool,
    family: Reverse<usize>,
    weight_distance: Reverse<u16>,
    proportional: bool,
    first_face: bool,
}

struct Candidate<'a> {
    face: &'a FaceInfo,
    path: &'a Path,
    rank: CandidateRank,
}

/// Points `ratex-unicode-font` at an outlineable system CJK face unless the user already chose one.
pub fn ensure_unicode_font_env() {
    static INIT: Once = Once::new();
    INIT.call_once(|| {
        let existing = std::env::var(UNICODE_FONT_ENV).ok();
        if let Some(spec) = unicode_font_spec_to_set(existing.as_deref(), discover_cjk_font_spec) {
            // SAFETY: ratex-unicode-font 0.1.16 only reads its override from this env var and
            // offers no setter API. This runs once, at host start-up or before the first
            // typeset, ahead of the crate's OnceLock font discovery.
            unsafe { std::env::set_var(UNICODE_FONT_ENV, spec) };
        }
    });
}

fn unicode_font_spec_to_set(
    existing: Option<&str>,
    discover: impl FnOnce() -> Option<String>,
) -> Option<String> {
    match existing {
        Some(spec) if !spec.trim().is_empty() => None,
        _ => discover(),
    }
}

/// Finds the best system face that outlines common Simplified Chinese glyphs, formatted as a
/// `RATEX_UNICODE_FONT` spec (`path` or `path#index`).
pub fn discover_cjk_font_spec() -> Option<String> {
    let mut db = Database::new();
    db.load_system_fonts();

    let mut candidates: Vec<Candidate<'_>> = db
        .faces()
        .filter_map(|face| {
            let path = match &face.source {
                Source::File(path) | Source::SharedFile(path, _) => path.as_path(),
                Source::Binary(_) => return None,
            };
            Some(Candidate {
                face,
                path,
                rank: rank_face(face),
            })
        })
        .collect();

    // Deterministic order: best rank first, then path and face index as tie-breakers.
    candidates.sort_by(|a, b| {
        b.rank
            .cmp(&a.rank)
            .then_with(|| a.path.cmp(b.path))
            .then_with(|| a.face.index.cmp(&b.face.index))
    });

    // Coverage is checked lazily in rank order so only a handful of font files are parsed.
    candidates
        .into_iter()
        .find(|candidate| {
            db.with_face_data(candidate.face.id, covers_cjk)
                .unwrap_or(false)
        })
        .and_then(|candidate| format_font_spec(candidate.path, candidate.face.index))
}

fn rank_face(face: &FaceInfo) -> CandidateRank {
    let simplified_chinese = face.families.iter().any(|(_, language)| {
        matches!(
            language,
            Language::Chinese_PeoplesRepublicOfChina | Language::Chinese_Singapore
        )
    });
    let monospaced = face.monospaced
        || face
            .families
            .iter()
            .any(|(name, _)| name.to_lowercase().contains("mono"));
    let family = face
        .families
        .iter()
        .filter_map(|(name, _)| {
            let lower = name.to_lowercase();
            PREFERRED_FAMILIES
                .iter()
                .position(|preferred| lower.contains(preferred))
        })
        .min()
        .unwrap_or(PREFERRED_FAMILIES.len());

    CandidateRank {
        simplified_chinese,
        upright: face.style == Style::Normal,
        near_regular: (350..=500).contains(&face.weight.0),
        family: Reverse(family),
        weight_distance: Reverse(face.weight.0.abs_diff(400)),
        proportional: !monospaced,
        first_face: face.index == 0,
    }
}

fn covers_cjk(data: &[u8], index: u32) -> bool {
    let Ok(font) = FontRef::try_from_slice_and_index(data, index) else {
        return false;
    };
    let covers_all = PROBE_CHARS.iter().all(|&ch| font.glyph_id(ch).0 != 0);
    covers_all
        && font
            .outline(font.glyph_id(PROBE_CHARS[0]))
            .is_some_and(|outline| !outline.curves.is_empty())
}

fn format_font_spec(path: &Path, index: u32) -> Option<String> {
    let path = path.to_str()?;
    // load_font_spec splits on the last '#', so a bare path containing one needs an explicit index.
    if index == 0 && !path.contains('#') {
        Some(path.to_owned())
    } else {
        Some(format!("{path}#{index}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn respects_existing_unicode_font_override() {
        let discover_called = std::cell::Cell::new(false);
        let discover = || {
            discover_called.set(true);
            Some("/fonts/discovered.ttf".to_owned())
        };
        assert_eq!(
            unicode_font_spec_to_set(Some("/fonts/user.ttc#2"), discover),
            None
        );
        assert!(!discover_called.get());

        assert_eq!(
            unicode_font_spec_to_set(None, || Some("/fonts/a.ttf".to_owned())),
            Some("/fonts/a.ttf".to_owned())
        );
        assert_eq!(
            unicode_font_spec_to_set(Some("  "), || Some("/fonts/a.ttf".to_owned())),
            Some("/fonts/a.ttf".to_owned())
        );
        assert_eq!(unicode_font_spec_to_set(None, || None), None);
    }

    #[test]
    fn formats_specs_for_ratex_parser() {
        assert_eq!(
            format_font_spec(Path::new("/f/a.ttf"), 0).as_deref(),
            Some("/f/a.ttf")
        );
        assert_eq!(
            format_font_spec(Path::new("/f/a.ttc"), 2).as_deref(),
            Some("/f/a.ttc#2")
        );
        assert_eq!(
            format_font_spec(Path::new("/f/#odd.ttf"), 0).as_deref(),
            Some("/f/#odd.ttf#0")
        );
    }

    #[test]
    fn discovers_outlineable_cjk_font_on_host() {
        let Some(spec) = discover_cjk_font_spec() else {
            eprintln!("no outlineable CJK font installed; skipping host discovery assertions");
            return;
        };
        let (path, index) = match spec.rsplit_once('#') {
            Some((path, index)) => (path, index.parse::<u32>().expect("numeric face index")),
            None => (spec.as_str(), 0),
        };
        let bytes = std::fs::read(path).unwrap_or_else(|err| panic!("read {path}: {err}"));
        assert!(covers_cjk(&bytes, index), "{spec} must outline CJK probes");
    }
}
