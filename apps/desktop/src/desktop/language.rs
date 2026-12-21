use std::{
    collections::HashMap,
    sync::{
        LazyLock,
        atomic::{AtomicUsize, Ordering},
    },
};

const CODES: [&str; 8] = ["en", "zh-CN", "zh-TW", "ja", "ko", "de", "fr", "ru"];
pub const NAMES: [&str; 8] = [
    "English",
    "简体中文",
    "繁體中文",
    "日本語",
    "한국어",
    "Deutsch",
    "Français",
    "Русский",
];
type Catalog = HashMap<&'static str, [&'static str; 7]>;
static TEXT: LazyLock<Catalog> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../web/src/i18n/locales.json")).unwrap()
});
fn path() -> Option<std::path::PathBuf> {
    Some(dirs::data_local_dir()?.join("Portal/language.txt"))
}
fn index(code: &str) -> usize {
    let locale = code.to_ascii_lowercase().replace('_', "-");
    match locale.split('-').next() {
        Some("zh")
            if locale
                .split('-')
                .any(|part| matches!(part, "tw" | "hk" | "mo" | "hant")) =>
        {
            2
        }
        Some("zh") => 1,
        Some("ja") => 3,
        Some("ko") => 4,
        lang => CODES.iter().position(|&c| Some(c) == lang).unwrap_or(0),
    }
}
static CURRENT: LazyLock<AtomicUsize> = LazyLock::new(|| {
    let code = path()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .or_else(sys_locale::get_locale)
        .unwrap_or_default();
    AtomicUsize::new(index(code.trim()))
});
pub fn current() -> usize {
    CURRENT.load(Ordering::Relaxed)
}
pub fn select(new: usize) {
    CURRENT.store(new, Ordering::Relaxed);
    if let Some(p) = path() {
        let _ = std::fs::write(p, CODES[new]);
    }
}
pub fn tr(text: &str) -> &str {
    match current() {
        1 => text,
        0 => TEXT.get(text).map_or(text, |row| row[0]),
        i => TEXT.get(text).map_or(text, |row| row[i - 1]),
    }
}
#[test]
fn locale_variants() {
    assert_eq!(index("zh-Hant-HK"), 2);
    assert_eq!(index("zh_CN"), 1);
    for (i, code) in CODES.iter().enumerate() {
        assert_eq!(index(code), i);
    }
    assert_eq!(index("ja-JP"), 3);
    assert_eq!(index("ko"), 4);
    assert_eq!(index("de-DE"), 5);
    assert_eq!(TEXT["共享文件夹"][0], "Shared folder");
}
