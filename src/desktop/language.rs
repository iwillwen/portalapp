use std::{
    collections::HashMap,
    sync::{
        LazyLock,
        atomic::{AtomicUsize, Ordering},
    },
};

const CODES: [&str; 5] = ["zh-CN", "zh-TW", "en", "ja", "ko"];
pub const NAMES: [&str; 5] = ["简中", "繁中", "EN", "日本語", "한국어"];
type Catalog = HashMap<&'static str, [&'static str; 4]>;
static TEXT: LazyLock<Catalog> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../ui/locales.json")).unwrap());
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
            1
        }
        Some("zh") => 0,
        Some("ja") => 3,
        Some("ko") => 4,
        _ => 2,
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
pub fn next() {
    let new = (current() + 1) % CODES.len();
    CURRENT.store(new, Ordering::Relaxed);
    if let Some(p) = path() {
        let _ = std::fs::write(p, CODES[new]);
    }
}
pub fn tr(text: &str) -> &str {
    match current() {
        0 => text,
        i => TEXT.get(text).map_or(text, |row| row[i - 1]),
    }
}
#[test]
fn locale_variants() {
    assert_eq!(index("zh-Hant-HK"), 1);
    assert_eq!(index("zh_CN"), 0);
    assert_eq!(index("ja-JP"), 3);
    assert_eq!(index("ko"), 4);
    assert_eq!(index("de-DE"), 2);
    assert_eq!(TEXT["共享文件夹"][1], "Shared folder");
}
