// Single-instance handoff. Publish only complete manifests to a private directory.
// Consumers still have to select a peer and confirm in the visible window.
use anyhow::{Result, ensure};
use std::{
    fs,
    path::{Path, PathBuf},
};

pub(super) fn publish(dir: &Path, files: &[PathBuf]) -> Result<()> {
    ensure!(
        !files.is_empty() && files.len() <= 500,
        "Select 1–500 files"
    );
    ensure!(
        files.iter().all(|p| p.is_absolute() && p.is_file()),
        "Invalid file"
    );
    fs::create_dir_all(dir)?;
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer(temp.as_file_mut(), files)?;
    temp.persist_noclobber(dir.join(format!("{}.json", portal::random_id())))?;
    Ok(())
}

pub(super) fn drain(dir: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return files;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|x| x.to_str()) != Some("json")
            || !entry.file_type().is_ok_and(|t| t.is_file())
        {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if meta.len() <= 2_000_000
            && meta
                .modified()
                .and_then(|v| v.elapsed().map_err(std::io::Error::other))
                .is_ok_and(|d| d.as_secs() < 300)
            && let Ok(bytes) = fs::read(&path)
            && let Ok(batch) = serde_json::from_slice::<Vec<PathBuf>>(&bytes)
        {
            files.extend(batch.into_iter().filter(|p| p.is_absolute() && p.is_file()));
        }
        let _ = fs::remove_file(path);
    }
    files
}
#[test]
fn once_only() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let dir = temp.path().join("inbox");
    let file = temp.path().join("文件 with spaces.txt");
    fs::write(&file, "Portal")?;
    publish(&dir, std::slice::from_ref(&file))?;
    assert_eq!(drain(&dir), vec![file]);
    assert!(drain(&dir).is_empty());
    assert!(publish(&dir, &[dir.clone()]).is_err());
    Ok(())
}
