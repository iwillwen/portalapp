mod language;
use language::tr;
extern crate gpui_kit as gpui;
mod identity;
mod inbox;
mod settings;
#[cfg(not(target_os = "linux"))]
mod tray;
#[cfg(target_os = "linux")]
mod tray {
    use super::*;
    #[allow(dead_code)]
    pub enum Command {
        Open,
        Quit,
    }
    pub fn refresh_language(_: &mut App) {}
    pub fn install(_: &str, _: &mut App) -> Result<tokio::sync::mpsc::UnboundedReceiver<Command>> {
        anyhow::bail!("Linux uses the desktop launcher")
    }
}
#[derive(Default)]
struct IncomingFiles(Vec<PathBuf>);
impl Global for IncomingFiles {}
use anyhow::Result;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::{
    component::{
        Disableable, Icon, Theme, ThemeMode,
        button::*,
        h_flex,
        input::{Textarea, TextareaState},
        menu::{DropdownMenu as _, PopupMenuItem},
        v_flex,
    },
    prelude::FluentBuilder,
    *,
};
use portal::{
    env_or,
    station::{Config, Station},
};
use qrcode::{Color, QrCode};
use serde_json::Value;
use std::{env, path::PathBuf, sync::Arc, time::Duration};

gpui_kit::assets::icon_assets!(FolderIcons, [Upload, Unlink, Settings, FolderOpen]);

struct PortalAssets;
impl AssetSource for PortalAssets {
    fn load(&self, path: &str) -> Result<Option<std::borrow::Cow<'static, [u8]>>> {
        match FolderIcons.load(path)? {
            Some(icon) => Ok(Some(icon)),
            None => gpui_kit::assets::Assets.load(path),
        }
    }
    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        let mut icons = gpui_kit::assets::Assets.list(path)?;
        icons.extend(FolderIcons.list(path)?);
        Ok(icons)
    }
}

struct Desk {
    queued: Vec<PathBuf>,
    _paste: Subscription,
    images: Vec<tempfile::NamedTempFile>,
    draft: Option<Entity<TextareaState>>,
    settings: bool,
    update: settings::Update,

    station: Station,
    snapshot: Value,
    status: &'static str,
    note: String,
    invite: Option<String>,
    addresses: Vec<std::net::Ipv4Addr>,
    nearby: Vec<portal::station::Nearby>,
    qr: Option<Arc<QrCode>>,
    transfer: Arc<Image>,
    logo: Arc<Image>,
}
fn caption(text: impl Into<SharedString>) -> Div {
    div().text_sm().text_color(rgb(0x546978)).child(text.into())
}
fn title(text: impl Into<SharedString>) -> Div {
    div()
        .text_size(px(26.))
        .font_weight(FontWeight::BOLD)
        .child(text.into())
}
fn qr_image(qr: Arc<QrCode>) -> impl IntoElement {
    let scale = (220 / (qr.width() + 8)) as f32;
    let edge = scale * (qr.width() + 8) as f32;
    canvas(
        |_, _, _| (),
        move |bounds, _, window, _| {
            for y in 0..qr.width() {
                for x in 0..qr.width() {
                    if qr[(x, y)] == Color::Dark {
                        let p = bounds.origin
                            + point(px((x + 4) as f32 * scale), px((y + 4) as f32 * scale));
                        window.paint_quad(fill(
                            Bounds::new(p, size(px(scale), px(scale))),
                            rgb(0x122332),
                        ));
                    }
                }
            }
        },
    )
    .size(px(edge))
}
fn file_size(bytes: u64) -> String {
    if bytes < 1024 {
        return format!("{bytes} B");
    }
    let mut value = bytes as f64;
    let mut unit = "B";
    for next in ["KB", "MB", "GB", "TB"] {
        if value < 1024. {
            break;
        }
        value /= 1024.;
        unit = next;
    }
    format!("{value:.1} {unit}")
}

fn file_row(name: String, detail: String, action: impl IntoElement) -> Div {
    h_flex()
        .w_full()
        .flex_shrink_0()
        .gap_3()
        .h(px(62.))
        .border_t_1()
        .border_color(rgb(0xe1eaf0))
        .child(
            h_flex()
                .size(px(36.))
                .flex_none()
                .justify_center()
                .rounded_lg()
                .bg(rgb(0xe4f5fc))
                .text_color(rgb(0x0075bb))
                .child(Icon::new(AssetIcon::FileText)),
        )
        .child(
            v_flex()
                .flex_1()
                .min_w_0()
                .child(div().truncate().child(name))
                .child(caption(detail).truncate()),
        )
        .child(action)
}

fn meter(progress: &Value, label: &str) -> Div {
    let bytes = progress["bytes"].as_u64().unwrap_or_default();
    let size = progress["size"].as_u64().unwrap_or_default().max(1);
    let fraction = bytes.min(size) as f64 / size as f64;
    v_flex()
        .w(px(132.))
        .flex_none()
        .gap_1()
        .child(caption(format!("{label} {:.0}%", (fraction * 100.).floor())).text_right())
        .child(
            div()
                .w_full()
                .h(px(6.))
                .rounded_full()
                .bg(rgb(0xe4f5fc))
                .child(
                    div()
                        .w(relative(fraction as f32))
                        .h_full()
                        .rounded_full()
                        .bg(rgb(0x0075bb)),
                ),
        )
}

