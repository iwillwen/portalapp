use crate::{asset, protect, valid_hostname};
use axum::{
    Router,
    extract::Path,
    http::{HeaderMap, StatusCode},
    response::{Html, IntoResponse, Response},
    routing::get,
};
#[derive(serde::Deserialize)]
pub(crate) struct DevicePath {
    pub store: Option<String>,
    pub hostname: String,
}
impl DevicePath {
    pub fn valid(&self) -> bool {
        valid_hostname(&self.hostname)
            && self.store.as_ref().is_none_or(|id| {
                id.len() == 32
                    && id
                        .bytes()
                        .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
            })
    }
}
#[derive(serde::Deserialize)]
struct AssetPath {
    file: String,
}

// The WeChat guide has no network or pairing scripts.
fn wechat_guide(prefix: &str) -> Response {
    Html(
        include_str!("../ui/wechat.html")
            .replace("/style.css", &format!("{prefix}style.css"))
            .replace("{{home}}", prefix),
    )
    .into_response()
}

fn page(template: &str, prefix: &str) -> Response {
    let folder = include_str!("../ui/folder.html")
        .replace("./transfer.svg", &format!("{prefix}transfer.svg"));
    Html(template.replace("{{folder}}", &folder)).into_response()
}

fn entry() -> Router {
    Router::new()
        .route(
            "/s/{hostname}",
            get(
                |Path(target): Path<DevicePath>, headers: HeaderMap| async move {
                    if !target.valid() {
                        return StatusCode::NOT_FOUND.into_response();
                    }
                    if crate::is_wechat(&headers) {
                        return wechat_guide("../");
                    }
                    page(include_str!("../ui/entry.html"), "../")
                },
            ),
        )
        .route(
            "/{file}",
            get(|Path(p): Path<AssetPath>| async move { asset(&p.file) }),
        )
        .route("/health", get(|| async { "ok" }))
}
pub fn public() -> Router {
    let site = entry().merge(crate::pair::routes()).route(
        "/",
        get(|headers: HeaderMap| async move {
            if crate::is_wechat(&headers) {
                return wechat_guide("./");
            }
            page(include_str!("../ui/index.html"), "./")
        }),
    );
    Router::new()
        .nest("/store/{store}", site.clone())
        .merge(site)
        .layer(axum::middleware::from_fn(protect))
}
