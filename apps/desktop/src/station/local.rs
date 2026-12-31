// The invitation is consumed once. All subsequent control and upload requests
// require a different session token and the original client's private address.
use super::*;
use axum::{
    Json, Router,
    extract::{ConnectInfo, DefaultBodyLimit, Request, State},
    http::{HeaderMap, StatusCode},
    middleware::{self, Next},
    response::IntoResponse,
    routing::post,
};
use futures_util::StreamExt;
use std::net::{IpAddr, SocketAddr};
use tokio::sync::{OnceCell, watch};
type HttpResult<T> = std::result::Result<T, StatusCode>;

// RFC 6598 also covers carrier networks. Keep ordinary LAN interfaces
// first and do not accept a shared-space peer on a private LAN listener.
pub(super) fn shared(ip: Ipv4Addr) -> bool {
    matches!(ip.octets(), [100, 64..=127, _, _])
}

pub(super) fn compatible(local: Ipv4Addr, peer: Ipv4Addr) -> bool {
    (local.is_private() && peer.is_private()) || (shared(local) && shared(peer))
}

pub(super) fn addresses(preferred: Option<Ipv4Addr>) -> Vec<Ipv4Addr> {
    let interfaces = local_ip_address::list_afinet_netifas().unwrap_or_default();
    // HarmonyOS may deny netlink enumeration. A connected UDP socket resolves
    // the outgoing interface without sending a packet to this TEST-NET address.
    #[cfg(target_env = "ohos")]
    let interfaces = {
        let mut interfaces = interfaces;
        if let Ok(socket) = std::net::UdpSocket::bind("0.0.0.0:0")
            && socket.connect("192.0.2.1:9").is_ok()
            && let Ok(addr) = socket.local_addr()
        {
            interfaces.push(("route".into(), addr.ip()));
        }
        interfaces
    };
    // Cellular and virtual adapters can precede Wi-Fi in getifaddrs.
    #[cfg(any(target_os = "android", target_vendor = "apple", target_env = "ohos"))]
    let preferred = preferred.or_else(|| {
        interfaces.iter().find_map(|(name, addr)| match addr {
            IpAddr::V4(ip)
                if (name.starts_with("wlan") || (cfg!(target_vendor = "apple") && name.starts_with("en")))
                    && ip.is_private() => Some(*ip),
            _ => None,
        })
    });
    let mut ips = interfaces
        .into_iter()
        .filter_map(|(_, addr)| match addr {
            IpAddr::V4(ip) if ip.is_private() || shared(ip) => Some(ip),
            _ => None,
        })
        .collect::<Vec<_>>();
    let default = match local_ip_address::local_ip() {
        Ok(IpAddr::V4(ip)) if ip.is_private() || shared(ip) => {
            ips.push(ip);
            Some(ip)
        }
        _ => None,
    };
    ips.sort_unstable();
    ips.dedup();
    ips.sort_by_key(|&ip| (Some(ip) != preferred, shared(ip), Some(ip) != default));
    ips
}

