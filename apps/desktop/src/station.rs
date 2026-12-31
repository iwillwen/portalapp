use crate::{random_id, valid_hostname};
use anyhow::{Context, Result, ensure};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicU8, Ordering},
    },
    time::{Duration, Instant, SystemTime},
};
#[cfg(feature = "nearby")]
mod direct;
#[cfg(feature = "nearby")]
mod discovery;
mod downloads;
mod files;
mod lan;
mod local;
mod rtc;
use std::net::Ipv4Addr;
#[derive(Clone, Copy, Default, PartialEq)]
struct Network {
    local: bool,
    preferred: Option<Ipv4Addr>,
}

pub struct Config {
    pub hostname: String,
    pub base: url::Url,
    pub cache: PathBuf,
}
#[derive(Clone)]
pub struct Station(Arc<Inner>);
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Nearby {
    pub name: String,
    address: std::net::SocketAddrV4,
    instance: String,
    invitation: Option<String>,
}
struct Inner {
    display: Mutex<Option<String>>,
    cfg: Config,
    send_only: bool,
    _lock: fs::File,
    state: Mutex<DeskState>,
    online: AtomicU8,
    network: tokio::sync::watch::Sender<Network>,
    addresses: Mutex<Vec<Ipv4Addr>>,
    local_origin: Mutex<Option<String>>,
    invite: Mutex<Option<String>>,
    nearby: Mutex<Vec<Nearby>>,
    #[cfg(feature = "nearby")]
    browsing: tokio::sync::watch::Sender<bool>,
    #[cfg(feature = "mobile")]
    bonjour: std::sync::OnceLock<Mutex<Option<(String, u16)>>>,
    #[cfg(feature = "nearby")]
    dial: Mutex<Option<tokio::sync::mpsc::Sender<Nearby>>>,
    #[cfg(feature = "nearby")]
    dialing: Mutex<Option<String>>,
    #[cfg(feature = "nearby")]
    dial_error: Mutex<Option<String>>,
    wake: tokio::sync::Notify,
}
#[derive(Default)]
struct DeskState {
    downloads: Option<PathBuf>,
    session: Option<Session>,
    last_request: Option<Instant>,
}
#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Source {
    Phone,
    Computer,
}
#[derive(Clone, Serialize)]
pub struct Item {
    source: Source,
    pub id: String,
    pub name: String,
    pub size: u64,
    pub done: bool,
    #[serde(skip)]
    path: PathBuf,
    #[serde(skip)]
    modified: SystemTime,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    #[serde(skip)]
    _temporary: Option<Arc<tempfile::TempPath>>,
}
#[derive(Clone, Serialize)]
struct Progress {
    #[serde(skip_serializing_if = "Option::is_none")]
    file_id: Option<String>,
    name: String,
    size: u64,
    bytes: u64,
}
struct Session {
    #[cfg(feature = "nearby")]
    desktop: Option<direct::Link>,
    id: String,
    code: String,
    created: Instant,
    ready: bool,
    activity: Instant,
    seen: Instant,
    // Append on commit so both clients see the same order, even for concurrent additions.
    files: Vec<Item>,
    receiving: Option<Progress>,
    sending: Option<Progress>,
    http_key: Option<String>,
    dir: Arc<tempfile::TempDir>,
    error: Option<String>,
    save_failed: bool,
}
impl Session {
    fn expired(&self) -> bool {
        if !self.ready {
            return self.created.elapsed().as_secs() >= 60;
        }
        let transferring = self.receiving.is_some() || self.sending.is_some();
        self.activity.elapsed().as_secs() >= if transferring { 120 } else { 600 }
            || (!transferring && self.seen.elapsed().as_secs() >= 90)
    }
    fn view(&self) -> Value {
        json!({"phase":if self.ready{"ready"}else{"pending"},"id":self.id,"code":self.code,"seconds":60u64.saturating_sub(self.created.elapsed().as_secs()),"files":self.files,"receiving":self.receiving,"sending":self.sending,"downloadError":self.error})
    }
}
impl DeskState {
    fn ready(&mut self, id: &str) -> Result<&mut Session> {
        self.session
            .as_mut()
            .filter(|s| s.ready && s.id == id)
            .context("连接已结束")
    }
}

