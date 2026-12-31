// One Station per native app/extension process. Only metadata crosses the ABI.
// Files stay on disk and follow the desktop's normal RTC and download paths.
use super::*;
use std::{
    ffi::{CStr, CString, c_char},
    sync::OnceLock,
};
use tokio::runtime::Runtime;

struct App {
    station: Station,
    web: Mutex<Option<tokio::task::JoinHandle<()>>>,
    runtime: Runtime,
    downloading: Arc<std::sync::atomic::AtomicBool>,
    error: Arc<Mutex<Option<String>>>,
    failed: Arc<Mutex<std::collections::HashSet<(String, String)>>>,
}
static APP: OnceLock<App> = OnceLock::new();

fn dispatch(cmd: Value) -> Result<Value> {
    let op = cmd["op"].as_str().context("op")?;
    if op == "start" && APP.get().is_none() {
        let root = PathBuf::from(cmd["root"].as_str().context("root")?);
        let downloads = root.join("Received");
        fs::create_dir_all(&downloads)?;
        let default_path = root.join("device-default");
        let default_name = match fs::read_to_string(&default_path) {
            Ok(name) if valid_hostname(&name) && name.starts_with("Portal-") => name,
            _ => {
                let name = format!("Portal-{}", &random_id()[..6]);
                fs::write(default_path, &name)?;
                name
            }
        };
        let station = Station::new(Config {
            hostname: default_name,
            base: {
                #[cfg(all(target_os = "ios", target_env = "sim", debug_assertions))]
                if cmd["localPairTest"] == true {
                    "http://127.0.0.1:18788/".parse()?
                } else {
                    "https://portalapp.link/".parse()?
                }
                #[cfg(not(all(target_os = "ios", target_env = "sim", debug_assertions)))]
                "https://portalapp.link/".parse()?
            },
            cache: root.join("Station"),
        })?;
        *station.0.display.lock().unwrap() = fs::read_to_string(root.join("device-name")).ok()
            .filter(|v| v.starts_with("Portal-") && valid_hostname(v));
        station.set_download_dir(downloads);
        if cmd["bonjour"] == true {
            let _ = station.0.bonjour.set(Default::default());
        }
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()?;
        runtime.spawn(station.clone().run());
        let _ = APP.set(App {
            station,
            web: Mutex::default(),
            runtime,
            downloading: Default::default(),
            error: Default::default(),
            failed: Default::default(),
        });
    }
    let app = APP.get().context("Portal not started")?;
    let s = &app.station;
    if s.0.bonjour.get().is_some()
        && let Some(peers) = cmd["discovered"].as_array()
    {
        *s.0.nearby.lock().unwrap() = peers
            .iter()
            .filter_map(|p| {
                let address: std::net::SocketAddrV4 = p["address"].as_str()?.parse().ok()?;
                let instance = p["id"].as_str()?;
                let name = p["name"].as_str()?;
                (valid_hostname(name)
                    && address.ip().is_private()
                    && address.port() != 0
                    && instance.len() == 16
                    && instance.bytes().all(|b| b.is_ascii_hexdigit()))
                .then(|| Nearby {
                    name: name.into(),
                    address,
                    instance: instance.into(),
                    invitation: None,
                })
            })
            .collect();
    }
    let sid = cmd["id"].as_str().unwrap_or_default();
    match op {
        "start" | "view" => (),
        "rename" => {
            ensure!(s.view()["phase"] == "idle", "请先断开连接");
            let suffix = cmd["suffix"].as_str().context("请输入设备名")?.trim();
            ensure!(suffix.is_empty() || (suffix.len() <= 32 && valid_hostname(suffix)),
                "请输入 1 至 32 位英文字母、数字或中间连字符");
            let name = if suffix.is_empty() { s.hostname().to_string() } else { format!("Portal-{suffix}") };
            let path = s.0.cfg.cache.with_file_name("device-name");
            let temp = path.with_extension("tmp");
            fs::write(&temp, &name)?;
            fs::rename(temp, path)?;
            if name != s.display_name() {
                *s.0.display.lock().unwrap() = Some(name);
                s.0.invite.lock().unwrap().take();
                s.0.network.send_modify(|_| {});
            }
        },
        "discover" => s.discover(cmd["enabled"] == true),
        "scan" => {
            let input = cmd["url"].as_str().context("无法读取二维码")?;
            if input.contains("#web~") {
                app.join_browser(input)?;
            } else {
                s.scan(input)?;
            }
        }
        "connect" => {
            let peer = s
                .nearby()
                .into_iter()
                .find(|p| Some(p.instance.as_str()) == cmd["peer"].as_str())
                .context("设备已离线")?;
            s.connect_nearby(&peer)?;
        }
        "approve" => s.approve(sid),
        "end" => {
            if let Some(job) = app.web.lock().unwrap().take() {
                job.abort();
            }
            s.end(sid)
        }
        "share" => s.share(sid, serde_json::from_value(cmd["paths"].clone())?)?,
        "download" | "downloadAll" => {
            // Freeze the user's selection. New offers require a new tap.
            let files: Vec<String> = if op == "downloadAll" {
                serde_json::from_value(cmd["files"].clone())?
            } else {
                vec![cmd["file"].as_str().context("file")?.to_owned()]
            };
            ensure!(!files.is_empty() && !sid.is_empty(), "请选择文件");
            let busy = app.downloading.clone();
            ensure!(!busy.swap(true, Ordering::AcqRel), "正在接收");
            let failed = app.failed.clone();
            let (id, station, error) = (sid.to_owned(), s.clone(), app.error.clone());
            app.runtime.spawn(async move {
                for file in files {
                    failed.lock().unwrap().remove(&(id.clone(), file.clone()));
                    if station.saved_path(&id, &file).is_some() {
                        continue;
                    }
                    if let Err(e) = station.download_remote(&id, &file).await {
                        failed.lock().unwrap().insert((id.clone(), file));
                        *error.lock().unwrap() = Some(e.to_string());
                        break;
                    }
                }
                busy.store(false, Ordering::Release);
            });
        }
        _ => anyhow::bail!("Unsupported command"),
    }
    let mut view = s.view();
    if let Some(service) = s.0.bonjour.get()
        && let Some((instance, port)) = service.lock().unwrap().as_ref()
    {
        view["instance"] = json!(instance);
        view["port"] = json!(port);
    }
    view["downloading"] = json!(app.downloading.load(Ordering::Acquire));
    view["invite"] = json!(s.invite_url());
    view["name"] = json!(s.display_name());
    view["status"] = json!(s.status());
    view["peers"] = json!(
        s.nearby()
            .iter()
            .map(|p| json!({"name":p.name,"id":p.instance}))
            .collect::<Vec<_>>()
    );
    let id = view["id"].as_str().unwrap_or_default().to_owned();
    let mut failed = app.failed.lock().unwrap();
    failed.retain(|(session, _)| session == &id);
    if let Some(files) = view["files"].as_array_mut() {
        for item in files {
            let key = item["id"].as_str().unwrap_or_default().to_owned();
            item["saved"] = json!(s.saved_path(&id, &key));
            item["failed"] = json!(failed.contains(&(id.clone(), key)));
        }
    }
    drop(failed);
    if view["phase"] == "idle"
        && app
            .web
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|job| !job.is_finished())
    {
        view["phase"] = json!("dialing");
        view["peer"] = json!("Browser");
    }
    view["notice"] = json!(app.error.lock().unwrap().take());
    Ok(view)
}

