use super::*;
use axum::{
    Router,
    extract::{ConnectInfo, Path},
    http::{HeaderMap, StatusCode},
    routing::get,
};
use files::Upload;
use std::net::{IpAddr, Ipv4Addr};
use tokio::{
    sync::mpsc,
    time::{sleep, timeout},
};
use webrtc::{
    api::{APIBuilder, setting_engine::SettingEngine},
    data_channel::{
        RTCDataChannel, data_channel_message::DataChannelMessage,
        data_channel_state::RTCDataChannelState,
    },
    ice::{mdns::MulticastDnsMode, network_type::NetworkType},
    peer_connection::{RTCPeerConnection, sdp::session_description::RTCSessionDescription},
};

const BLOCK: usize = 16 * 1024;
const WAIT: Duration = Duration::from_secs(12);
struct Peer {
    pc: RTCPeerConnection,
    dc: Arc<RTCDataChannel>,
    incoming: mpsc::Receiver<DataChannelMessage>,
    remote: Ipv4Addr,
    outgoing: Option<String>,
}

fn field<'a>(s: &'a str, key: &str) -> Result<&'a str> {
    s.lines()
        .find_map(|l| l.strip_prefix(key))
        .context("missing SDP field")
}

// Encode only the single UDP host candidate, credentials and DTLS fingerprint.
// The fragment is never sent in the HTTP request for the public page.
fn invite(sdp: &str, ip: Ipv4Addr, port: u16, key: &str) -> Result<String> {
    let candidate = field(sdp, "a=candidate:")?
        .split_whitespace()
        .collect::<Vec<_>>();
    ensure!(candidate.len() >= 8 && candidate[4] == ip.to_string() && candidate[7] == "host");
    let fp = field(sdp, "a=fingerprint:sha-256 ")?.replace(':', "");
    let user = field(sdp, "a=ice-ufrag:")?;
    let password = field(sdp, "a=ice-pwd:")?;
    Ok(format!(
        "1~{ip}~{}~{user}~{password}~{fp}~{port}~{key}",
        candidate[5]
    ))
}

// Never accept arbitrary SDP or remote candidates. ICE learns the peer via
// authenticated connectivity checks. Only the replying private IP may pair.
fn answer(value: &str) -> Result<RTCSessionDescription> {
    let mut parts = value.split('~');
    let user = parts.next().context("user")?;
    let pass = parts.next().context("password")?;
    let fp = parts.next().context("fingerprint")?;
    let role = parts.next().context("role")?;
    ensure!(parts.next().is_none() && matches!(role, "active" | "passive"));
    ensure!((4..=256).contains(&user.len()) && (22..=256).contains(&pass.len()));
    for s in [user, pass] {
        ensure!(
            s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/'))
        );
    }
    ensure!(fp.len() == 64 && fp.bytes().all(|b| b.is_ascii_hexdigit()));
    let hash = (0..64)
        .step_by(2)
        .map(|i| &fp[i..i + 2])
        .collect::<Vec<_>>()
        .join(":");
    Ok(RTCSessionDescription::answer(format!(
        "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\nc=IN IP4 0.0.0.0\r\na=mid:0\r\na=ice-ufrag:{user}\r\na=ice-pwd:{pass}\r\na=fingerprint:sha-256 {hash}\r\na=setup:{role}\r\na=sctp-port:5000\r\n"
    ))?)
}

// WebKit may discard the phone page on a 204 LAN navigation. Look up only
// the current random mailbox. No device name, offer or ICE is posted here.
async fn fallback(base: &url::Url, key: &str) -> (Ipv4Addr, RTCSessionDescription) {
    use aes_gcm::{Aes128Gcm, KeyInit, Nonce, aead::Aead};
    use sha2::{Digest, Sha256};
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .redirect(reqwest::redirect::Policy::none())
        .build()
    else {
        return std::future::pending().await;
    };
    let url = base.join("pair").unwrap();
    let owner = hex::encode(Sha256::digest(format!("take:{key}")));
    let id = hex::encode(Sha256::digest(format!("id:{key}")));
    let cipher = Aes128Gcm::new_from_slice(&hex::decode(key).unwrap()).unwrap();
    loop {
        sleep(Duration::from_secs(2)).await;
        if let Ok(response) = client
            .post(url.clone())
            .json(&json!({"op":"take","id":id,"owner":owner}))
            .send()
            .await
            && response.status().is_success()
            && response.content_length().is_some_and(|len| len <= 3100)
            && let Ok(envelope) = response.json::<String>().await
            && let Ok(bytes) = hex::decode(envelope)
            && bytes.len() > 28
            && let Ok(reply) = cipher.decrypt(Nonce::from_slice(&bytes[..12]), &bytes[12..])
            && let Ok(text) = std::str::from_utf8(&reply)
            && let Ok(sdp) = answer(text)
        {
            return (Ipv4Addr::UNSPECIFIED, sdp);
        }
    }
}