impl Desk {
    fn new(
        station: Station,
        auto_close: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        window.set_window_title(tr("Portal · 文件互传"));
        let invite = station.invite_url();
        let qr = invite
            .as_ref()
            .and_then(|s| QrCode::new(s).ok())
            .map(Arc::new);
        let snapshot = station.view();
        let status = station.status();
        cx.spawn_in(window, async move |view, cx| {
            loop {
                cx.background_executor()
                    .timer(Duration::from_millis(250))
                    .await;
                if view
                    .update_in(cx, |this, window, cx| {
                        let files = &mut cx.default_global::<IncomingFiles>().0;
                        if !files.is_empty() {
                            this.queued.append(files);
                            cx.notify();
                        }
                        let next = this.station.view();
                        let status = this.station.status();
                        // Only a pairing popup in silent mode closes itself on disconnect.
                        if auto_close
                            && this.queued.is_empty()
                            && next["phase"] == "idle"
                            && this.snapshot["phase"] != "idle"
                        {
                            window.remove_window();
                            return;
                        }
                        let invite = this.station.invite_url();
                        let addresses = this.station.lan_addresses();
                        if addresses != this.addresses {
                            this.addresses = addresses;
                            cx.notify();
                        }
                        let nearby = this.station.nearby();
                        if invite != this.invite || nearby != this.nearby {
                            this.nearby = nearby;
                            this.qr = invite
                                .as_ref()
                                .and_then(|s| QrCode::new(s).ok())
                                .map(Arc::new);
                            this.invite = invite;
                            cx.notify();
                        }
                        if next != this.snapshot || status != this.status {
                            if this.snapshot["phase"] != next["phase"] {
                                this.note.clear();
                                this.settings = false;
                            }
                            if this.snapshot["id"] != next["id"] || next["phase"] != "ready" {
                                this.images.clear();
                                this.draft = None;
                            }
                            this.snapshot = next;
                            this.status = status;
                            cx.notify()
                        }
                    })
                    .is_err()
                {
                    break;
                }
            }
        })
        .detach();
        Self {
            images: Vec::new(),
            _paste: {
                let view = cx.weak_entity();
                let wid = window.window_handle().window_id();
                cx.intercept_keystrokes(move |event, w, cx| {
                    let k = &event.keystroke;
                    let m = k.modifiers;
                    if w.window_handle().window_id() != wid
                        || k.key != "v"
                        || m.alt
                        || m.shift
                        || !(m.platform || m.control)
                    {
                        return;
                    }
                    let _ = view.update(cx, |this, cx| {
                        if this.settings
                            || this.snapshot["phase"] != "ready"
                            || this.draft.is_some()
                        {
                            return;
                        }
                        cx.stop_propagation();
                        if let Err(e) = this.paste(w, cx) {
                            this.note = e.to_string();
                            cx.notify();
                        }
                    });
                })
            },
            draft: None,
            settings: false,
            update: settings::Update::Idle,

            invite,
            addresses: station.lan_addresses(),
            nearby: station.nearby(),
            station,
            queued: std::mem::take(&mut cx.default_global::<IncomingFiles>().0),
            snapshot,
            status,
            note: String::new(),
            qr,
            transfer: Arc::new(Image::from_bytes(
                ImageFormat::Svg,
                include_bytes!("../../web/assets/transfer.svg").to_vec(),
            )),
            logo: Arc::new(Image::from_bytes(
                ImageFormat::Svg,
                include_bytes!("../../web/assets/mark.svg").to_vec(),
            )),
        }
    }
    // AppKit supplies the traffic lights and their tracking areas.
    #[cfg(target_os = "macos")]
    fn window_controls(&self, _: &mut Context<Self>) -> Option<AnyElement> {
        None
    }

