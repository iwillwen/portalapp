use super::*;
use anyhow::Context as _;
use std::{fs, path::Path};

fn preferences() -> Result<PathBuf> {
    Ok(dirs::data_local_dir()
        .context("data")?
        .join("Portal/receive.json"))
}

fn mode_path() -> Result<PathBuf> {
    Ok(preferences()?.with_file_name("lan-only.json"))
}
pub(super) fn load_mode() -> Result<bool> {
    match fs::read(mode_path()?) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}

fn persist(file: &Path, value: &impl serde::Serialize) -> Result<()> {
    let parent = file.parent().context("data")?;
    fs::create_dir_all(parent)?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    serde_json::to_writer(&mut tmp, value)?;
    tmp.persist(file)?;
    Ok(())
}

fn default_dir() -> Result<PathBuf> {
    dirs::download_dir()
        .or_else(|| dirs::home_dir().map(|p| p.join("Downloads")))
        .context("downloads")
}

fn configured(file: &Path) -> Option<PathBuf> {
    let path: PathBuf = serde_json::from_slice(&fs::read(file).ok()?).ok()?;
    path.is_absolute().then_some(path)
}

pub(super) fn load() -> Result<PathBuf> {
    if let Some(path) = preferences().ok().and_then(|file| configured(&file)) {
        return Ok(path);
    }
    let dir = default_dir()?;
    // If creation fails the settings panel still needs to be reachable.
    let _ = fs::create_dir_all(&dir);
    Ok(dir)
}

fn store(file: &Path, selected: Option<PathBuf>) -> Result<PathBuf> {
    let dir = match selected.as_ref() {
        Some(path) => path.to_owned(),
        None => {
            let dir = default_dir()?;
            fs::create_dir_all(&dir)?;
            dir
        }
    };
    anyhow::ensure!(dir.is_absolute() && dir.is_dir());
    tempfile::NamedTempFile::new_in(&dir)?.close()?;
    persist(file, &selected)?;
    Ok(dir)
}

impl Desk {
    fn change_dir(&mut self, selected: Option<PathBuf>, cx: &mut Context<Self>) {
        match preferences().and_then(|file| store(&file, selected)) {
            Ok(dir) => {
                self.station.set_download_dir(dir);
                self.note.clear();
            }
            Err(_) => self.note = tr("无法保存，请检查接收目录和磁盘空间").into(),
        }
        cx.notify()
    }

    pub(super) fn lan_mode_switch(&self, cx: &mut Context<Self>) -> AnyElement {
        h_flex()
            .gap_2()
            .child(caption(tr("纯局域网模式")))
            .child(
                gpui_kit::component::switch::Switch::new("lan-only")
                    .accessibility_label(tr("纯局域网模式"))
                    .checked(self.station.lan_only())
                    .disabled(self.snapshot["phase"] != "idle")
                    .on_change(cx.listener(|this, enabled: &bool, _, cx| {
                        if this.station.view()["phase"] != "idle" {
                            return;
                        }
                        match mode_path().and_then(|file| persist(&file, enabled)) {
                            Ok(()) => {
                                this.station.set_lan_only(*enabled);
                                this.invite = None;
                                this.qr = None;
                                this.note.clear();
                            }
                            Err(_) => this.note = tr("无法保存设置").into(),
                        }
                        cx.notify();
                    })),
            )
            .when(self.station.lan_only(), |row| {
                row.child(
                    Button::new("lan-settings")
                        .ghost()
                        .icon(Icon::new(AssetIcon::Settings))
                        .accessibility_label(tr("局域网 IP 地址"))
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.settings = true;
                            this.note.clear();
                            cx.notify();
                        })),
                )
            })
            .into_any_element()
    }

    pub(super) fn settings_panel(&self, cx: &mut Context<Self>) -> AnyElement {
        let dir = self.station.download_dir().unwrap_or_default();
        let privacy = match language::current() {
            1 => include_str!("../../../web/src/i18n/privacy-zh-CN.txt"),
            2 => include_str!("../../../web/src/i18n/privacy-zh-TW.txt"),
            _ => include_str!("../../../web/src/i18n/privacy-en.txt"),
        };
        v_flex()
            .flex_1()
            .bg(rgb(0xffffff))
            .rounded_2xl()
            .p_6()
            .gap_3()
            .border_1()
            .border_color(rgb(0xd8e5ec))
            .child(
                h_flex()
                    .justify_between()
                    .child(
                        h_flex()
                            .gap_3()
                            .child(title(tr("设置")))
                            .child(caption(concat!("Portal v", env!("CARGO_PKG_VERSION"))))
                            .child(self.update_button(cx)),
                    )
                    .child(
                        Button::new("back")
                            .ghost()
                            .label(tr("关闭"))
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.settings = false;
                                this.note.clear();
                                cx.notify();
                            })),
                    ),
            )
            .when(self.station.lan_only() || self.addresses.len() > 1, |panel| {
                panel.child(self.lan_picker(cx))
            })
            .child(
                v_flex()
                    .border_t_1()
                    .border_color(rgb(0xd8e5ec))
                    .pt_3()
                    .gap_2()
                    .child(
                        div()
                            .text_lg()
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(tr("接收文件夹")),
                    )
                    .child(caption(tr(
                        "新接收的文件会自动保存到这里。断开连接后仍会保留。",
                    ))),
            )
            .child(
                h_flex()
                    .gap_3()
                    .rounded_lg()
                    .bg(rgb(0xf2f9fc))
                    .p_4()
                    .child(
                        div()
                            .text_color(rgb(0x0075bb))
                            .child(Icon::new(AssetIcon::FolderOpen)),
                    )
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .id("download-path")
                            .truncate()
                            .tooltip({
                                let path = dir.display().to_string();
                                move |w, cx| {
                                    gpui_kit::component::tooltip::Tooltip::new(path.clone())
                                        .build(w, cx)
                                }
                            })
                            .child(dir.display().to_string()),
                    ),
            )
            .child(
                h_flex()
                    .gap_3()
                    .child(
                        Button::new("change")
                            .primary()
                            .label(tr("更改文件夹"))
                            .on_click(cx.listener(|_, _, w, cx| {
                                let prompt = cx.prompt_for_paths(PathPromptOptions {
                                    files: false,
                                    directories: true,
                                    multiple: false,
                                    prompt: None,
                                });
                                cx.spawn_in(w, async move |view, cx| {
                                    if let Ok(Ok(Some(paths))) = prompt.await
                                        && let Some(path) = paths.into_iter().next()
                                    {
                                        let _ = view.update_in(cx, |this, _, cx| {
                                            this.change_dir(Some(path), cx)
                                        });
                                    }
                                })
                                .detach();
                            })),
                    )
                    .child(
                        Button::new("reset")
                            .outline()
                            .label(tr("恢复默认"))
                            .on_click(cx.listener(|this, _, _, cx| this.change_dir(None, cx))),
                    ),
            )
            .child(
                v_flex()
                    .id("privacy")
                    .min_h_0()
                    .flex_1()
                    .overflow_y_scroll()
                    .gap_2()
                    .children(privacy.lines().filter(|s| !s.is_empty()).map(|line| {
                        div().text_sm().text_color(rgb(0x304b5f)).child(line)
                    })),
            )
            .into_any_element()
    }
}