impl Station {
    pub async fn run(self) {
        let mut mode = self.0.network.subscribe();
        loop {
            let network = *mode.borrow_and_update();
            if let Some(ip) = self.refresh_addresses(network) {
                let result = if network.local {
                    self.serve_http(ip, network, &mut mode).await
                } else {
                    self.0.local_origin.lock().unwrap().take();
                    self.clone().listen(ip, &mut mode).await
                };
                if let Err(e) = result {
                    eprintln!("Portal LAN: {e}");
                }
            }
            *self.0.invite.lock().unwrap() = None;
            self.0.nearby.lock().unwrap().clear();
            #[cfg(feature = "mobile")]
            if let Some(service) = self.0.bonjour.get() {
                service.lock().unwrap().take();
            }
            #[cfg(feature = "nearby")]
            {
                *self.0.dialing.lock().unwrap() = None;
                *self.0.dial.lock().unwrap() = None;
            }
            self.0.online.store(3, Ordering::Relaxed);
            if network == *self.0.network.borrow() && !mode.has_changed().unwrap_or(false) {
                tokio::select! {
                    _ = sleep(Duration::from_secs(2)) => (),
                    _ = mode.changed() => (),
                }
            }
        }
    }

    async fn listen(
        self,
        ip: Ipv4Addr,
        mode: &mut tokio::sync::watch::Receiver<Network>,
    ) -> Result<()> {
        use std::net::SocketAddr;
        let network = *mode.borrow();
        let socket = tokio::net::TcpListener::bind((ip, 0)).await?;
        let addr = socket.local_addr()?;
        let (tx, mut rx) = mpsc::channel(1);
        let active = Arc::new(Mutex::new(None::<String>));
        let token = active.clone();
        let entry = crate::public_link(&self.0.cfg.base, &self.display_name())?;
        let app = Router::new()
            .route(
                "/portal/answer/{key}/{reply}",
                get(
                    move |ConnectInfo(peer): ConnectInfo<SocketAddr>,
                          headers: HeaderMap,
                          Path((key, reply)): Path<(String, String)>| async move {
                        let IpAddr::V4(remote) = peer.ip() else {
                            return StatusCode::FORBIDDEN;
                        };
                        if !local::compatible(ip, remote)
                            || crate::header(&headers, "host") != addr.to_string()
                            || !matches!(crate::header(&headers, "sec-fetch-mode"), "" | "navigate")
                        {
                            return StatusCode::FORBIDDEN;
                        }
                        let mut guard = token.lock().unwrap();
                        if guard.as_ref() == Some(&key)
                            && let Ok(sdp) = answer(&reply)
                            && tx.try_send((remote, sdp)).is_ok()
                        {
                            *guard = None;
                        }
                        // A top-level 204 keeps the HTTPS page and its PeerConnection alive.
                        StatusCode::NO_CONTENT
                    },
                ),
            )
            .layer(axum::middleware::from_fn(crate::protect));
        #[cfg(feature = "nearby")]
        let instance = random_id()[..16].to_owned();
        #[cfg(feature = "nearby")]
        let _discovery = {
            let start = || {
                discovery::start(&self, ip, addr.port(), instance.clone())
                    .map_err(|e| eprintln!("mDNS: {e}"))
                    .ok()
            };
            #[cfg(feature = "mobile")]
            if let Some(service) = self.0.bonjour.get() {
                *service.lock().unwrap() = Some((instance.clone(), addr.port()));
                None
            } else {
                start()
            }
            #[cfg(not(feature = "mobile"))]
            start()
        };
        #[cfg(feature = "nearby")]
        let app = {
            let station = self.clone();
            app.route(
                "/portal/invite/{instance}",
                get(
                    move |ConnectInfo(peer): ConnectInfo<SocketAddr>,
                          headers: HeaderMap,
                          Path(request): Path<String>| async move {
                        if request != instance
                            || !matches!(peer.ip(),IpAddr::V4(v) if local::compatible(ip, v))
                            || crate::header(&headers, "host") != addr.to_string()
                            || crate::header(&headers, "x-portal") != "2"
                            || headers.contains_key("origin")
                            || station.0.send_only
                        {
                            return Err(StatusCode::FORBIDDEN);
                        }
                        station
                            .invite_url()
                            .and_then(|s| s.split_once('#').map(|(_, v)| v.to_owned()))
                            .ok_or(StatusCode::CONFLICT)
                    },
                ),
            )
        };
        let (_dial_tx, mut dial_rx) = mpsc::channel::<Nearby>(1);
        #[cfg(feature = "nearby")]
        {
            *self.0.dial.lock().unwrap() = Some(_dial_tx.clone());
        }
        let serve = axum::serve(
            socket,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        );
        tokio::select! {
            result=std::future::IntoFuture::into_future(serve)=>result?,
            result=async {
                let mut next = None;
                loop {
                    let (mut peer, key) = match next.take() {
                        Some(prepared) => prepared,
                        None => (Peer::new(ip).await?, random_id()[..32].to_owned()),
                    };
                    let sdp=peer.pc.local_description().await.context("missing offer")?;
                    let mut url=entry.clone();
                    url.set_fragment(Some(&invite(&sdp.sdp,ip,addr.port(),&key)?));
                    while rx.try_recv().is_ok(){}
                    *active.lock().unwrap()=Some(key.clone());
                    {
                        let mut current=self.0.invite.lock().unwrap();
                        if !mode.has_changed()? { *current=Some(url.to_string()); }
                    }
                    self.0.online.store(1,Ordering::Relaxed);
                    let mut target=None;
                    let reply=tokio::select!{
                        biased;
                        _=mode.changed()=>{
                            *active.lock().unwrap()=None;
                            peer.pc.close().await?;
                            return Ok::<(),anyhow::Error>(())
                        },
                        Some(v)=dial_rx.recv()=>{target=Some(v);None},
                        v=rx.recv()=>v,
                        remote=fallback(&self.0.cfg.base,&key) => Some(remote),
                        _=sleep(Duration::from_secs(300))=>None,
                        _=async {while self.refresh_addresses(network)==Some(ip){sleep(Duration::from_secs(2)).await}}=>{
                            peer.pc.close().await?;
                            return Ok::<(),anyhow::Error>(())
                        }
                    };
                    *active.lock().unwrap()=None;
                    *self.0.invite.lock().unwrap()=None;
                    #[cfg(feature="nearby")]
                    if let Some(target)=target{
                        peer.pc.close().await?;
                        self.0.online.store(0,Ordering::Relaxed);
                        let result=Peer::dial(ip,target).await;
                        match result {
                            Ok(peer)=>{
                                self.0.online.store(2,Ordering::Relaxed);
                                peer.run(self.clone(), None).await;
                            },
                            Err(_)=>*self.0.dial_error.lock().unwrap()=Some("无法连接，请重试".into()),
                        }
                        *self.0.dialing.lock().unwrap()=None;
                        continue;
                    }
                    #[cfg(not(feature="nearby"))]
                    let _=target;
                    if let Some((remote,sdp))=reply{
                        self.0.online.store(2,Ordering::Relaxed);
                        peer.remote=remote;
                        if peer.pc.set_remote_description(sdp).await.is_ok(){
                            next = peer.run(self.clone(), Some(addr.port())).await;
                            continue;
                        }
                    }
                    peer.pc.close().await?;
                }
            }=>result?
        }
        Ok(())
    }
}

