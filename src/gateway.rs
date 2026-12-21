use portal::{env_or, hub};
#[tokio::main]
pub async fn run() -> anyhow::Result<()> {
    anyhow::ensure!(
        std::env::args().nth(1).as_deref() == Some("public"),
        "Portal public"
    );
    let app = hub::public();
    let listener = tokio::net::TcpListener::bind(env_or("QD_BIND", "127.0.0.1:8317")).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