    #[cfg(not(target_os = "macos"))]
    fn window_controls(&self, _: &mut Context<Self>) -> Option<AnyElement> {
        let control = |id: &'static str, label: &'static str, icon, hover, active, fg| {
            div()
                .id(id)
                .role(Role::Button)
                .aria_label(label)
                .occlude()
                .flex()
                .items_center()
                .justify_center()
                .w(px(40.))
                .h(px(32.))
                .rounded_md()
                .hover(move |style| style.bg(rgb(hover)).text_color(rgb(fg)))
                .active(move |style| style.bg(rgb(active)).text_color(rgb(fg)))
                .child(Icon::new(icon))
        };
        Some(
            h_flex()
                .ml_3()
                .gap_1()
                .child(
                    control(
                        "minimize",
                        tr("最小化"),
                        gpui_kit::component::IconName::WindowMinimize,
                        0xd3eefb,
                        0xb4e4fc,
                        0x00588e,
                    )
                    .on_click(|_, w, _| w.minimize_window()),
                )
                .child(
                    control(
                        "close",
                        tr("关闭"),
                        gpui_kit::component::IconName::WindowClose,
                        0xd72d43,
                        0xaf162b,
                        0xffffff,
                    )
                    .on_click(|_, w, _| w.remove_window()),
                )
                .into_any_element(),
        )
    }
    fn lan_picker(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let selected = self.addresses.first().copied();
        let panel = v_flex()
            .w_full()
            .h(px(86.))
            .gap_1()
            .px_3()
            .py_2()
            .bg(rgb(0xf2f9fc))
            .rounded_lg()
            .justify_center()
            .child(caption(tr("局域网 IP 地址")));
        let Some(ip) = selected else {
            return panel.child(caption(tr("请检查网络连接")));
        };
        if self.addresses.len() == 1 || self.snapshot["phase"] != "idle" {
            return panel.child(div().child(ip.to_string()));
        }
        panel.child(
            Button::new("lan-address")
                .outline()
                .label(ip.to_string())
                .dropdown_caret(true)
                .dropdown_menu_with_anchor(Anchor::TopLeft, {
                    let desk = cx.weak_entity();
                    let addresses = self.addresses.clone();
                    move |mut menu, _, _| {
                        for &addr in &addresses {
                            let desk = desk.clone();
                            menu = menu.item(
                                PopupMenuItem::new(addr.to_string())
                                    .checked(addr == ip)
                                    .on_click(move |_, _, cx| {
                                        let _ = desk.update(cx, |this, cx| {
                                            if addr != ip
                                                && this.station.select_lan_ip(addr).is_ok()
                                            {
                                                this.qr = None;
                                                this.invite = None;
                                                this.note.clear();
                                                cx.notify();
                                            }
                                        });
                                    }),
                            );
                        }
                        menu.min_w(px(184.))
                    }
                }),
        )
    }
    fn nearby_panel(&self, cx: &mut Context<Self>) -> impl IntoElement {
        v_flex()
            .w(px(306.))
            .h(px(86.))
            .mt_2()
            .gap_1()
            .px_3()
            .py_2()
            .bg(rgb(0xffffff))
            .rounded_lg()
            .child(
                h_flex()
                    .gap_2()
                    .child(div().size(px(8.)).rounded_full().bg(rgb(0xff831f)))
                    .child(caption(format!(
                        "{}  ·  {}",
                        tr("附近的 Portal"),
                        self.nearby.len()
                    ))),
            )
            .child(
                div()
                    .id("nearby")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .when(self.nearby.is_empty(), |d| {
                        d.child(caption(tr("正在查找局域网中的 Portal…")))
                    })
                    .children(self.nearby.iter().cloned().enumerate().map(|(i, peer)| {
                        div()
                            .id(("portal", i))
                            .role(Role::Button)
                            .aria_label(peer.name.clone())
                            .text_sm()
                            .truncate()
                            .text_color(rgb(0x0075bb))
                            .cursor_pointer()
                            .hover(|row| row.underline().bg(rgb(0xe4f5fc)))
                            .child(peer.name.clone())
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.note = match this.station.connect_nearby(&peer) {
                                    Ok(()) => String::new(),
                                    Err(_) => tr("无法连接，请重试").into(),
                                };
                                cx.notify();
                            }))
                    })),
            )
    }
    fn idle(&self, cx: &mut Context<Self>) -> AnyElement {
        h_flex()
            .flex_1()
            .rounded_2xl()
            .overflow_hidden()
            .bg(rgb(0xffffff))
            .child(
                v_flex()
                    .flex_1()
                    .h_full()
                    .rounded_l_2xl()
                    .justify_center()
                    .items_center()
                    .gap_3()
                    .bg(rgb(0xe4f5fc))
                    .child(img(self.transfer.clone()).w(px(300.)).h(px(155.)))
                    .child(title(tr("手机电脑，轻松互传")))
                    .child(caption(tr("用手机相机或 Portal 扫一扫")))
                    .child(caption(tr("核对配对码，在电脑上允许连接")))
                    .when(self.station.lan_only(), |panel| {
                        panel.child(
                            div()
                                .max_w(px(306.))
                                .child(caption(tr("由本机提供扫码网页和配对服务，无需互联网。"))),
                        )
                    })
                    .when(!self.station.lan_only(), |panel| {
                        panel.child(self.nearby_panel(cx))
                    }),
            )
            .child(
                v_flex()
                    .flex_1()
                    .items_center()
                    .justify_center()
                    .gap_2()
                    .child(
                        div()
                            .max_w(px(305.))
                            .truncate()
                            .text_lg()
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(self.station.hostname().to_owned()),
                    )
                    .when_some(self.qr.clone(), |panel, qr| {
                        panel
                            .child(
                                div()
                                    .p_1()
                                    .rounded_xl()
                                    .border_1()
                                    .border_color(rgb(0xc7e0ed))
                                    .child(qr_image(qr)),
                            )
                            .child(
                                Button::new("copy")
                                    .primary()
                                    .label(tr("复制连接地址"))
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        let Some(url) = this.station.invite_url() else {
                                            return;
                                        };
                                        cx.write_to_clipboard(ClipboardItem::new_string(url));
                                        this.note = tr("地址已复制").into();
                                        cx.notify()
                                    })),
                            )
                    })
                    .when(self.qr.is_none(), |panel| {
                        panel.child(caption(tr("正在准备连接码，请确认已连接局域网")))
                    })
                    .child(self.lan_mode_switch(cx)),
            )
            .into_any_element()
    }
    fn pending(&self, id: String) -> AnyElement {
        let station = self.station.clone();
        let accept = station.clone();
        let key = id.clone();
        let outgoing = self.snapshot["outgoing"] == true;
        let peer = self.snapshot["peer"].as_str();
        let buttons = h_flex()
            .gap_3()
            .child(
                Button::new("reject")
                    .label(tr(if outgoing { "取消请求" } else { "拒绝" }))
                    .on_click(move |_, _, _| station.end(&id)),
            )
            .when(!outgoing, |row| {
                row.child(
                    Button::new("accept")
                        .primary()
                        .label(tr("允许连接"))
                        .on_click(move |_, _, _| accept.approve(&key)),
                )
            });
        v_flex()
            .flex_1()
            .items_center()
            .justify_center()
            .gap_5()
            .bg(rgb(0xffffff))
            .rounded_2xl()
            .child(
                title(peer.map_or_else(
                    || tr("手机请求连接").to_owned(),
                    |name| {
                        format!(
                            "{} · {}",
                            tr(if outgoing {
                                "等待对方确认"
                            } else {
                                "连接"
                            }),
                            name
                        )
                    },
                ))
                .max_w(px(680.))
                .truncate(),
            )
            .child(caption(tr(if outgoing {
                "请确认另一台设备显示相同的配对码。"
            } else {
                "请核对两端配对码，一致后再允许连接"
            })))
            .child(
                h_flex().gap(px(10.)).children(
                    self.snapshot["code"].as_str().unwrap_or("····").chars().enumerate().map(|(i, digit)| {
                        div().flex().items_center().justify_center()
                            .w(px(54.)).h(px(68.)).rounded(px(14.))
                            .text_size(px(34.)).font_weight(FontWeight::BOLD)
                            .text_color(rgb(if i < 2 { 0x00588e } else { 0xa34600 }))
                            .bg(rgb(if i < 2 { 0xe4f5fc } else { 0xfff0e0 }))
                            .child(digit.to_string())
                    })
                ),
            )
            .child(buttons)
            .child(caption(
                tr("{} 秒后失效").replace("{}", &self.snapshot["seconds"].to_string()),
            ))
            .into_any_element()
    }
    fn paste(&mut self, w: &mut Window, cx: &mut Context<Self>) -> Result<()> {
        let id = self.snapshot["id"].as_str().unwrap_or_default().to_owned();
        let mut clip = arboard::Clipboard::new()?;
        if let Ok(paths) = clip.get().file_list()
            && !paths.is_empty()
        {
            self.selected(&id, paths, cx);
        } else if let Ok(image) = clip.get_image() {
            let mut file = tempfile::Builder::new()
                .prefix("Portal-")
                .suffix(".png")
                .tempfile()?;
            let mut enc = png::Encoder::new(
                file.as_file_mut(),
                image.width.try_into()?,
                image.height.try_into()?,
            );
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            let mut writer = enc.write_header()?;
            writer.write_image_data(&image.bytes)?;
            writer.finish()?;
            self.station.share(&id, vec![file.path().to_owned()])?;
            self.images.push(file);
            self.note = tr("已添加到共享文件夹").into();
        } else if let Ok(text) = clip.get_text()
            && !text.trim().is_empty()
        {
            let draft = cx.new(|cx| {
                TextareaState::new(w, cx)
                    .rows(3)
                    .placeholder(tr("输入或粘贴纯文本"))
            });
            draft.update(cx, |v, cx| {
                v.insert(text, w, cx);
                v.focus(w, cx)
            });
            self.draft = Some(draft);
        }
        cx.notify();
        Ok(())
    }
    fn selected(&mut self, id: &str, paths: Vec<PathBuf>, cx: &mut Context<Self>) {
        self.note = match self.station.share(id, paths) {
            Ok(_) => tr("已添加到共享文件夹").into(),
            Err(e) => tr(&e.to_string()).to_owned(),
        };
        cx.notify()
    }
    fn ready(&self, id: String, cx: &mut Context<Self>) -> AnyElement {
        let station = self.station.clone();
        let end = id.clone();
        let pick = id.clone();
        let clipboard_session = id.clone();
        let mut list = v_flex().id("files").flex_1().min_h_0().overflow_y_scroll();
        let files = self.snapshot["files"].as_array().unwrap();
        let sending = &self.snapshot["sending"];
        let receiving = &self.snapshot["receiving"];
        // Uploads and ZIP streams don't have an existing shared file row.
        for (progress, label, source) in [
            (receiving, tr("接收中"), "remote"),
            (sending, tr("发送中"), "computer"),
        ] {
            if let Some(name) = progress["name"].as_str()
                && !files
                    .iter()
                    .any(|item| item["id"] == progress["file_id"] && item["source"] == source)
            {
                list = list.child(file_row(
                    name.to_owned(),
                    format!(
                        "{} / {}",
                        file_size(progress["bytes"].as_u64().unwrap_or_default()),
                        file_size(progress["size"].as_u64().unwrap_or_default())
                    ),
                    meter(progress, label),
                ));
            }
        }
        if files.is_empty() && receiving.is_null() && sending.is_null() {
            list = list.child(
                v_flex()
                    .flex_1()
                    .w_full()
                    .justify_center()
                    .items_center()
                    .rounded_xl()
                    .bg(rgb(0xf2f9fc))
                    .gap_2()
                    .child(img(self.transfer.clone()).w(px(168.)).h(px(89.)))
                    .child(
                        div()
                            .text_lg()
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(tr("还没有文件")),
                    )
                    .child(caption(tr("拖入文件或点击「添加文件」"))),
            );
        }
        for (n, item) in files.iter().enumerate().rev() {
            let remote = item["source"] == "remote";
            let from_phone = item["source"] == "phone" || remote;
            let sid = id.clone();
            let file = item["id"].as_str().unwrap().to_owned();
            let name = item["name"].as_str().unwrap().to_owned();
            let nbytes = item["size"].as_u64().unwrap();
            let source = if remote {
                tr("对方")
            } else if self.snapshot["peer"].is_string() {
                tr("本机")
            } else if from_phone {
                tr("手机")
            } else {
                tr("电脑")
            };
            let done = if !from_phone && item["done"] == true {
                tr(" · 已传输")
            } else {
                ""
            };
            let desc = format!("{source} · {}{done}", file_size(nbytes));
            if !from_phone && sending["file_id"] == item["id"] {
                list = list.child(file_row(name, desc, meter(sending, tr("发送中"))));
                continue;
            }
            if from_phone && let Some(text) = item["text"].as_str() {
                let value = text.to_owned();
                let mut actions = h_flex().child(
                    Button::new(("copy-text", n))
                        .label(tr("复制文本"))
                        .on_click(cx.listener(move |this, _, _, cx| {
                            cx.write_to_clipboard(ClipboardItem::new_string(value.clone()));
                            this.note = tr("已复制").into();
                            cx.notify()
                        })),
                );
                if let Some(path) = self.station.saved_path(&sid, &file) {
                    actions = actions.child(
                        Button::new(("show-text", n))
                            .label(tr("显示文件"))
                            .on_click(move |_, _, cx| cx.reveal_path(&path)),
                    );
                }
                list = list.child(file_row(
                    text.lines().next().unwrap_or("").chars().take(80).collect(),
                    desc,
                    actions,
                ));
                continue;
            }
            let action = if from_phone {
                if let Some(path) = self.station.saved_path(&sid, &file) {
                    Button::new(("reveal", n))
                        .label(tr("显示文件"))
                        .on_click(move |_, _, cx| cx.reveal_path(&path))
                } else if receiving["file_id"] == file {
                    list = list.child(file_row(name, desc, meter(receiving, tr("接收中"))));
                    continue;
                } else {
                    Button::new(("download", n))
                        .label(tr("下载"))
                        .disabled(!receiving.is_null())
                        .on_click(cx.listener(move |this, _, w, cx| {
                            let (sid, file, d) = (sid.clone(), file.clone(), this.station.clone());

                            cx.spawn_in(w, async move |view, cx| {
                                let result = d.download_remote(&sid, &file).await;
                                let _ = view.update_in(cx, |this, _, cx| {
                                    if this.snapshot["id"] == sid {
                                        this.note = if result.is_ok() {
                                            tr("文件已保存")
                                        } else {
                                            tr("下载失败，请重试")
                                        }
                                        .into();
                                        cx.notify();
                                    }
                                });
                            })
                            .detach();
                        }))
                }
            } else {
                Button::new(("revoke", n))
                    .label(tr("撤回"))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.note = this
                            .station
                            .revoke(&sid, &file)
                            .err()
                            .map(|e| tr(&e.to_string()).to_owned())
                            .unwrap_or_default();
                        cx.notify()
                    }))
            };
            let action = action.custom(
                ButtonCustomVariant::new(cx)
                    .foreground(rgb(0x0075bb).into())
                    .hover(rgb(0xe4f5fc).into())
                    .active(rgb(0xd0ebfa).into()),
            );
            list = list.child(file_row(name, desc, action));
        }
        v_flex()
            .flex_1()
            .min_h_0()
            .bg(rgb(0xffffff))
            .p_5()
            .rounded_2xl()
            .gap_3()
            .on_drop(cx.listener(move |this, paths: &ExternalPaths, _, cx| {
                this.selected(&id, paths.paths().to_vec(), cx)
            }))
            .border_1()
            .border_color(rgb(0xd8e5ec))
            .child(
                h_flex()
                    .gap_2()
                    .flex_none()
                    .child(
                        h_flex()
                            .size(px(16.))
                            .justify_center()
                            .rounded_full()
                            .bg(rgb(0xd8f8ed))
                            .child(div().size(px(8.)).rounded_full().bg(rgb(0x10b981))),
                    )
                    .child(
                        div()
                            .text_sm()
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(rgb(0x047857))
                            .child(tr("已连接")),
                    )
                    .child(div().flex_1())
                    .child(
                        Button::new("disconnect")
                            .icon(Icon::new(AssetIcon::Unlink))
                            .custom(
                                ButtonCustomVariant::new(cx)
                                    .foreground(rgb(0xcf3344).into())
                                    .hover(rgb(0xffeff1).into())
                                    .active(rgb(0xffdce0).into()),
                            )
                            .label(tr("断开连接"))
                            .on_click(move |_, _, _| station.end(&end)),
                    ),
            )
            .child(
                h_flex()
                    .gap_2()
                    .child(
                        Button::new("select")
                            .flex_1()
                            .h(px(44.))
                            .rounded(px(22.))
                            .icon(Icon::new(AssetIcon::Upload))
                            .primary()
                            .label(tr("添加文件"))
                            .on_click(cx.listener(move |_, _, w, cx| {
                                let sid = pick.clone();
                                let prompt = cx.prompt_for_paths(PathPromptOptions {
                                    files: true,
                                    directories: false,
                                    multiple: true,
                                    prompt: None,
                                });
                                cx.spawn_in(w, async move |view, cx| {
                                    if let Ok(Ok(Some(paths))) = prompt.await {
                                        let _ = view.update_in(cx, |this, _, cx| {
                                            this.selected(&sid, paths, cx)
                                        });
                                    }
                                })
                                .detach();
                            })),
                    )
                    .child(
                        Button::new("compose")
                            .label(tr("发送文本"))
                            .on_click(cx.listener(move |this, _, w, cx| {
                                let draft = this.draft.get_or_insert_with(|| {
                                    cx.new(|cx| {
                                        TextareaState::new(w, cx)
                                            .rows(3)
                                            .placeholder(tr("输入或粘贴纯文本"))
                                    })
                                });
                                draft.update(cx, |v, cx| v.focus(w, cx));
                                cx.notify();
                            })),
                    ),
            )
            .when_some(self.draft.as_ref(), |view, draft| {
                view.child(Textarea::new(draft)).child(
                    h_flex()
                        .gap_2()
                        .child(Button::new("paste").label(tr("粘贴")).on_click(cx.listener(
                            |this, _, w, cx| {
                                if let Some(value) = cx.read_from_clipboard().and_then(|c| c.text())
                                    && let Some(draft) = &this.draft
                                {
                                    draft.update(cx, |v, cx| {
                                        v.insert(value, w, cx);
                                        v.focus(w, cx)
                                    });
                                }
                            },
                        )))
                        .child(div().flex_1())
                        .child(
                            Button::new("cancel-text")
                                .label(tr("取消"))
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.draft = None;
                                    cx.notify()
                                })),
                        )
                        .child(
                            Button::new("send-text")
                                .primary()
                                .label(tr("发送文本"))
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    let Some(draft) = &this.draft else { return };
                                    let value = draft.read(cx).value().to_string();
                                    if value.trim().is_empty() || value.len() > 4096 {
                                        this.note = format!("{} · 1–4096 B", tr("发送文本"));
                                    } else if this
                                        .station
                                        .share_text(&clipboard_session, value)
                                        .is_ok()
                                    {
                                        this.draft = None;
                                        this.note = tr("已添加到共享文件夹").into();
                                    } else {
                                        this.note = tr("读取或发送文件失败").into();
                                    }
                                    cx.notify()
                                })),
                        ),
                )
            })
            .child(
                h_flex()
                    .gap_2()
                    .flex_none()
                    .child(
                        div()
                            .text_lg()
                            .font_weight(FontWeight::BOLD)
                            .child(tr("共享文件夹")),
                    )
                    .child(caption(files.len().to_string()).font_weight(FontWeight::SEMIBOLD)),
            )
            .child(list)
            .child(if self.snapshot["saveFailed"] == true {
                caption(tr("无法保存，请检查接收目录和磁盘空间")).text_color(rgb(0xcf3344))
            } else {
                caption(tr("断开后共享文件夹会清空，已保存的文件会保留。"))
            })
            .into_any_element()
    }
}
impl Render for Desk {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let id = self.snapshot["id"].as_str().unwrap_or("").to_owned();
        let content = if self.settings {
            self.settings_panel(cx)
        } else {
            match self.snapshot["phase"].as_str() {
                Some("dialing") => v_flex()
                    .flex_1()
                    .justify_center()
                    .items_center()
                    .child(title(format!(
                        "{} · {}",
                        tr("正在连接"),
                        self.snapshot["peer"].as_str().unwrap_or_default()
                    )))
                    .into_any_element(),
                Some("pending") => self.pending(id),
                Some("ready") => self.ready(id, cx),
                _ => self.idle(cx),
            }
        };
        v_flex()
            .size_full()
            .pb_3()
            .bg(rgb(0xf1f5f7))
            .text_color(rgb(0x10202d))
            .child(
                h_flex()
                    .h(px(68.))
                    .px_5()
                    .flex_shrink_0()
                    .window_control_area(WindowControlArea::Drag)
                    .when(cfg!(target_os = "macos"), |bar| {
                        // AppKit handles the native traffic lights before the content view.
                        bar.on_mouse_down(MouseButton::Left, |_, window, _| {
                            window.start_window_move();
                        })
                    })
                    .gap_1()
                    .child(
                        h_flex()
                            .flex_1()
                            .h_full()
                            .gap_3()
                            .pl(px(if cfg!(target_os = "macos") { 76. } else { 0. }))
                            .child(img(self.logo.clone()).w(px(136.)).h(px(32.)))
                            .child(div().flex_1())
                            .child(div().truncate().text_sm().text_color(rgb(0x00588e)).child(
                                if self.snapshot["phase"] == "ready" {
                                    self.snapshot["peer"]
                                        .as_str()
                                        .unwrap_or_else(|| self.station.hostname())
                                        .to_owned()
                                } else {
                                    format!("{}  ·  {}", self.station.hostname(), tr(self.status))
                                },
                            )),
                    )
                    .children(self.window_controls(cx)),
            )
            .when(!self.queued.is_empty(), |panel| {
                let names = self
                    .queued
                    .iter()
                    .filter_map(|p| p.file_name())
                    .map(|n| n.to_string_lossy())
                    .collect::<Vec<_>>()
                    .join("\n");
                let session = self.snapshot["id"].as_str().unwrap_or_default().to_owned();
                panel.child(
                    h_flex()
                        .px_5()
                        .gap_2()
                        .child(
                            div()
                                .flex_1()
                                .id("queued-files")
                                .max_h(px(72.))
                                .overflow_y_scroll()
                                .child(format!("{} · {}", self.queued.len(), names)),
                        )
                        .when(self.snapshot["phase"] == "ready", |row| {
                            row.child(
                                Button::new("share-queue")
                                    .primary()
                                    .label(tr("添加文件"))
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        match this.station.share(&session, this.queued.clone()) {
                                            Ok(_) => this.queued.clear(),
                                            Err(e) => this.note = e.to_string(),
                                        }
                                        cx.notify();
                                    })),
                            )
                        })
                        .child(Button::new("discard-queue").label(tr("取消")).on_click(
                            cx.listener(|this, _, _, cx| {
                                this.queued.clear();
                                cx.notify();
                            }),
                        )),
                )
            })
            .child(v_flex().flex_1().min_h_0().px_5().child(content))
            .child(
                h_flex()
                    .px_5()
                    .gap_2()
                    .mt_2()
                    .min_h(px(36.))
                    .child(caption(tr("文件仅在端到端传输")).flex_shrink_0())
                    .child(
                        div()
                            .flex_1()
                            .truncate()
                            .text_sm()
                            .text_color(rgb(0x00588e))
                            .child(if self.note.is_empty() {
                                tr(self.snapshot["dialError"].as_str().unwrap_or("")).to_owned()
                            } else {
                                self.note.clone()
                            }),
                    )
                    .child(
                        Button::new("settings")
                            .ghost()
                            .icon(Icon::new(AssetIcon::Settings))
                            .label(tr("设置"))
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.settings = !this.settings;
                                this.note.clear();
                                cx.notify();
                            })),
                    )
                    .child(
                        Button::new("language")
                            .outline()
                            .icon(Icon::new(gpui_kit::assets::IconName::Globe))
                            .label(language::NAMES[language::current()])
                            .dropdown_caret(true)
                            .dropdown_menu_with_anchor(Anchor::BottomRight, {
                                let desk = cx.weak_entity();
                                move |mut menu, _, _| {
                                    for (index, name) in language::NAMES.iter().copied().enumerate()
                                    {
                                        let desk = desk.clone();
                                        menu = menu.item(
                                            PopupMenuItem::new(name)
                                                .checked(index == language::current())
                                                .on_click(move |_, window, cx| {
                                                    let _ = desk.update(cx, |this, cx| {
                                                        language::select(index);
                                                        tray::refresh_language(cx);
                                                        this.note.clear();
                                                        window.set_window_title(tr(
                                                            "Portal · 文件互传",
                                                        ));
                                                        cx.notify();
                                                    });
                                                }),
                                        );
                                    }
                                    menu.min_w(px(174.))
                                }
                            }),
                    )
                    .child(
                        Button::new("quit")
                            .ghost()
                            .label(tr("退出应用"))
                            .on_click(|_, _, cx| cx.quit()),
                    ),
            )
    }
}
fn foreground(window: &mut Window, cx: &mut App) {
    cx.activate(true);
    window.activate_window();
    window.request_attention();
}
#[derive(Default)]
struct Opening(bool);
impl Global for Opening {}