#[cfg(test)]
mod tests {
    use super::{Update, compare_version};
    #[test]
    fn desktop_update_versions() {
        assert!(matches!(
            compare_version(env!("CARGO_PKG_VERSION")),
            Ok(Update::Current)
        ));
        assert!(matches!(compare_version("0.0.1"), Ok(Update::Current)));
        assert!(matches!(
            compare_version("999.10.0"),
            Ok(Update::Available(_))
        ));
        assert!(compare_version("<html>").is_err());
    }

    use super::{Result, configured, fs, store};
    #[test]
    fn directory_preference_is_persistent() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let file = tmp.path().join("Portal/receive.json");
        let dir = tmp.path().join("接收");
        fs::create_dir(&dir)?;
        assert_eq!(store(&file, Some(dir.clone()))?, dir);
        assert_eq!(configured(&file), Some(dir.clone()));
        assert!(store(&file, Some(dir.join("missing"))).is_err());
        assert_eq!(configured(&file), Some(dir));
        fs::write(&file, b"null")?;
        assert!(configured(&file).is_none());
        Ok(())
    }
}

pub(super) struct Updater(pub tokio::runtime::Handle);
impl Global for Updater {}

pub(super) enum Update {
    Idle,
    Checking,
    Current,
    Failed,
    Available(semver::Version),
}

const SITE: &str = include_str!("../../../web/config/public-base.txt");

async fn check_version() -> Result<Update> {
    let version = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()?
        .get(format!("{}desktop-version.txt", SITE.trim()))
        .send()
        .await?
        .error_for_status()?
        .text()
        .await?;
    compare_version(version.trim())
}

fn compare_version(version: &str) -> Result<Update> {
    let latest = semver::Version::parse(version)?;
    Ok(
        if latest
            .cmp_precedence(&semver::Version::parse(env!("CARGO_PKG_VERSION"))?)
            .is_gt()
        {
            Update::Available(latest)
        } else {
            Update::Current
        },
    )
}

impl Desk {
    fn update_button(&self, cx: &mut Context<Self>) -> Button {
        let label = match &self.update {
            Update::Idle => tr("检查更新").to_owned(),
            Update::Checking => tr("检查中…").to_owned(),
            Update::Current => tr("已是最新版本").to_owned(),
            Update::Failed => tr("检查失败，重试").to_owned(),
            Update::Available(v) => format!("{} v{v}", tr("下载新版")),
        };
        Button::new("check-update")
            .outline()
            .label(label)
            .disabled(matches!(self.update, Update::Checking))
            .on_click(cx.listener(|this, _, _, cx| {
                if matches!(this.update, Update::Available(_)) {
                    cx.open_url(&format!("{}download", SITE.trim()));
                    return;
                }
                if matches!(this.update, Update::Checking) {
                    return;
                }
                this.update = Update::Checking;
                cx.notify();
                let task = cx.global::<Updater>().0.spawn(check_version());
                cx.spawn(async move |view, cx| {
                    let status = task
                        .await
                        .ok()
                        .and_then(Result::ok)
                        .unwrap_or(Update::Failed);
                    let _ = view.update(cx, |this, cx| {
                        this.update = status;
                        cx.notify();
                    });
                })
                .detach();
            }))
    }
}