impl Peer {
    async fn connection(ip: Ipv4Addr) -> Result<RTCPeerConnection> {
        let mut config = SettingEngine::default();
        config.set_network_types(vec![NetworkType::Udp4]);
        config.set_ice_multicast_dns_mode(MulticastDnsMode::Disabled);
        config.set_ip_filter(Box::new(move |addr| addr == IpAddr::V4(ip)));
        let pc = APIBuilder::new()
            .with_setting_engine(config)
            .build()
            .new_peer_connection(Default::default())
            .await?;
        Ok(pc)
    }
    async fn new(ip: Ipv4Addr) -> Result<Self> {
        let pc = Self::connection(ip).await?;
        let dc = pc
            .create_data_channel(
                "portal-v1",
                Some(
                    webrtc::data_channel::data_channel_init::RTCDataChannelInit {
                        protocol: Some("portal-http-v1".into()),
                        ..Default::default()
                    },
                ),
            )
            .await?;
        let (messages, incoming) = mpsc::channel(64);
        dc.on_message(Box::new(move |msg| {
            let sink = messages.clone();
            Box::pin(async move {
                let _ = sink.send(msg).await;
            })
        }));
        let mut done = pc.gathering_complete_promise().await;
        pc.set_local_description(pc.create_offer(None).await?)
            .await?;
        timeout(Duration::from_secs(4), done.recv()).await?;
        Ok(Self {
            pc,
            dc,
            incoming,
            remote: Ipv4Addr::UNSPECIFIED,
            outgoing: None,
        })
    }
}
async fn control(dc: &RTCDataChannel, v: Value) -> Result<()> {
    let data = v.to_string();
    ensure!(data.len() <= BLOCK);
    timeout(WAIT, dc.send_text(data)).await??;
    Ok(())
}
async fn local_pair(pc: &RTCPeerConnection) -> Option<(Ipv4Addr, Ipv4Addr)> {
    let p = pc
        .dtls_transport()
        .ice_transport()
        .get_selected_candidate_pair()
        .await?;
    let local = p.local.address.parse::<Ipv4Addr>().ok()?;
    let peer = p.remote.address.parse::<Ipv4Addr>().ok()?;
    local::compatible(local, peer).then_some((local, peer))
}
impl Peer {
    async fn run(mut self, desk: Station, port: Option<u16>) -> Option<(Peer, String)> {
        let mut next = None;
        let _result = self.connect(&desk, port, &mut next).await;
        #[cfg(feature = "nearby")]
        if self.outgoing.is_some() && _result.is_err() {
            *desk.0.dial_error.lock().unwrap() = Some("无法连接，请重试".into());
        }
        let _ = self.pc.close().await;
        next
    }
    async fn connect(
        &mut self,
        desk: &Station,
        port: Option<u16>,
        next: &mut Option<(Peer, String)>,
    ) -> Result<()> {
        let dc = self.dc.clone();
        timeout(WAIT, async {
            while dc.ready_state() != RTCDataChannelState::Open {
                sleep(Duration::from_millis(20)).await
            }
        })
        .await?;
        let pair = local_pair(&self.pc).await.context("仅支持局域网")?;
        ensure!(self.remote.is_unspecified() || pair.1 == self.remote);
        // A quick re-pair can finish ICE before the previous request cooldown ends.
        let previous = desk.lock().last_request;
        if let Some(last) = previous {
            sleep(Duration::from_secs(3).saturating_sub(last.elapsed())).await;
            ensure!(dc.ready_state() == RTCDataChannelState::Open);
        }
        let id = desk.begin()?;
        #[cfg(feature = "nearby")]
        if self.outgoing.is_some() {
            *desk.0.dialing.lock().unwrap() = None;
        }
        let result = self.session(desk, &id, &dc, pair, port, next).await;
        desk.end(&id);
        let _ = control(&dc, json!({"op":"ended"})).await;
        result
    }
    async fn session(
        &mut self,
        d: &Station,
        id: &str,
        dc: &RTCDataChannel,
        pair: (Ipv4Addr, Ipv4Addr),
        port: Option<u16>,
        next: &mut Option<(Peer, String)>,
    ) -> Result<()> {
        ensure!(dc.protocol() == "portal-http-v1");
        let mut server = None;
        let mut reconnect = None;
        let mut tick = tokio::time::interval(Duration::from_millis(350));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut last_state = Value::Null;
        let mut last_files = Value::Null;
        let mut upload: Option<Upload> = None;
        let mut blocks = 0usize;
        #[cfg(feature = "nearby")]
        let mut native = Native::new(d, id, dc, self.outgoing.as_deref()).await?;
        #[cfg(not(feature = "nearby"))]
        let _ = &self.outgoing;
        loop {
            tokio::select! {
                _=tick.tick()=>{
                    ensure!(dc.ready_state()==RTCDataChannelState::Open && local_pair(&self.pc).await==Some(pair));
                    let mut state={
                        let st=d.lock();
                        let Some(s)=st.session.as_ref().filter(|s|s.id==id) else{return Ok(())};
                        s.view()
                    };
                    if state["id"]!=id {return Ok(())}
                    if state["phase"]=="ready" && server.is_none(){
                        server=Some(lan::Server::start(d,id,pair.0,pair.1).await?);
                        // Send the next one-use offer only through the approved channel.
                        // It becomes active after this peer closes, never during this session.
                        if let Some(port) = port && !d.0.send_only && let Ok(prepared) = Peer::new(pair.0).await {
                            let key = random_id()[..32].to_owned();
                            if let Some(sdp) = prepared.pc.local_description().await
                                && let Ok(offer) = invite(&sdp.sdp, pair.0, port, &key) {
                                reconnect = Some(offer);
                                *next = Some((prepared, key));
                            } else {
                                let _ = prepared.pc.close().await;
                            }
                        }
                    }
                    if let Some(offer) = &reconnect {
                        state["reconnect"] = json!(offer);
                    }
                    if let Some(srv)=&server{
                        for request in srv.take_starts(){
                            control(dc,json!({"op":"downloadStarted","request":request})).await?;
                        }
                    }
                    #[cfg(feature="nearby")]
                    native.tick(dc).await?;
                    state["downloadEvents"]=json!(true);
                    state["http"]=json!(true);
                    state["sendOnly"]=json!(d.0.send_only);
                    state["op"]=json!("state");
                    state.as_object_mut().unwrap().remove("id");
                    let files=state["files"].take();
                    if state!=last_state{
                        control(dc,state.clone()).await?;
                        last_state=state;
                    }
                    // Bound the largest control frame even for 1,000 long names.
                    if files!=last_files{
                        let items=files.as_array().unwrap();
                        control(dc,json!({"op":"list","count":items.len()})).await?;
                        for batch in items.chunks(8){
                            // Inline snippets can exceed the frame budget in groups of eight.
                            let width = if batch.iter().any(|i| i["text"].is_string()) { 1 } else { 8 };
                            for group in batch.chunks(width) {
                                control(dc,json!({"op":"items","items":group})).await?;
                            }
                        }
                        last_files=files;
                    }
                }
                msg=self.incoming.recv()=>{
                    let msg=msg.context("closed")?;
                    ensure!(msg.data.len()<=BLOCK);
                    if !msg.is_string{
                        if let Some(u)=upload.as_mut(){
                            ensure!(!msg.data.is_empty());
                            if u.push(&msg.data).await.is_err(){
                                if let Ok(s)=d.lock().ready(id){s.save_failed=true;}
                                upload=None;
                                control(dc,json!({"op":"uploadError","error":"写入失败，请检查磁盘空间"})).await?;
                            }else{
                                blocks+=1;
                                if blocks%8==0{control(dc,json!({"op":"uploadCredit","n":8})).await?;}
                            }
                        }
                        continue
                    }
                    let cmd:Value=serde_json::from_slice(&msg.data)?;
                    let op=cmd["op"].as_str().unwrap_or("");
                    if matches!(op,"end"|"ended"){return Ok(())}
                    #[cfg(feature="nearby")]
                    native.receive(d,id,pair.1,&cmd)?;
                    {
                        let mut lock=d.lock();
                        let s=lock.session.as_mut().filter(|s|s.id==id).context("expired")?;
                        s.seen=Instant::now();
                        if !s.ready || op=="ping"{continue}
                    }
                    match op{
                        "upload" if d.0.send_only=>{
                            control(dc,json!({"op":"uploadError","error":"仅支持下载"})).await?;
                        }
                        "upload" if upload.is_none()=>{
                            let name=cmd["name"].as_str().context("name")?;
                            let size=cmd["size"].as_u64().context("size")?;
                            let result = Upload::start(d,id,name,size);
                            if let Ok(s)=d.lock().ready(id){s.save_failed=result.is_err();}
                            match result{
                                Ok(mut u)=>{if cmd["snippet"] == true { u.mark_text(); } upload=Some(u);blocks=0; control(dc,json!({"op":"uploadCredit","n":32})).await?;}
                                Err(e)=>control(dc,json!({"op":"uploadError","error":e.to_string()})).await?
                            }
                        }
                        "abortUpload"=>upload=None,
                        "finish" if upload.is_some()=>{
                            let result=upload.take().unwrap().finish().await;
                            if let Ok(s)=d.lock().ready(id){s.save_failed=result.is_err();}
                            let reply=match result{
                                Ok(())=>json!({"op":"uploaded"}),
                                Err(e)=>json!({"op":"uploadError","error":e.to_string()})
                            };
                            control(dc,reply).await?;
                        }
                        "download"=>{
                            let reply=match server.as_ref(){
                                Some(srv)=>srv.issue(&cmd).unwrap_or_else(|e|json!({"op":"downloadError","error":e.to_string()})),
                                None=>json!({"op":"downloadError","error":"请刷新设备页面后重新连接"}),
                            };
                            control(dc,reply).await?;
                        }
                        _=>{}
                    }
                }
            }
        }
    }
}