// SAFETY: callers pass a valid NUL-terminated UTF-8 JSON request, then return
// the resulting pointer exactly once to portal_free.
#[unsafe(no_mangle)]
unsafe extern "C" fn portal_call(input: *const c_char) -> *mut c_char {
    let request = unsafe { CStr::from_ptr(input) };
    let result = std::panic::catch_unwind(|| -> Result<Value> {
        dispatch(serde_json::from_slice(request.to_bytes())?)
    })
    .unwrap_or_else(|_| Err(anyhow::anyhow!("Portal error")))
    .unwrap_or_else(|e| json!({"error":e.to_string()}));
    CString::new(result.to_string()).unwrap().into_raw()
}
#[unsafe(no_mangle)]
unsafe extern "C" fn portal_free(ptr: *mut c_char) {
    drop(unsafe { CString::from_raw(ptr) });
}

// The QR and the encrypted room must describe the exact same live browser.
// Return only our one-use native offer. The ordinary approval gate still applies.
impl App {
    fn join_browser(&self, input: &str) -> Result<()> {
        ensure!(input.len() <= 2048, "二维码无效");
        let mut link = url::Url::parse(input.trim())?;
        let token = link.fragment().context("二维码无效")?.to_owned();
        link.set_fragment(None);
        let base = self.station.0.cfg.base.clone();
        ensure!(link == base.join("s/Browser")?, "请扫描本站的 Portal 码");
        let (offer, code) = token.split_once('!').context("二维码无效")?;
        ensure!(
            offer.starts_with("web~")
                && offer.split('~').count() == 6
                && code.len() == 8
                && code
                    .bytes()
                    .all(|c| c.is_ascii_uppercase() || (b'2'..=b'9').contains(&c)),
            "二维码无效"
        );
        let mut job = self.web.lock().unwrap();
        ensure!(
            job.as_ref().is_none_or(|j| j.is_finished()) && self.station.lock().session.is_none(),
            "设备忙"
        );
        let invite = self.station.invite_url().context("请等待本机二维码")?;
        let (offer, code) = (offer.to_owned(), code.to_owned());
        let station = self.station.clone();
        let error = self.error.clone();
        *error.lock().unwrap() = None;
        *job = Some(self.runtime.spawn(async move {
            let result = tokio::time::timeout(Duration::from_secs(25), async {
                browser_answer(base, &code, &offer, &invite).await?;
                while station.invite_url().as_ref() == Some(&invite)
                    && station.lock().session.is_none()
                {
                    tokio::time::sleep(Duration::from_millis(200)).await;
                }
                Ok::<_, anyhow::Error>(())
            })
            .await;
            if !matches!(result, Ok(Ok(()))) {
                *error.lock().unwrap() =
                    Some("网页配对失败，请刷新网页版并在同一 Wi-Fi 下重新扫码".into());
            }
        }));
        Ok(())
    }
}

