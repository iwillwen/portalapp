use super::language::tr;
use anyhow::{Context, Result, ensure};
use gpui_kit::{App, Global};
use std::{io::Cursor, sync::Arc};
use tokio::sync::mpsc::{self, UnboundedReceiver};
use tray_icon::{
    Icon, MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent,
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem},
};

pub(super) enum Command {
    Open,
    Quit,
}

// The native status item must outlive every window, including the last one.
struct Tray {
    _icon: TrayIcon,
    show: MenuItem,
    quit: MenuItem,
}
impl Global for Tray {}
pub(super) fn refresh_language(cx: &App) {
    if let Some(tray) = cx.try_global::<Tray>() {
        tray.show.set_text(tr("打开窗口"));
        tray.quit.set_text(tr("退出应用"));
    }
}

fn portal_icon() -> Result<Icon> {
    let mut reader = png::Decoder::new(Cursor::new(include_bytes!(
        "../../../web/assets/portal.png"
    )))
    .read_info()?;
    let mut rgba = vec![0; reader.output_buffer_size().context("托盘图标过大")?];
    let frame = reader.next_frame(&mut rgba)?;
    ensure!(frame.color_type == png::ColorType::Rgba && frame.bit_depth == png::BitDepth::Eight);
    Ok(Icon::from_rgba_with_scale(
        rgba,
        frame.width,
        frame.height,
        frame.height as f64 / 20.,
    )?)
}

pub(super) fn install(hostname: &str, cx: &mut App) -> Result<UnboundedReceiver<Command>> {
    let show = MenuItem::with_id("portal-open", tr("打开窗口"), true, None);
    let quit = MenuItem::with_id("portal-quit", tr("退出应用"), true, None);
    let menu = Menu::with_items(&[&show, &PredefinedMenuItem::separator(), &quit])?;
    let icon = TrayIconBuilder::new()
        .with_icon(portal_icon()?)
        .with_tooltip(format!("Portal · {}", hostname))
        .with_menu(Box::new(menu))
        .with_menu_on_left_click(false)
        .with_menu_on_right_click(true)
        .build()?;
    let (tx, rx) = mpsc::unbounded_channel();
    let click = tx.clone();
    TrayIconEvent::set_event_handler(Some(move |event| {
        if matches!(
            event,
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
        ) {
            let _ = click.send(Command::Open);
        }
    }));
    MenuEvent::set_event_handler(Some(Arc::new(move |event| {
        let command = match event.id.0.as_str() {
            "portal-open" => Command::Open,
            "portal-quit" => Command::Quit,
            _ => return,
        };
        let _ = tx.send(command);
    })));
    cx.set_global(Tray {
        _icon: icon,
        show,
        quit,
    });
    Ok(rx)
}