#[cfg(feature = "nearby")]
impl Peer {
    async fn dial(ip: Ipv4Addr, target: Nearby) -> Result<Self> {
        let pc = Self::connection(ip).await?;
        let result = timeout(WAIT, Self::join(&pc, &target)).await;
        if let Ok(Ok((dc, incoming))) = result {
            return Ok(Self {
                pc,
                dc,
                incoming,
                remote: *target.address.ip(),
                outgoing: Some(target.name),
            });
        }
        pc.close().await?;
        anyhow::bail!("connection failed")
    }

    async fn join(
        pc: &RTCPeerConnection,
        target: &Nearby,
    ) -> Result<(Arc<RTCDataChannel>, mpsc::Receiver<DataChannelMessage>)> {
        let client = direct::client()?;
        let base = format!("http://{}", target.address);
        let text = if let Some(token) = &target.invitation {
            token.clone()
        } else {
            let r = client
                .get(format!("{base}/portal/invite/{}", target.instance))
                .header("x-portal", "2")
                .send()
                .await?;
            ensure!(r.status() == 200 && r.content_length().is_some_and(|n| n <= 1024));
            r.text().await?
        };
        let fields = text.split('~').collect::<Vec<_>>();
        let ["1", host, udp, user, pwd, fp, port, key] = fields.as_slice() else {
            anyhow::bail!("invite")
        };
        let udp = udp.parse::<u16>()?;
        ensure!(
            udp > 0
                && host.parse::<Ipv4Addr>()? == *target.address.ip()
                && port.parse::<u16>()? == target.address.port()
        );
        ensure!(key.len() == 32 && key.bytes().all(|b| b.is_ascii_hexdigit()));
        let auth = answer(&format!("{user}~{pwd}~{fp}~active"))?;
        let offer = RTCSessionDescription::offer(format!(
            "{}a=candidate:1 1 udp 2130706431 {host} {udp} typ host\r\n",
            auth.sdp.replace("a=setup:active", "a=setup:actpass")
        ))?;
        let (send, mut recv) = mpsc::channel(1);
        pc.on_data_channel(Box::new(move |dc| {
            let send = send.clone();
            Box::pin(async move {
                if dc.label() != "portal-v1" || dc.protocol() != "portal-http-v1" {
                    return;
                }
                let (tx, rx) = mpsc::channel(64);
                dc.on_message(Box::new(move |msg| {
                    let tx = tx.clone();
                    Box::pin(async move {
                        let _ = tx.send(msg).await;
                    })
                }));
                let _ = send.try_send((dc, rx));
            })
        }));
        pc.set_remote_description(offer).await?;
        let ans = pc.create_answer(None).await?;
        let s = &ans.sdp;
        let reply = format!(
            "{}~{}~{}~{}",
            field(s, "a=ice-ufrag:")?,
            field(s, "a=ice-pwd:")?,
            field(s, "a=fingerprint:sha-256 ")?.replace(':', ""),
            field(s, "a=setup:")?
        );
        pc.set_local_description(ans).await?;
        let r = client
            .get(format!("{base}/portal/answer/{key}/{reply}"))
            .send()
            .await?;
        ensure!(r.status() == 204);
        recv.recv().await.context("missing channel")
    }
}