struct Client {
    peer: Ipv4Addr,
    id: String,
    downloads: OnceCell<lan::Server>,
    reconnect: std::sync::OnceLock<String>,
}
// A disconnected, approved browser may request a new pairing. This credential
// never grants file access and is invalidated by any subsequent pairing.
struct Retry {
    peer: Ipv4Addr,
    key: String,
    created: Instant,
}
#[derive(Clone)]
struct Site {
    desk: Station,
    ip: Ipv4Addr,
    page: String,
    client: Arc<Mutex<Option<Arc<Client>>>>,
    retry: Arc<Mutex<Option<Retry>>>,
}
impl Site {
    fn authenticated(&self, peer: SocketAddr, h: &HeaderMap) -> HttpResult<Arc<Client>> {
        self.client
            .lock()
            .unwrap()
            .as_ref()
            .filter(|c| peer.ip() == c.peer && crate::header(h, "x-portal") == c.id)
            .cloned()
            .ok_or(StatusCode::FORBIDDEN)
    }
}
async fn join(
    State(site): State<Site>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
) -> HttpResult<Json<Value>> {
    let IpAddr::V4(ip) = peer.ip() else {
        return Err(StatusCode::FORBIDDEN);
    };
    let mut slot = site.client.lock().unwrap();
    let mut invite = site.desk.0.invite.lock().unwrap();
    let key = crate::header(&h, "x-portal");
    let mut retry = site.retry.lock().unwrap();
    let fresh = invite
        .as_ref()
        .and_then(|s| s.split_once("#lan-"))
        .is_some_and(|(page, token)| page == site.page && token == key);
    let reconnect = retry
        .as_ref()
        .is_some_and(|r| r.peer == ip && r.key == key && r.created.elapsed().as_secs() < 300);
    if slot.is_some() || key.len() != 64 || (!fresh && !reconnect) {
        return Err(StatusCode::CONFLICT);
    }
    let id = site
        .desk
        .begin()
        .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?;
    *retry = None;
    *invite = None;
    *slot = Some(Arc::new(Client {
        peer: ip,
        id: id.clone(),
        downloads: OnceCell::new(),
        reconnect: Default::default(),
    }));
    site.desk.0.online.store(2, Ordering::Relaxed);
    Ok(Json(json!({"session":id,"sendOnly":site.desk.0.send_only})))
}
async fn state(
    State(site): State<Site>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
) -> HttpResult<Json<Value>> {
    let client = site.authenticated(peer, &h)?;
    let mut view = {
        let mut st = site.desk.lock();
        let s = st
            .session
            .as_mut()
            .filter(|s| s.id == client.id)
            .ok_or(StatusCode::GONE)?;
        s.seen = Instant::now();
        s.view()
    };
    view.as_object_mut().unwrap().remove("id");
    if view["phase"] == "ready" && !site.desk.0.send_only {
        view["reconnect"] = json!(client.reconnect.get_or_init(random_id));
    }
    if let Some(server) = client.downloads.get() {
        view["starts"] = json!(server.take_starts());
    }
    Ok(Json(view))
}
async fn download(
    State(site): State<Site>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
    Json(cmd): Json<Value>,
) -> HttpResult<Json<Value>> {
    let c = site.authenticated(peer, &h)?;
    let server = c
        .downloads
        .get_or_try_init(|| lan::Server::start(&site.desk, &c.id, site.ip, c.peer))
        .await
        .map_err(|_| StatusCode::FORBIDDEN)?;
    server
        .issue(&cmd)
        .map(Json)
        .map_err(|_| StatusCode::CONFLICT)
}
async fn upload(
    State(site): State<Site>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    req: Request,
) -> HttpResult<StatusCode> {
    use tokio::time::timeout;
    let h = req.headers();
    let c = site.authenticated(peer, h)?;
    if site.desk.0.send_only {
        return Err(StatusCode::FORBIDDEN);
    }
    let size = crate::header(h, "x-size")
        .parse::<u64>()
        .map_err(|_| StatusCode::BAD_REQUEST)?;
    let raw = crate::header(h, "x-name");
    if raw.is_empty() || raw.len() > 4096 {
        return Err(StatusCode::BAD_REQUEST);
    }
    let name = url::form_urlencoded::parse(format!("n={raw}").as_bytes())
        .next()
        .ok_or(StatusCode::BAD_REQUEST)?
        .1
        .into_owned();
    let mut sink =
        files::Upload::start(&site.desk, &c.id, &name, size).map_err(|_| StatusCode::CONFLICT)?;
    if crate::header(h, "x-portal-text") == "1" {
        sink.mark_text();
    }
    let mut body = req.into_body().into_data_stream();
    while let Some(chunk) = timeout(Duration::from_secs(60), body.next())
        .await
        .map_err(|_| StatusCode::REQUEST_TIMEOUT)?
    {
        if site.desk.lock().ready(&c.id).is_err() {
            return Err(StatusCode::GONE);
        }
        sink.push(&chunk.map_err(|_| StatusCode::BAD_REQUEST)?)
            .await
            .map_err(|_| StatusCode::UNPROCESSABLE_ENTITY)?;
    }
    sink.finish()
        .await
        .map_err(|_| StatusCode::UNPROCESSABLE_ENTITY)?;
    Ok(StatusCode::NO_CONTENT)
}
async fn end(
    State(site): State<Site>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    h: HeaderMap,
) -> HttpResult<StatusCode> {
    let c = site.authenticated(peer, &h)?;
    site.desk.end(&c.id);
    Ok(StatusCode::NO_CONTENT)
}