// Wire format shared with packages/sdk/src/pair.ts Exchange.open.
async fn browser_answer(base: url::Url, code: &str, offer: &str, invite: &str) -> Result<()> {
    use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead};
    use ring::pbkdf2;
    use sha2::{Digest, Sha256};
    let secret = tokio::task::spawn_blocking({
        let code = code.to_owned();
        move || {
            let mut key = [0; 32];
            pbkdf2::derive(
                pbkdf2::PBKDF2_HMAC_SHA256,
                150000.try_into().unwrap(),
                b"Portal Web v1",
                code.as_bytes(),
                &mut key,
            );
            key
        }
    })
    .await?;
    let id = hex::encode(Sha256::digest(format!("id:{}", hex::encode(secret))));
    let cipher = Aes256Gcm::new_from_slice(&secret).unwrap();
    let endpoint = base.join("pair")?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    let mut room = client
        .post(endpoint.clone())
        .json(&json!({"op":"get","id":id}))
        .send()
        .await?
        .error_for_status()?;
    let mut body = Vec::new();
    while let Some(chunk) = room.chunk().await? {
        ensure!(body.len() + chunk.len() <= 3100);
        body.extend_from_slice(&chunk);
    }
    let bytes = hex::decode(serde_json::from_slice::<String>(&body)?)?;
    ensure!(bytes.len() >= 28);
    let opened = cipher
        .decrypt(Nonce::from_slice(&bytes[..12]), &bytes[12..])
        .map_err(|_| anyhow::anyhow!("invalid room"))?;
    ensure!(opened == offer.as_bytes());
    let link = url::Url::parse(invite)?;
    let token = link.fragment().context("no invite")?;
    ensure!(token.starts_with("1~"));
    let iv = rand::random::<[u8; 12]>();
    let sealed = cipher
        .encrypt(Nonce::from_slice(&iv), format!("native~{token}").as_bytes())
        .map_err(|_| anyhow::anyhow!("invalid answer"))?;
    let envelope = hex::encode([iv.as_slice(), &sealed].concat());
    let response = client
        .post(endpoint)
        .json(&json!({"op":"answer","id":id,"envelope":envelope}))
        .send()
        .await?;
    ensure!(response.status().is_success());
    Ok(())
}