impl Station {
    pub fn new(cfg: Config) -> Result<Self> {
        Self::with_mode(cfg, false)
    }
    pub fn sender(cfg: Config) -> Result<Self> {
        Self::with_mode(cfg, true)
    }
    fn with_mode(cfg: Config, send_only: bool) -> Result<Self> {
        ensure!(valid_hostname(&cfg.hostname), "invalid hostname");
        ensure!(
            cfg.base.scheme() == "https"
                || (cfg.base.scheme() == "http" && cfg.base.host_str() == Some("127.0.0.1")),
            "必须使用 HTTPS 公网入口"
        );
        fs::create_dir_all(&cfg.cache)?;
        let lock = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(cfg.cache.join("lock"))?;
        fs2::FileExt::try_lock_exclusive(&lock).context("该设备已启动")?;
        for file in fs::read_dir(&cfg.cache)? {
            let file = file?;
            if file.file_name().to_string_lossy().starts_with("session-")
                && file.file_type()?.is_dir()
            {
                fs::remove_dir_all(file.path())?
            }
        }
        Ok(Self(Arc::new(Inner {
            display: Default::default(),
            cfg,
            send_only,
            _lock: lock,
            state: Mutex::default(),
            online: 0.into(),
            network: tokio::sync::watch::Sender::new(Network::default()),
            addresses: Default::default(),
            local_origin: Default::default(),
            invite: Default::default(),
            nearby: Default::default(),
            #[cfg(feature = "nearby")]
            browsing: tokio::sync::watch::Sender::new(false),
            #[cfg(feature = "mobile")]
            bonjour: Default::default(),
            #[cfg(feature = "nearby")]
            dial: Default::default(),
            #[cfg(feature = "nearby")]
            dialing: Default::default(),
            #[cfg(feature = "nearby")]
            dial_error: Default::default(),
            wake: Default::default(),
        })))
    }
    fn display_name(&self) -> String {
        self.0.display.lock().unwrap().clone().unwrap_or_else(|| self.hostname().to_owned())
    }
    pub fn hostname(&self) -> &str {
        &self.0.cfg.hostname
    }
    pub fn lan_only(&self) -> bool {
        self.0.network.borrow().local
    }
    fn set_network(&self, network: Network) {
        let mut current = self.0.invite.lock().unwrap();
        if *self.0.network.borrow() != network {
            self.0.network.send_replace(network);
            *current = None;
        }
    }
    pub fn set_lan_only(&self, enabled: bool) {
        let preferred = self.0.network.borrow().preferred;
        self.set_network(Network {
            local: enabled,
            preferred,
        });
    }
    pub fn available_lan_ips() -> Vec<Ipv4Addr> {
        local::addresses(None)
    }
    pub fn lan_addresses(&self) -> Vec<Ipv4Addr> {
        self.0.addresses.lock().unwrap().clone()
    }
    pub fn select_lan_ip(&self, ip: Ipv4Addr) -> Result<()> {
        ensure!(
            self.view()["phase"] == "idle" && local::addresses(None).contains(&ip),
            "LAN IP unavailable"
        );
        self.set_network(Network {
            local: self.lan_only(),
            preferred: Some(ip),
        });
        Ok(())
    }
    pub fn invite_url(&self) -> Option<String> {
        self.0.invite.lock().unwrap().clone()
    }
    pub fn nearby(&self) -> Vec<Nearby> {
        self.0.nearby.lock().unwrap().clone()
    }
    pub fn status(&self) -> &'static str {
        match self.0.online.load(Ordering::Relaxed) {
            1 if self.lan_only() => "纯局域网模式",
            1 => "端到端直连",
            2 => "已连接",
            3 => "请检查网络连接",
            _ => "正在连接",
        }
    }
    fn lock(&self) -> MutexGuard<'_, DeskState> {
        let mut st = self.0.state.lock().unwrap();
        if st.session.as_ref().is_some_and(Session::expired) {
            st.session = None
        }
        st
    }
    pub fn view(&self) -> Value {
        let lock = self.lock();
        if let Some(session) = lock.session.as_ref() {
            #[cfg(feature = "nearby")]
            if let Some(link) = &session.desktop {
                let mut view = session.view();
                view["peer"] = json!(link.name);
                view["outgoing"] = json!(link.outgoing);
                view["files"]
                    .as_array_mut()
                    .unwrap()
                    .extend(link.remote.iter().cloned());
                return view;
            }
            let mut view = session.view();
            if session.save_failed {
                view["saveFailed"] = json!(true);
            }
            return view;
        }
        #[cfg(feature = "nearby")]
        {
            if let Some(name) = self.0.dialing.lock().unwrap().as_ref() {
                return json!({"phase":"dialing","peer":name});
            }
            return json!({"phase":"idle","dialError":*self.0.dial_error.lock().unwrap()});
        }
        #[cfg(not(feature = "nearby"))]
        json!({"phase":"idle"})
    }
    fn begin(&self) -> Result<String> {
        let mut st = self.lock();
        ensure!(
            st.session.is_none() && !st.last_request.is_some_and(|t| t.elapsed().as_secs() < 3),
            "设备忙"
        );
        let now = Instant::now();
        st.last_request = Some(now);
        let session = Session {
            #[cfg(feature = "nearby")]
            desktop: None,
            id: random_id(),
            code: rand::random_range(1000..=9999).to_string(),
            created: now,
            ready: false,
            activity: now,
            seen: now,
            files: vec![],
            receiving: None,
            sending: None,
            http_key: None,
            error: None,
            save_failed: false,
            dir: Arc::new(
                tempfile::Builder::new()
                    .prefix("session-")
                    .tempdir_in(&self.0.cfg.cache)?,
            ),
        };
        let id = session.id.clone();
        st.session = Some(session);
        self.0.wake.notify_one();
        Ok(id)
    }
    pub async fn notified(&self) {
        self.0.wake.notified().await
    }
    pub fn approve(&self, id: &str) {
        if let Some(s) = self
            .lock()
            .session
            .as_mut()
            .filter(|s| s.id == id && !s.ready)
        {
            s.ready = true;
            s.activity = Instant::now();
            s.seen = s.activity;
        }
    }
    pub fn end(&self, id: &str) {
        let mut st = self.lock();
        if st.session.as_ref().is_some_and(|s| s.id == id) {
            st.session = None
        }
    }
    pub fn close(&self) {
        self.lock().session = None
    }
    pub fn share(&self, id: &str, paths: Vec<PathBuf>) -> Result<()> {
        ensure!(paths.len() <= 500, "最多分享 500 个文件");
        let mut files = Vec::new();
        for path in paths {
            let meta = fs::symlink_metadata(&path)?;
            ensure!(meta.is_file(), "文件夹请先压缩，不能发送链接");
            files.push(Item {
                source: Source::Computer,
                id: random_id(),
                name: files::safe(&path.file_name().unwrap().to_string_lossy()),
                size: meta.len(),
                done: false,
                path,
                modified: meta.modified()?,
                text: None,
                _temporary: None,
            });
        }
        self.add_items(id, files)
    }
    #[cfg(feature = "nearby")]
    pub fn share_text(&self, id: &str, text: String) -> Result<()> {
        use std::io::Write;
        ensure!(!text.trim().is_empty() && text.len() <= 4096, "剪贴板文本");
        ensure!(serde_json::to_vec(&text)?.len() < 14000, "剪贴板文本");
        // Keep a downloadable UTF-8 file for peers that only understand files.
        let mut file = tempfile::NamedTempFile::new()?;
        file.write_all(text.as_bytes())?;
        let modified = file.as_file().metadata()?.modified()?;
        let tmp = file.into_temp_path();
        let key = random_id();
        self.add_items(
            id,
            vec![Item {
                name: format!("Portal-{}.txt", &key[..12]),
                id: key,
                size: text.len() as u64,
                source: Source::Computer,
                done: false,
                path: tmp.to_path_buf(),
                modified,
                text: Some(text),
                _temporary: Some(Arc::new(tmp)),
            }],
        )
    }
    fn add_items(&self, id: &str, files: Vec<Item>) -> Result<()> {
        let mut st = self.lock();
        let s = st.ready(id)?;
        ensure!(
            s.files
                .iter()
                .filter(|f| f.source == Source::Computer)
                .count()
                + files.len()
                <= 500,
            "最多同时分享 500 个文件"
        );
        s.files.extend(files);
        s.activity = Instant::now();
        Ok(())
    }
    pub fn revoke(&self, id: &str, file: &str) -> Result<()> {
        let mut st = self.lock();
        let s = st.ready(id)?;
        ensure!(s.sending.is_none(), "请等待下载结束");
        s.files
            .retain(|i| i.source != Source::Computer || i.id != file);
        Ok(())
    }
    pub fn save(&self, id: &str, file: &str, path: &Path) -> Result<()> {
        let mut src = {
            let mut st = self.lock();
            let s = st.ready(id)?;
            let item = s
                .files
                .iter()
                .find(|f| f.source == Source::Phone && f.id == file)
                .context("文件不存在")?;
            fs::File::open(&item.path)?
        };
        let mut dest = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(path)
            .context("请选择一个新文件名")?;
        std::io::copy(&mut src, &mut dest)?;
        Ok(())
    }
}

#[cfg(feature = "mobile")]
mod mobile;
