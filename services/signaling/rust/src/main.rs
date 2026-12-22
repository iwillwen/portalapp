use axum::{
    Router,
    http::{HeaderValue, Method, StatusCode, header},
    routing::get,
};
use std::{env, time::Duration};
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
    timeout::TimeoutLayer,
};

fn allowed_origins(raw: &str) -> Result<Vec<HeaderValue>, &'static str> {
    raw.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|origin| {
            let invalid = "PORTAL_ORIGINS must contain exact HTTP(S) origins without paths";
            let uri = origin.parse::<axum::http::Uri>().map_err(|_| invalid)?;
            let scheme = uri.scheme_str().ok_or(invalid)?;
            let host = uri.authority().ok_or(invalid)?;
            if !matches!(scheme, "http" | "https")
                || host.as_str().contains(['@', '*'])
                || origin != format!("{scheme}://{host}")
            {
                return Err(invalid);
            }
            HeaderValue::from_str(origin).map_err(|_| invalid)
        })
        .collect()
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let origins = allowed_origins(&env::var("PORTAL_ORIGINS").unwrap_or_default())?;
    let mut api = portal_signaling::routes();
    if !origins.is_empty() {
        api = api.layer(
            CorsLayer::new()
                .allow_origin(AllowOrigin::list(origins))
                .allow_methods([Method::POST])
                .allow_headers([header::CONTENT_TYPE])
                .max_age(Duration::from_secs(600)),
        );
    }
    let app = Router::new()
        .merge(api)
        .route("/health", get(|| async { "ok" }))
        .layer(TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            Duration::from_secs(10),
        ));
    let bind = env::var("PORTAL_BIND").unwrap_or_else(|_| "127.0.0.1:8080".into());
    let listener = tokio::net::TcpListener::bind(bind).await?;
    eprintln!("Portal signaling listening on {}", listener.local_addr()?);
    if let Some(bind) = env::var_os("PORTAL_STUN_BIND") {
        let addr: std::net::SocketAddrV4 = bind.to_str().ok_or("invalid STUN address")?.parse()?;
        if !portal_signaling::stun::tail_address(*addr.ip()) || addr.port() == 0 {
            return Err("PORTAL_STUN_BIND requires a specific tailnet IPv4 and port".into());
        }
        let udp = tokio::net::UdpSocket::bind(addr).await?;
        eprintln!("Tailnet STUN enabled on UDP {}", addr.port());
        tokio::select! {
            result = portal_signaling::stun::serve(udp) => result?,
            result = axum::serve(listener, app).into_future() => result?,
        }
    } else {
        axum::serve(listener, app).await?;
    }
    Ok(())
}

#[test]
fn exact_origin_list() {
    assert!(allowed_origins("").unwrap().is_empty());
    assert_eq!(
        allowed_origins("https://app.example, http://localhost:3000")
            .unwrap()
            .len(),
        2
    );
    for bad in [
        "*",
        "null",
        "https://*.example",
        "https://example.org/path",
        "file://host",
    ] {
        assert!(allowed_origins(bad).is_err());
    }
}
