use super::*;
use anyhow::Context as _;
use std::{fs, path::Path};

fn preferences() -> Result<PathBuf> {
    Ok(dirs::data_local_dir()
        .context("data")?
        .join("Portal/receive.json"))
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
    let parent = file.parent().context("data")?;
    fs::create_dir_all(parent)?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    serde_json::to_writer(&mut tmp, &selected)?;
    tmp.persist(file)?;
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

    pub(super) fn settings_panel(&self, cx: &mut Context<Self>) -> AnyElement {
        let dir = self.station.download_dir().unwrap_or_default();
        v_flex()
            .flex_1()
            .bg(rgb(0xffffff))
            .rounded_2xl()
            .p_6()
            .gap_5()
            .border_1()
            .border_color(rgb(0xd8e5ec))
            .child(
                h_flex().justify_between().child(title(tr("设置"))).child(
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
            .child(
                v_flex()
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
            .into_any_element()
    }
}

#[cfg(test)]
mod tests {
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
