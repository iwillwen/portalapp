// A listener belongs to exactly one approved ICE pair. Its random URLs never
// enter public signaling. Only accept connections from the paired address.
use super::*;
use axum::{
    Router,
    body::{Body, Bytes},
    extract::{ConnectInfo, Path as Param, Request, State},
    http::{Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use futures_util::StreamExt;
use std::{
    collections::HashMap,
    net::{Ipv4Addr, SocketAddr},
};
use tokio::{
    net::TcpListener,
    sync::{Semaphore, oneshot},
};
use tower_http::{cors::CorsLayer, services::ServeFile};

pub(super) struct Server {
    state: Lan,
    _shutdown: oneshot::Sender<()>,
}
#[derive(Clone)]
struct Lan {
    desk: Station,
    session: String,
    peer: Ipv4Addr,
    host: String,
    origin: String,
    permits: Arc<Semaphore>,
    starts: Arc<Mutex<Vec<String>>>,
    grants: Arc<Mutex<HashMap<String, Grant>>>,
}
struct Grant {
    created: Instant,
    kind: Kind,
    pending: Option<String>,
}
#[derive(Clone)]
enum Kind {
    File(Item, Arc<Mutex<Coverage>>),
    Archive(Vec<String>),
}
impl Kind {
    fn filename(&self) -> &str {
        match self {
            Self::File(item, _) => &item.name,
            Self::Archive(_) => "Portal.zip",
        }
    }
}
impl Server {
    pub async fn start(
        desk: &Station,
        session: &str,
        local: Ipv4Addr,
        peer: Ipv4Addr,
    ) -> Result<Self> {
        ensure!(local.is_private() && peer.is_private());
        desk.lock().ready(session)?;
        let listener = TcpListener::bind((local, 0)).await?;
        let state = Lan {
            desk: desk.clone(),
            session: session.into(),
            peer,
            host: listener.local_addr()?.to_string(),
            origin: desk
                .0
                .local_origin
                .lock()
                .unwrap()
                .clone()
                .unwrap_or_else(|| desk.0.cfg.base.origin().ascii_serialization()),
            permits: Arc::new(Semaphore::new(8)),
            starts: Default::default(),
            grants: Default::default(),
        };
        let cors = CorsLayer::new()
            .allow_origin(state.origin.parse::<axum::http::HeaderValue>()?)
            .allow_methods([Method::HEAD, Method::GET])
            .allow_headers([header::RANGE])
            .allow_private_network(true)
            .expose_headers([header::CONTENT_RANGE, header::ACCEPT_RANGES, header::ETAG]);
        let app = Router::new()
            .route("/f/{key}", get(download))
            .route("/f/{key}/{name}", get(named_download))
            .layer(cors)
            .layer(middleware::from_fn_with_state(state.clone(), check))
            .layer(middleware::from_fn(crate::protect))
            .with_state(state.clone());
        let (tx, rx) = oneshot::channel();
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(async {
                let _ = rx.await;
            })
            .await;
        });
        Ok(Self {
            state,
            _shutdown: tx,
        })
    }

    pub fn take_starts(&self) -> Vec<String> {
        std::mem::take(&mut *self.state.starts.lock().unwrap())
    }

    pub fn issue(&self, cmd: &Value) -> Result<Value> {
        let mut st = self.state.desk.lock();
        let s = st.ready(&self.state.session)?;
        let key = random_id();
        ensure!(cmd["op"] == "download");
        let request = cmd["request"]
            .as_str()
            .filter(|r| r.len() == 36 && r.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'))
            .map(str::to_owned);
        let (kind, reply) = {
            let id = cmd["id"].as_str().context("未选择文件")?;
            let mut items = s.files.iter().filter(|f| f.source == Source::Computer);
            let kind = if id == "all" {
                let ids: Vec<_> = items.map(|i| i.id.clone()).collect();
                ensure!(!ids.is_empty(), "没有可下载的文件");
                Kind::Archive(ids)
            } else {
                let item = items.find(|i| i.id == id).context("文件已撤回")?;
                Kind::File(item.clone(), Default::default())
            };
            // Keep the original opaque URL for older clients and SDKs.
            let mut url = format!("http://{}/f/{key}", self.state.host);
            if cmd["named"] == true {
                url.push('/');
                url.push_str(&encoded_name(kind.filename()));
            }
            (
                kind,
                json!({"op":"downloadUrl","id":id,"request":request,"url":url}),
            )
        };
        s.activity = Instant::now();
        drop(st);
        let mut grants = self.state.grants.lock().unwrap();
        grants.retain(|_, g| g.created.elapsed().as_secs() < 180);
        ensure!(grants.len() < 1024, "请求过多，请稍后重试");
        grants.insert(
            key,
            Grant {
                created: Instant::now(),
                kind,
                pending: request,
            },
        );
        Ok(reply)
    }
}

async fn check(
    State(lan): State<Lan>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
    next: Next,
) -> Response {
    let h = req.headers();
    if addr.ip() != lan.peer
        || crate::header(h, "host") != lan.host
        || (h.contains_key(header::ORIGIN) && crate::header(h, "origin") != lan.origin)
        || lan.desk.lock().ready(&lan.session).is_err()
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    next.run(req).await
}

impl Lan {
    // Signal once per grant, even if the browser starts concurrent ranges.
    fn started(&self, key: &str) {
        if let Some(request) = self
            .grants
            .lock()
            .unwrap()
            .get_mut(key)
            .and_then(|g| g.pending.take())
        {
            self.starts.lock().unwrap().push(request);
        }
    }
    fn grant(&self, key: &str) -> Option<Kind> {
        let mut map = self.grants.lock().unwrap();
        let g = map.get_mut(key)?;
        if g.created.elapsed().as_secs() >= 180 {
            return None;
        }
        g.created = Instant::now();
        Some(g.kind.clone())
    }
    fn live(&self) -> bool {
        self.desk.lock().ready(&self.session).is_ok()
    }
}

fn encoded_name(name: &str) -> String {
    url::form_urlencoded::byte_serialize(name.as_bytes())
        .collect::<String>()
        .replace('+', "%20")
        .replace('*', "%2A")
}

fn attachment(mut response: Response, name: &str) -> Response {
    // Older Android download managers only read the first filename parameter.
    // Keep its extension, without ambiguous quoting or percent escapes.
    let fallback: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || " ._-()".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    let value = format!(
        "attachment; filename=\"{fallback}\"; filename*=UTF-8''{}",
        encoded_name(name)
    );
    let h = response.headers_mut();
    h.insert(header::CONTENT_DISPOSITION, value.parse().unwrap());
    h.insert(
        header::CONTENT_TYPE,
        "application/octet-stream".parse().unwrap(),
    );
    response
}

// Merge overlapping retries, so requesting one range twice never marks the
// rest of the file as transferred.
#[derive(Default)]
struct Coverage {
    spans: Vec<(u64, u64)>,
    active: usize,
}
impl Coverage {
    fn add(&mut self, start: u64, end: u64) -> u64 {
        let left = self.spans.partition_point(|&(_, b)| b < start);
        let right = self.spans.partition_point(|&(a, _)| a <= end);
        let (mut lo, mut hi) = (start, end);
        for &(a, b) in &self.spans[left..right] {
            lo = lo.min(a);
            hi = hi.max(b);
        }
        self.spans.splice(left..right, [(lo, hi)]);
        self.spans.iter().map(|&(a, b)| b - a).sum()
    }
}

struct Sending {
    lan: Lan,
    key: String,
    file: Item,
    coverage: Arc<Mutex<Coverage>>,
    offset: u64,
    started: bool,
}
impl Sending {
    fn begin(&mut self) -> bool {
        let mut st = self.lan.desk.lock();
        let Ok(s) = st.ready(&self.lan.session) else {
            return false;
        };
        if s.sending.is_some() && s.http_key.as_ref() != Some(&self.key) {
            return false;
        }
        if !s.files.iter().any(|i| i.id == self.file.id) {
            return false;
        }
        let mut c = self.coverage.lock().unwrap();
        if c.spans.len() > 2048 {
            return false;
        }
        self.started = true;
        c.active += 1;
        s.http_key = Some(self.key.clone());
        s.sending = Some(Progress {
            file_id: Some(self.file.id.clone()),
            name: self.file.name.clone(),
            size: self.file.size,
            bytes: 0,
        });
        s.error = None;
        true
    }
    fn sent(&mut self, n: u64) -> std::io::Result<()> {
        let mut st = self.lan.desk.lock();
        let s = st
            .ready(&self.lan.session)
            .map_err(|_| std::io::Error::other("expired"))?;
        let bytes = self
            .coverage
            .lock()
            .unwrap()
            .add(self.offset, self.offset + n);
        self.offset += n;
        if let Some(p) = s.sending.as_mut() {
            p.bytes = bytes
        }
        s.activity = Instant::now();
        if bytes == self.file.size
            && let Some(item) = s.files.iter_mut().find(|i| i.id == self.file.id)
        {
            item.done = true
        }
        Ok(())
    }
}
impl Drop for Sending {
    fn drop(&mut self) {
        if !self.started {
            return;
        }
        let mut st = self.lan.desk.lock();
        let Ok(s) = st.ready(&self.lan.session) else {
            return;
        };
        if s.http_key.as_ref() != Some(&self.key) {
            return;
        }
        let mut c = self.coverage.lock().unwrap();
        c.active -= 1;
        if c.active == 0 {
            s.sending = None;
            s.http_key = None;
            s.seen = Instant::now()
        }
    }
}

async fn named_download(
    State(lan): State<Lan>,
    Param((key, name)): Param<(String, String)>,
    req: Request,
) -> Response {
    serve_download(lan, key, Some(name), req).await
}

async fn download(State(lan): State<Lan>, Param(key): Param<String>, req: Request) -> Response {
    serve_download(lan, key, None, req).await
}

async fn serve_download(lan: Lan, key: String, name: Option<String>, req: Request) -> Response {
    let Ok(permit) = lan.permits.clone().try_acquire_owned() else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    let Some(kind) = lan.grant(&key) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    // Never use the path suffix to select a file or override its extension.
    if name.as_deref().is_some_and(|n| n != kind.filename()) {
        return StatusCode::NOT_FOUND.into_response();
    }
    if let Kind::Archive(ids) = kind {
        if req.method() == Method::HEAD {
            return attachment(Body::empty().into_response(), "Portal.zip");
        }
        let Ok(mut zip) = files::Archive::start(&lan.desk, &lan.session, &ids) else {
            return StatusCode::CONFLICT.into_response();
        };
        let stream = async_stream::try_stream! {
            let _permit=permit;
            let mut buf=vec![0;128*1024];
            let mut first=true;
            loop {
                if !lan.live(){Err(std::io::Error::other("expired"))?}
                let n=zip.read(&mut buf).await.map_err(std::io::Error::other)?;
                if n==0{break}
                if first{lan.started(&key);first=false;}
                yield Bytes::copy_from_slice(&buf[..n]);
            }
        };
        return attachment(stream_body(stream).into_response(), "Portal.zip");
    }
    let Kind::File(file, coverage) = kind else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !lan
        .desk
        .lock()
        .ready(&lan.session)
        .is_ok_and(|s| s.files.iter().any(|f| f.id == file.id))
        || files::open(&file).await.is_err()
    {
        return StatusCode::GONE.into_response();
    }
    let head = req.method() == Method::HEAD;
    let mut service = ServeFile::new(&file.path).with_buf_chunk_size(128 * 1024);
    let Ok(result) = service.try_call(req).await else {
        return StatusCode::GONE.into_response();
    };
    let mut response = result.into_response();
    if !response.status().is_success() {
        return response;
    }
    response
        .headers_mut()
        .insert(header::ETAG, format!("\"{}\"", file.id).parse().unwrap());
    let response = attachment(response, &file.name);
    if head {
        return response;
    }
    let offset = crate::header(response.headers(), "content-range")
        .strip_prefix("bytes ")
        .and_then(|v| v.split_once('-'))
        .and_then(|(n, _)| n.parse().ok())
        .unwrap_or(0);
    let mut sending = Sending {
        lan,
        key,
        file,
        coverage,
        offset,
        started: false,
    };
    if !sending.begin() {
        return StatusCode::CONFLICT.into_response();
    }
    if sending.file.size == 0 {
        if sending.sent(0).is_ok() {
            sending.lan.started(&sending.key);
        }
        return response;
    }
    let (parts, body) = response.into_parts();
    let stream = async_stream::try_stream! {
        let _permit=permit;
        let mut first=true;
        let mut chunks=body.into_data_stream();
        while let Some(chunk)=chunks.next().await{
            let chunk=chunk.map_err(std::io::Error::other)?;
            sending.sent(chunk.len() as u64)?;
            if first && !chunk.is_empty(){sending.lan.started(&sending.key);first=false;}
            yield chunk;
        }
    };
    Response::from_parts(parts, stream_body(stream))
}
fn stream_body(
    stream: impl futures_util::Stream<Item = std::io::Result<Bytes>> + Send + 'static,
) -> Body {
    Body::from_stream(stream)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attachment_names_for_android() {
        for (name, fallback, encoded) in [
            ("report (1).zip", "report (1).zip", "report%20%281%29.zip"),
            ("报告 1.mp4", "__ 1.mp4", "%E6%8A%A5%E5%91%8A%201.mp4"),
            ("a%;+b.txt", "a___b.txt", "a%25%3B%2Bb.txt"),
        ] {
            let response = attachment(Body::empty().into_response(), name);
            assert_eq!(
                response.headers()[header::CONTENT_DISPOSITION],
                format!("attachment; filename=\"{fallback}\"; filename*=UTF-8''{encoded}")
            );
        }
    }

    #[test]
    fn coverage_counts_distinct_bytes() {
        let mut c = Coverage::default();
        assert_eq!(c.add(6, 10), 4);
        assert_eq!(c.add(0, 4), 8);
        assert_eq!(c.add(0, 4), 8);
        assert_eq!(c.add(2, 8), 10);
        assert_eq!(c.spans, [(0, 10)]);
    }

    #[tokio::test]
    async fn authorized_ranges_and_revocation() -> Result<()> {
        let Ok(std::net::IpAddr::V4(ip)) = local_ip_address::local_ip() else {
            return Ok(());
        };
        if !ip.is_private() {
            return Ok(());
        }
        let tmp = tempfile::tempdir()?;
        let desk = Station::new(Config {
            hostname: "QA".into(),
            base: "https://example.org/".parse()?,
            cache: tmp.path().into(),
        })?;
        let id = desk.begin()?;
        assert!(Server::start(&desk, &id, ip, ip).await.is_err());
        desk.approve(&id);
        let file = tmp.path().join("分 片.txt");
        fs::write(&file, b"abcdefghij")?;
        desk.share(&id, vec![file])?;
        let item = desk.view()["files"][0]["id"].as_str().unwrap().to_owned();
        let server = Server::start(&desk, &id, ip, ip).await?;
        let request = "01234567-0123-4567-89ab-0123456789ab";
        let cmd = json!({"op":"download","id":item,"request":request});
        assert!(server.issue(&json!({"op":"upload"})).is_err());
        assert!(
            server
                .issue(&json!({"op":"download","id":"../lock"}))
                .is_err()
        );
        let link = server.issue(&cmd)?["url"].as_str().unwrap().to_string();
        let client = reqwest::Client::builder().no_proxy().build()?;
        let named = server.issue(&json!({"op":"download","id":item,"named":true}))?["url"]
            .as_str()
            .unwrap()
            .to_owned();
        assert!(named.ends_with("/%E5%88%86%20%E7%89%87.txt"));
        assert_eq!(client.head(&named).send().await?.status(), 200);
        assert_eq!(
            client
                .get(named.replace(".txt", ".exe"))
                .send()
                .await?
                .status(),
            404
        );
        let head = client.head(&link).send().await?;
        assert_eq!(head.status(), 200);
        assert_eq!(head.headers()["accept-ranges"], "bytes");
        assert_eq!(head.headers()["content-length"], "10");
        assert!(
            head.headers()["content-disposition"]
                .to_str()?
                .contains("%20")
        );
        assert_eq!(
            client
                .get(&link)
                .header("origin", "https://other.example")
                .send()
                .await?
                .status(),
            403
        );
        assert_eq!(
            client
                .get(&link)
                .header("host", "other.example")
                .send()
                .await?
                .status(),
            403
        );
        assert_eq!(
            client
                .post(&link)
                .header("origin", "https://example.org")
                .send()
                .await?
                .status(),
            405
        );
        assert_eq!(
            client
                .get(&link)
                .header("range", "bytes=40-")
                .send()
                .await?
                .status(),
            416
        );
        assert!(server.take_starts().is_empty());
        let request = |range| client.get(&link).header("range", range).send();
        let (a, b) = tokio::try_join!(request("bytes=0-4"), request("bytes=5-9"))?;
        assert_eq!(a.status(), 206);
        assert_eq!(b.status(), 206);
        assert_eq!(a.headers()["content-range"], "bytes 0-4/10");
        assert_eq!(a.text().await?, "abcde");
        assert_eq!(b.text().await?, "fghij");
        assert_eq!(desk.view()["files"][0]["done"], true);
        assert_eq!(server.take_starts(), vec![cmd["request"].as_str().unwrap()]);
        let old = server.issue(&cmd)?["url"].as_str().unwrap().to_owned();
        let key = old.rsplit('/').next().unwrap();
        server
            .state
            .grants
            .lock()
            .unwrap()
            .get_mut(key)
            .unwrap()
            .created -= Duration::from_secs(181);
        assert_eq!(client.get(&old).send().await?.status(), 404);
        desk.revoke(&id, &item)?;
        assert_eq!(client.get(&link).send().await?.status(), 410);
        desk.end(&id);
        assert_eq!(client.get(&link).send().await?.status(), 403);
        Ok(())
    }
}
