use super::*;

// Keep incomplete files in the destination directory so completion never
// needs to copy a large file across volumes. Do not expose local paths on RTC.
pub(super) fn publish(mut temp: tempfile::TempPath, name: &str) -> Result<PathBuf> {
    let clean = files::safe(name);
    let name = clean.trim_start_matches('.');
    let name = if name.is_empty() { "file" } else { name };
    let original = Path::new(name);
    let stem = original.file_stem().unwrap().to_string_lossy();
    let suffix = &name[stem.len()..];
    for n in 0..10000 {
        let filename = if n == 0 {
            name.to_owned()
        } else {
            format!("{stem} ({n}){suffix}")
        };
        let path = temp.with_file_name(filename);
        match temp.persist_noclobber(&path) {
            Ok(()) => return Ok(path),
            Err(err) if err.error.kind() == std::io::ErrorKind::AlreadyExists => temp = err.path,
            Err(err) => return Err(err.error.into()),
        }
    }
    anyhow::bail!("Too many duplicate names")
}

impl Station {
    pub fn set_download_dir(&self, path: PathBuf) {
        self.lock().downloads = Some(path);
    }

    pub fn download_dir(&self) -> Option<PathBuf> {
        self.lock().downloads.clone()
    }

    pub fn saved_path(&self, id: &str, file: &str) -> Option<PathBuf> {
        let mut st = self.lock();
        let s = st.ready(id).ok()?;
        if let Some(item) = s
            .files
            .iter()
            .find(|i| i.source == Source::Phone && i.id == file)
        {
            return Some(item.path.clone());
        }
        #[cfg(feature = "desktop")]
        if let Some(link) = &s.desktop {
            return link.saved.get(file).cloned();
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::super::files::Upload;
    use super::*;

    #[cfg(feature = "desktop")]
    #[tokio::test]
    async fn text_round_trip_and_revoke() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let d = Station::new(Config {
            hostname: "Test".into(),
            cache: tmp.path().join("cache"),
            base: url::Url::parse("https://example.org/")?,
        })?;
        let id = d.begin()?;
        d.approve(&id);
        let value = "你好 🌍\n  <b>abc</b>";
        assert!(d.share_text(&id, "中".repeat(1366)).is_err());
        d.share_text(&id, value.into())?;
        let first = &d.view()["files"][0];
        assert_eq!(first["text"], value);
        let path = d.lock().session.as_ref().unwrap().files[0].path.clone();
        assert_eq!(fs::read_to_string(&path)?, value);
        d.revoke(&id, first["id"].as_str().unwrap())?;
        assert!(!path.exists());
        for snippet in [false, true] {
            let mut upload = Upload::start(&d, &id, "Portal-1.txt", value.len() as u64)?;
            if snippet {
                upload.mark_text();
            }
            upload.push(&value.as_bytes()[..1]).await?;
            upload.push(&value.as_bytes()[1..]).await?;
            upload.finish().await?;
        }
        let view = d.view();
        assert!(view["files"][0]["text"].is_null());
        assert_eq!(view["files"][1]["text"], value);
        d.end(&id);
        assert!(!d.view().to_string().contains("你好"));
        Ok(())
    }

    #[tokio::test]
    async fn received_files_survive_disconnect() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let d = Station::new(Config {
            hostname: "Test".into(),
            cache: tmp.path().join("cache"),
            base: url::Url::parse("https://example.org/")?,
        })?;
        let id = d.begin()?;
        d.approve(&id);
        let dir = tmp.path().join("下载");
        fs::create_dir(&dir)?;
        d.set_download_dir(dir.clone());
        fs::write(dir.join("a.txt"), "original")?;
        let mut u = Upload::start(&d, &id, "a.txt", 3)?;
        u.push(b"new").await?;
        d.set_download_dir(tmp.path().into());
        u.finish().await?;
        let view = d.view();
        assert!(!view.to_string().contains(&dir.display().to_string()));
        let file = view["files"][0]["id"].as_str().unwrap();
        assert_eq!(d.saved_path(&id, file), Some(dir.join("a (1).txt")));
        Upload::start(&d, &id, "../bad.txt", 0)?.finish().await?;
        let mut partial = Upload::start(&d, &id, "partial", 5)?;
        partial.push(b"a").await?;
        assert!(partial.finish().await.is_err());
        d.set_download_dir(dir.join("missing"));
        assert!(Upload::start(&d, &id, "failure", 0).is_err());
        d.end(&id);
        assert_eq!(fs::read(dir.join("a.txt"))?, b"original");
        assert_eq!(fs::read(dir.join("a (1).txt"))?, b"new");
        assert!(tmp.path().join("_bad.txt").is_file());
        assert!(!tmp.path().join("partial").exists());
        assert_eq!(fs::read_dir(tmp.path())?.count(), 3);
        Ok(())
    }
}
