pub mod hub;
use portal_signaling as pair;

#[cfg(feature = "agent")]
pub mod station;

use anyhow::{Result, ensure};
use axum::{
    Json,
    body::Body,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use serde_json::json;
use std::env;

pub fn env_or(key: &str, default: &str) -> String {
    env::var(key).unwrap_or_else(|_| default.to_owned())
}
pub fn random_id() -> String {
    format!(
        "{:032x}{:032x}",
        rand::random::<u128>(),
        rand::random::<u128>()
    )
}
pub fn valid_hostname(s: &str) -> bool {
    (1..=63).contains(&s.len())
        && !s.starts_with('-')
        && !s.ends_with('-')
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
pub fn header<'a>(h: &'a HeaderMap, k: &str) -> &'a str {
    h.get(k).and_then(|v| v.to_str().ok()).unwrap_or("")
}
pub fn is_wechat(headers: &HeaderMap) -> bool {
    header(headers, "user-agent")
        .to_ascii_lowercase()
        .contains("micromessenger")
}
pub fn denied(status: u16, msg: &str) -> Response {
    (
        StatusCode::from_u16(status).unwrap(),
        Json(json!({"error":msg})),
    )
        .into_response()
}
pub fn asset(path: &str) -> Response {
    static WEB: &[(&str, &str, &[u8])] = include!(concat!(env!("OUT_DIR"), "/assets.rs"));
    match WEB.iter().find(|(name, _, _)| *name == path) {
        Some((_, mime, data)) => ([("content-type", *mime)], *data).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}
pub(crate) const POLICY: &str = "default-src 'self'; connect-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
pub async fn protect(req: axum::http::Request<Body>, next: axum::middleware::Next) -> Response {
    let mut r = next.run(req).await;
    for (k, v) in [
        ("cache-control", "no-store"),
        ("referrer-policy", "same-origin"),
        ("x-content-type-options", "nosniff"),
    ] {
        r.headers_mut().insert(k, v.parse().unwrap());
    }
    r.headers_mut()
        .entry("content-security-policy")
        .or_insert_with(|| POLICY.parse().unwrap());
    r
}

pub fn public_link(base: &url::Url, hostname: &str) -> Result<url::Url> {
    ensure!(
        (base.scheme() == "https"
            || (base.scheme() == "http" && base.host_str() == Some("127.0.0.1")))
            && base.username().is_empty()
            && base.password().is_none()
            && base.path().ends_with('/')
            && base.query().is_none()
            && base.fragment().is_none()
            && valid_hostname(hostname),
        "invalid public URL or hostname"
    );
    Ok(base.join(&format!("s/{hostname}"))?)
}
