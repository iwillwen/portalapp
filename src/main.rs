#![cfg_attr(
    all(target_os = "windows", feature = "desktop"),
    windows_subsystem = "windows"
)]

#[cfg(feature = "desktop")]
mod desktop;
mod gateway;

fn main() -> anyhow::Result<()> {
    #[cfg(feature = "desktop")]
    if !matches!(std::env::args().nth(1).as_deref(), Some("public")) {
        return desktop::run();
    }
    gateway::run()
}