fn open(station: Station, auto_close: bool, cx: &mut App) {
    if let Some(handle) = cx.windows().into_iter().next() {
        let _ = handle.update(cx, |_, win, cx| foreground(win, cx));
        return;
    }
    // Tray clicks and pairing notifications can arrive during async window creation.
    if std::mem::replace(&mut cx.default_global::<Opening>().0, true) {
        return;
    }
    #[cfg(target_os = "macos")]
    cx.set_activation_policy(ActivationPolicy::Regular);
    let bounds = Bounds::centered(None, size(px(770.), px(536.)), cx);
    let options = WindowOptions {
        window_bounds: Some(WindowBounds::Windowed(bounds)),
        is_resizable: false,
        app_owns_titlebar_drag: cfg!(target_os = "macos"),
        // Integrate macOS traffic lights into the header, with native drag and hover.
        titlebar: Some(TitlebarOptions {
            title: Some(tr("Portal · 文件互传").into()),
            appears_transparent: true,
            traffic_light_position: Some(point(px(20.), px(27.))),
            ..Default::default()
        }),
        ..Default::default()
    };
    let task = gpui_kit::open_window(options, cx, move |window, cx| {
        cx.new(|cx| Desk::new(station, auto_close, window, cx))
    });
    cx.spawn(async move |cx| {
        let result = task.await;
        cx.update(|cx| {
            cx.default_global::<Opening>().0 = false;
            match result {
                Ok((handle, _)) => {
                    let _ = handle.update(cx, |_, w, cx| foreground(w, cx));
                }
                Err(err) => eprintln!("打开窗口失败：{err}"),
            }
        });
    })
    .detach();
}
pub fn run() -> Result<()> {
    let (id, config_path) = identity::load()?;
    let hostname = id.hostname;
    let base = identity::base_url(&env_or("QD_PUBLIC_BASE", &id.public_base))?;
    if env::args().any(|arg| arg == "--init-config") {
        if let Some(path) = config_path {
            println!("{}", path.display());
        } else {
            println!("已由 PORTAL_HOSTNAME 指定设备，未使用本地配置文件");
        }
        return Ok(());
    }
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()?;
    let cache_root = dirs::cache_dir().unwrap_or_else(env::temp_dir);
    let cache = cache_root.join("Portal").join(format!("host-{hostname}"));
    let inbox_path = cache.join("share-inbox");
    let mut args = env::args_os().skip(1);
    let sharing = args.next().as_deref() == Some(std::ffi::OsStr::new("--share"));
    if sharing {
        inbox::publish(&inbox_path, &args.map(PathBuf::from).collect::<Vec<_>>())?;
    }
    let d = match Station::new(Config {
        hostname,
        base,
        cache,
    }) {
        Ok(station) => station,
        Err(e)
            if sharing
                && e.downcast_ref::<std::io::Error>().is_some_and(|err| {
                    err.kind() == std::io::ErrorKind::WouldBlock || err.raw_os_error() == Some(33)
                }) =>
        {
            return Ok(());
        }
        Err(e) => return Err(e),
    };
    d.set_lan_only(settings::load_mode()?);
    d.set_download_dir(settings::load()?);
    rt.spawn(d.clone().run());
    let background = env::args().any(|arg| arg == "--background" || arg == "--direct")
        && !env::args().any(|arg| arg == "--show");
    let view = d.clone();
    let app = gpui_kit::application()
        .with_quit_mode(QuitMode::Explicit)
        .with_assets(PortalAssets);
    #[cfg(target_os = "macos")]
    {
        let station = d.clone();
        app.on_reopen(move |cx| open(station.clone(), false, cx));
    }
    let updater = settings::Updater(rt.handle().clone());
    app.run(move |cx| {
        cx.set_global(updater);
        gpui_kit::init(cx);
        Theme::change(ThemeMode::Light, None, cx);
        Theme::update(cx, |theme| {
            theme.primary = rgb(0x0075bb).into();
            theme.primary_hover = rgb(0x0088ce).into();
            theme.primary_active = rgb(0x00588e).into();
            theme.primary_foreground = rgb(0xffffff).into();
            theme.ring = theme.primary;
            theme.button_primary = theme.primary;
            theme.button_primary_hover = theme.primary_hover;
            theme.button_primary_active = theme.primary_active;
            theme.button_primary_foreground = theme.primary_foreground;
        });
        let listener = view.clone();
        cx.spawn(async move |cx| {
            loop {
                let path = inbox_path.clone();
                let files = cx
                    .background_executor()
                    .spawn(async move { inbox::drain(&path) })
                    .await;
                if !files.is_empty() {
                    cx.update(|cx| {
                        cx.default_global::<IncomingFiles>().0.extend(files);
                        open(listener.clone(), false, cx);
                    });
                }
                cx.background_executor()
                    .timer(Duration::from_millis(600))
                    .await;
            }
        })
        .detach();
        let sleeper = view.clone();
        cx.on_system_sleep(move |_| sleeper.close()).detach();
        let silent = match tray::install(view.hostname(), cx) {
            Ok(mut commands) => {
                #[cfg(target_os = "macos")]
                cx.on_window_closed(|cx, _| {
                    if cx.windows().is_empty() {
                        cx.set_activation_policy(ActivationPolicy::Accessory);
                    }
                })
                .detach();
                let station = view.clone();
                cx.spawn(async move |cx| {
                    while let Some(command) = commands.recv().await {
                        cx.update(|cx| match command {
                            tray::Command::Open => open(station.clone(), false, cx),
                            tray::Command::Quit => cx.quit(),
                        });
                    }
                })
                .detach();
                background
            }
            Err(err) => {
                eprintln!("无法创建托盘图标：{err}");
                cx.set_quit_mode(QuitMode::LastWindowClosed);
                false
            }
        };
        if silent {
            cx.set_activation_policy(ActivationPolicy::Accessory);
        } else {
            open(view.clone(), false, cx);
        }
        // Pairing must also wake the app after a user closes a regular window.
        cx.spawn(async move |cx| {
            loop {
                view.notified().await;
                if view.view()["phase"] == "pending" {
                    cx.update(|cx| open(view.clone(), silent, cx));
                }
            }
        })
        .detach();
    });
    d.close();
    Ok(())
}