#[cfg(feature = "nearby")]
struct Native {
    tx: mpsc::Sender<direct::Request>,
    requests: mpsc::Receiver<direct::Request>,
    pending: Option<direct::Request>,
    incoming: Vec<Value>,
    count: usize,
    active: bool,
    ping: Instant,
}

#[cfg(feature = "nearby")]
impl Native {
    async fn new(d: &Station, id: &str, dc: &RTCDataChannel, target: Option<&str>) -> Result<Self> {
        let (tx, requests) = mpsc::channel(1);
        if let Some(name) = target {
            d.attach(id, name, true, tx.clone())?;
            control(dc, json!({"op":"desktop","name":d.display_name()})).await?;
        }
        Ok(Self {
            tx,
            requests,
            pending: None,
            incoming: vec![],
            count: 0,
            active: target.is_some(),
            ping: Instant::now(),
        })
    }
    async fn tick(&mut self, dc: &RTCDataChannel) -> Result<()> {
        if !self.active {
            return Ok(());
        }
        if self.ping.elapsed() >= Duration::from_secs(5) {
            control(dc, json!({"op":"ping"})).await?;
            self.ping = Instant::now();
        }
        if self.pending.as_ref().is_some_and(|p| p.result.is_closed()) {
            self.pending = None
        }
        if self.pending.is_none()
            && let Ok(request) = self.requests.try_recv()
        {
            control(dc, json!({"op":"download","id":request.file})).await?;
            self.pending = Some(request);
        }
        Ok(())
    }
    fn receive(&mut self, d: &Station, id: &str, peer: Ipv4Addr, msg: &Value) -> Result<()> {
        if msg["op"] == "desktop" && !self.active && !d.0.send_only {
            d.attach(
                id,
                msg["name"].as_str().context("name")?,
                false,
                self.tx.clone(),
            )?;
            self.active = true;
        }
        if !self.active {
            return Ok(());
        }
        let mut st = d.lock();
        let s = st
            .session
            .as_mut()
            .filter(|s| s.id == id)
            .context("ended")?;
        let link = s.desktop.as_mut().context("desktop")?;
        match msg["op"].as_str().unwrap_or_default() {
            "state" if link.outgoing && !s.ready => {
                let code = msg["code"].as_str().context("code")?;
                ensure!(code.len() == 4 && code.bytes().all(|b| b.is_ascii_digit()));
                s.code = code.into();
                if msg["phase"] == "ready" {
                    s.ready = true;
                    s.activity = Instant::now();
                }
            }
            "list" if s.ready => {
                self.count = msg["count"].as_u64().context("count")? as usize;
                ensure!(self.count <= 500);
                self.incoming.clear();
                if self.count == 0 {
                    link.remote.clear();
                }
            }
            "items" if s.ready => {
                for item in msg["items"].as_array().context("items")? {
                    let key = item["id"].as_str().context("key")?;
                    ensure!(
                        key.len() == 64
                            && key.bytes().all(|v| v.is_ascii_hexdigit())
                            && self.incoming.len() < self.count
                    );
                    let name = files::safe(item["name"].as_str().context("name")?);
                    let size = item["size"].as_u64().context("size")?;
                    let mut entry = json!({"id":key,"name":name,"size":size,"source":"remote"});
                    if let Some(text) = item["text"].as_str()
                        && size <= 4096
                        && size == text.len() as u64
                    {
                        entry["text"] = json!(text);
                    }
                    self.incoming.push(entry);
                }
                if self.incoming.len() == self.count {
                    link.remote = std::mem::take(&mut self.incoming);
                    self.count = 0;
                }
            }
            "downloadUrl" if s.ready => {
                if let Some(request) = self.pending.take()
                    && msg["id"] == request.file
                {
                    let _ = request.result.send(direct::grant(msg, peer)?);
                }
            }
            "downloadError" => self.pending = None,
            "upload" => anyhow::bail!("unexpected upload"),
            _ => {}
        }
        Ok(())
    }
}
