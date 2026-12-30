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
    runtime: Runtime,
    error: Arc<Mutex<Option<String>>>,
}
static APP: OnceLock<App> = OnceLock::new();

fn dispatch(cmd: Value) -> Result<Value> {
    let op = cmd["op"].as_str().context("op")?;
    if op == "start" && APP.get().is_none() {
        let root = PathBuf::from(cmd["root"].as_str().context("root")?);
        let downloads = root.join("Received");
        fs::create_dir_all(&downloads)?;
        let station = Station::new(Config {
            hostname: format!("Portal-{}", &random_id()[..6]),
            base: "https://portalapp.link/".parse()?,
            cache: root.join("Station"),
        })?;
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
            runtime,
            error: Default::default(),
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
        "discover" => s.discover(cmd["enabled"] == true),
        "scan" => s.scan(cmd["url"].as_str().context("无法读取二维码")?)?,
        "connect" => {
            let peer = s
                .nearby()
                .into_iter()
                .find(|p| Some(p.instance.as_str()) == cmd["peer"].as_str())
                .context("设备已离线")?;
            s.connect_nearby(&peer)?;
        }
        "approve" => s.approve(sid),
        "end" => s.end(sid),
        "share" => s.share(sid, serde_json::from_value(cmd["paths"].clone())?)?,
        "download" => {
            let file = cmd["file"].as_str().context("file")?.to_owned();
            let (id, station, error) = (sid.to_owned(), s.clone(), app.error.clone());
            app.runtime.spawn(async move {
                if let Err(e) = station.download_remote(&id, &file).await {
                    *error.lock().unwrap() = Some(e.to_string());
                }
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
    view["invite"] = json!(s.invite_url());
    view["name"] = json!(s.hostname());
    view["status"] = json!(s.status());
    view["peers"] = json!(
        s.nearby()
            .iter()
            .map(|p| json!({"name":p.name,"id":p.instance}))
            .collect::<Vec<_>>()
    );
    let id = view["id"].as_str().unwrap_or_default().to_owned();
    if let Some(files) = view["files"].as_array_mut() {
        for item in files {
            item["saved"] = json!(s.saved_path(&id, item["id"].as_str().unwrap_or_default()));
        }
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