impl Station {
    pub(super) fn refresh_addresses(&self, network: Network) -> Option<Ipv4Addr> {
        let ips = addresses(network.preferred);
        let selected = ips.first().copied();
        *self.0.addresses.lock().unwrap() = ips;
        selected
    }
    pub(super) async fn serve_http(
        &self,
        ip: Ipv4Addr,
        network: Network,
        mode: &mut watch::Receiver<Network>,
    ) -> Result<()> {
        let socket = tokio::net::TcpListener::bind((ip, 0)).await?;
        let host = socket.local_addr()?.to_string();
        let origin = format!("http://{host}");
        let path = format!("/s/{}", self.display_name());
        let page = format!("{origin}{path}");
        *self.0.local_origin.lock().unwrap() = Some(origin.clone());
        let site = Site {
            desk: self.clone(),
            ip,
            page: page.clone(),
            client: Default::default(),
            retry: Default::default(),
        };
        let api = Router::new()
            .route("/join", post(join))
            .route("/state", post(state))
            .route("/download", post(download))
            .route("/upload", post(upload))
            .route("/end", post(end))
            .layer(DefaultBodyLimit::max(4096))
            .with_state(site.clone());
        let app = crate::hub::entry()
            .nest("/portal", api)
            .layer(middleware::from_fn(
                move |ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request, next: Next| {
                    let h = req.headers();
                    let allowed = matches!(peer.ip(),IpAddr::V4(v) if compatible(ip, v))
                        && crate::header(h, "host") == host
                        && (!h.contains_key("origin") || crate::header(h, "origin") == origin)
                        && (!req.uri().path().starts_with("/s/") || req.uri().path() == path);
                    async move {
                        if !allowed {
                            return StatusCode::FORBIDDEN.into_response();
                        }
                        next.run(req).await
                    }
                },
            ))
            .layer(middleware::from_fn(crate::protect));
        let server = axum::serve(
            socket,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        );
        let mut issued = None;
        let mut tick = tokio::time::interval(Duration::from_millis(250));
        let mut interfaces = tokio::time::interval(Duration::from_secs(2));
        tokio::select! {
            result=std::future::IntoFuture::into_future(server)=>result?,
            _=mode.changed()=>{},
            _=async {
                loop {
                    tokio::select!{
                        _=interfaces.tick()=>if self.refresh_addresses(network)!=Some(ip){break},
                        _=tick.tick()=>{
                            let mut slot=site.client.lock().unwrap();
                            if let Some(client) = slot.as_ref(){
                                if self.lock().session.is_some(){continue}
                                *site.retry.lock().unwrap() = client.reconnect.get().map(|key| Retry {
                                    peer: client.peer, key: key.clone(), created: Instant::now(),
                                });
                                *slot=None;
                                issued=None;
                            }
                            if issued.is_none_or(|t:Instant|t.elapsed().as_secs()>=300){
                                let mut invite=self.0.invite.lock().unwrap();
                                if *self.0.network.borrow()!=network {break}
                                *invite=Some(format!("{page}#lan-{}",random_id()));
                                issued=Some(Instant::now());
                                self.0.online.store(1,Ordering::Relaxed);
                            }
                        }
                    }
                }
            }=>{}
        }
        *self.0.invite.lock().unwrap() = None;
        self.close();
        Ok(())
    }
}

#[cfg(test)]
mod shared_address_tests {
    use super::*;
    #[test]
    fn shared_boundaries_and_listener_scope() {
        let tail = Ipv4Addr::new(100, 64, 0, 1);
        for (second, expected) in [(63, false), (64, true), (127, true), (128, false)] {
            assert_eq!(compatible(tail, Ipv4Addr::new(100, second, 255, 254)), expected);
        }
        assert!(!compatible(Ipv4Addr::new(192, 168, 1, 1), tail));
        assert!(!compatible(tail, Ipv4Addr::new(8, 8, 8, 8)));
    }
}
