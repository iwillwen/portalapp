use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use std::{
    env, fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Identity {
    pub hostname: String,
    #[serde(default = "default_base", rename = "publicBase")]
    pub public_base: String,
}

fn default_base() -> String {
    include_str!("../../../web/config/public-base.txt")
        .trim()
        .into()
}

pub(super) fn base_url(value: &str) -> Result<url::Url> {
    let mut base = url::Url::parse(value).context("publicBase 需要完整的 HTTPS 地址")?;
    ensure!(
        base.scheme() == "https"
            && base.username().is_empty()
            && base.password().is_none()
            && base.query().is_none()
            && base.fragment().is_none()
            && base.as_str().len() <= 512,
        "publicBase 需要 HTTPS 根地址，不能带登录信息、查询参数或片段"
    );
    if !base.path().ends_with('/') {
        base.path_segments_mut().unwrap().push("");
    }
    Ok(base)
}

fn validate(hostname: &str) -> Result<()> {
    ensure!(
        portal::valid_hostname(hostname),
        "hostname 仅限 1–63 位英文字母、数字或中间的连字符"
    );
    Ok(())
}

fn system_name() -> String {
    let raw = gethostname::gethostname();
    let name = raw.to_string_lossy();
    let label = name
        .split('.')
        .next()
        .unwrap_or("")
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .take(63)
        .collect::<String>();
    let label = label.trim_matches('-');
    if label.is_empty() {
        format!("Portal-{}", &portal::random_id()[..8])
    } else {
        label.to_owned()
    }
}

fn read_identity(path: &Path) -> Result<Identity> {
    let json = fs::read_to_string(path)?;
    let identity: Identity = serde_json::from_str(json.trim_start_matches('\u{feff}'))
        .context("请使用 JSON 格式，例如 {\"hostname\": \"C01\"}")?;
    validate(&identity.hostname)?;
    base_url(&identity.public_base)?;
    Ok(identity)
}

fn read_or_create(path: &Path, default_hostname: &str) -> Result<Identity> {
    let directory = path.parent().context("找不到设备配置目录")?;
    fs::create_dir_all(directory)?;
    if !path.try_exists()? {
        // Publish the complete file without replacing an existing operator edit.
        let mut tmp = tempfile::NamedTempFile::new_in(directory)?;
        // Keep the built-in URL upgradable. Only an explicit publicBase pins the site.
        serde_json::to_writer_pretty(&mut tmp, &serde_json::json!({"hostname": default_hostname}))?;
        writeln!(tmp)?;
        if let Err(e) = tmp.persist_noclobber(path)
            && e.error.kind() != ErrorKind::AlreadyExists
        {
            return Err(e.error.into());
        }
    }
    read_identity(path)
}

fn load_file(data: &Path, profile: Option<&str>) -> Result<(Identity, PathBuf)> {
    let (path, initial) = location(&data.join(env!("CARGO_PKG_NAME")), profile)?;
    let hostname = read_or_create(&path, &initial)
        .with_context(|| format!("请检查设备配置文件 {}", path.display()))?;
    Ok((hostname, path))
}

fn location(root: &Path, profile: Option<&str>) -> Result<(PathBuf, String)> {
    match profile {
        Some(id) => {
            validate(id)?;
            Ok((
                root.join("profiles").join(format!("hostname-{id}.json")),
                id.into(),
            ))
        }
        None => Ok((root.join("config.json"), system_name())),
    }
}

pub(super) fn load() -> Result<(Identity, Option<PathBuf>)> {
    // Explicit IDs from managed launches take precedence and never rewrite user data.
    if let Some(value) = env::var_os("PORTAL_HOSTNAME") {
        let hostname = value
            .into_string()
            .map_err(|_| anyhow::anyhow!("PORTAL_HOSTNAME 无效"))?;
        validate(&hostname).context("PORTAL_HOSTNAME 无效")?;
        return Ok((
            Identity {
                hostname,
                public_base: default_base(),
            },
            None,
        ));
    }
    let root = dirs::data_local_dir().context("找不到用户数据目录")?;
    let profile = env::var("QD_PROFILE").ok();
    let (hostname, path) = load_file(&root, profile.as_deref())?;
    Ok((hostname, Some(path)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn configurable_public_entry() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let path = tmp.path().join("config.json");
        fs::write(&path, r#"{"hostname":"A1"}"#)?;
        assert_eq!(read_identity(&path)?.public_base, default_base());
        fs::write(
            &path,
            r#"{"hostname":"A1","publicBase":"https://store.example.org/drop"}"#,
        )?;
        let id = read_identity(&path)?;
        let url = portal::public_link(&base_url(&id.public_base)?, &id.hostname)?;
        assert_eq!(url.as_str(), "https://store.example.org/drop/s/A1");
        for invalid in [
            "http://example.org/",
            "https://x@y.test/",
            "https://example.org/?x=1",
            "https://example.org/#bad",
        ] {
            assert!(base_url(invalid).is_err());
        }
        Ok(())
    }
    #[test]
    fn keeps_edits_and_separates_instances() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let read = |id| -> Result<String> {
            let (path, initial) = location(tmp.path(), id)?;
            Ok(read_or_create(&path, &initial)?.hostname)
        };
        validate(&read(None)?)?;
        let path = tmp.path().join("config.json");
        let created: serde_json::Value = serde_json::from_slice(&fs::read(&path)?)?;
        assert!(created.get("publicBase").is_none());
        assert_eq!(read_identity(&path)?.public_base, default_base());
        let edited = "\u{feff}{\"hostname\": \"Desk007\"}";
        fs::write(&path, edited)?;
        assert_eq!(read(None)?, "Desk007");
        assert_eq!(read(Some("C01"))?, "C01");
        assert_eq!(read(Some("C02"))?, "C02");
        fs::write(
            tmp.path().join("profiles/hostname-C01.json"),
            r#"{"hostname":"VIP08"}"#,
        )?;
        assert_eq!(read(Some("C01"))?, "VIP08");
        assert_eq!(read(Some("C02"))?, "C02");
        assert_eq!(fs::read_to_string(path)?, edited);
        assert!(read(Some("../bad")).is_err());
        Ok(())
    }
    #[test]
    fn rejects_bad_ids_without_replacing_config() -> Result<()> {
        for value in [
            "",
            " A",
            "A ",
            "A B",
            "A\tB",
            "A_1",
            "-Mac",
            "Mac-",
            "工位",
            "１２",
            "../",
            &"a".repeat(64),
        ] {
            assert!(validate(value).is_err());
        }
        for value in ["7", "Mac", "Studio-Mac", "A012b", "1234567890123456"] {
            validate(value)?;
        }
        let tmp = tempfile::tempdir()?;
        let path = tmp.path().join("config.json");
        for data in ["{", "{}", r#"{"hostname":"a b"}"#, r#"{"hostname":12}"#] {
            fs::write(&path, data)?;
            assert!(read_or_create(&path, "01").is_err());
            assert_eq!(fs::read_to_string(&path)?, data);
        }
        Ok(())
    }
}
