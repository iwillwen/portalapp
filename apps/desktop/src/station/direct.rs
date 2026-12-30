// Native-to-native links share the same RTC channel and HTTP download grants as phones.
use super::*;
use std::net::Ipv4Addr;
use tokio::sync::{mpsc, oneshot};

pub(super) struct Link {
    pub name: String,
    pub outgoing: bool,
    pub remote: Vec<Value>,
    pub saved: std::collections::HashMap<String, PathBuf>,
    pub requests: mpsc::Sender<Request>,
    runtime: tokio::runtime::Handle,
}
pub(super) struct Request {
    pub file: String,
    pub result: oneshot::Sender<String>,
}

impl Station {
    pub fn discover(&self, enabled: bool) {
        self.0.browsing.send_if_modified(|v| {
            let changed = *v != enabled;
            *v = enabled;
            changed
        });
        if !enabled {
            self.0.nearby.lock().unwrap().clear();
        }
    }
    pub fn scan(&self, input: &str) -> Result<()> {
        ensure!(input.len() <= 2048, "二维码无效");
        let link = url::Url::parse(input.trim())?;
        let name = link
            .path_segments()
            .and_then(|mut it| it.next_back())
            .context("无设备名")?;
        let expected = crate::public_link(&self.0.cfg.base, name)?;
        let mut origin = link.clone();
        origin.set_fragment(None);
        ensure!(
            origin == expected && self.invite_url().as_deref() != Some(link.as_str()),
            "请扫描另一台设备的 Portal 码"
        );
        let token = link.fragment().context("二维码缺少邀请")?;
        let fields = token.split('~').collect::<Vec<_>>();
        let ["1", host, _, _, _, _, port, _] = fields.as_slice() else {
            anyhow::bail!("不是 Portal 邀请")
        };
        let ip = host.parse::<Ipv4Addr>()?;
        let port = port.parse::<u16>()?;
        ensure!(
            port > 0 && (ip.is_private() || local::shared(ip)),
            "不是局域网地址"
        );
        self.dial_peer(&Nearby {
            name: name.into(),
            address: std::net::SocketAddrV4::new(ip, port),
            instance: String::new(),
            invitation: Some(token.into()),
        })
    }
    pub fn connect_nearby(&self, peer: &Nearby) -> Result<()> {
        ensure!(self.nearby().contains(peer), "设备已离线");
        self.dial_peer(peer)
    }
    fn dial_peer(&self, peer: &Nearby) -> Result<()> {
        ensure!(
            self.invite_url().is_some() && self.lock().session.is_none(),
            "设备忙"
        );
        let mut pending = self.0.dialing.lock().unwrap();
        ensure!(pending.is_none(), "设备忙");
        *self.0.dial_error.lock().unwrap() = None;
        self.0
            .dial
            .lock()
            .unwrap()
            .as_ref()
            .context("设备忙")?
            .try_send(peer.clone())
            .map_err(|_| anyhow::anyhow!("设备忙"))?;
        *pending = Some(peer.name.clone());
        Ok(())
    }

    pub(super) fn attach(
        &self,
        id: &str,
        name: &str,
        outgoing: bool,
        requests: mpsc::Sender<Request>,
    ) -> Result<()> {
        ensure!(valid_hostname(name));
        let mut st = self.lock();
        let s = st
            .session
            .as_mut()
            .filter(|s| s.id == id && !s.ready && s.desktop.is_none())
            .context("expired")?;
        s.desktop = Some(Link {
            name: name.into(),
            outgoing,
            remote: vec![],
            saved: Default::default(),
            requests,
            runtime: tokio::runtime::Handle::current(),
        });
        if outgoing {
            s.code.clear();
        }
        Ok(())
    }

    pub async fn download_remote(&self, id: &str, file: &str) -> Result<()> {
        let dir = self
            .download_dir()
            .context("无法保存，请检查接收目录和磁盘空间")?;
        let (tx, runtime, size, name) = {
            let mut st = self.lock();
            let link = st.ready(id)?.desktop.as_ref().context("连接已结束")?;
            let item = link
                .remote
                .iter()
                .find(|v| v["id"] == file)
                .context("文件不存在")?;
            (
                link.requests.clone(),
                link.runtime.clone(),
                item["size"].as_u64().context("size")?,
                item["name"].as_str().context("name")?.to_owned(),
            )
        };
        {
            let mut st = self.lock();
            let s = st.ready(id)?;
            ensure!(s.receiving.is_none(), "设备忙");
            s.receiving = Some(Progress {
                file_id: Some(file.into()),
                name: name.clone(),
                size,
                bytes: 0,
            });
        }
        let guard = files::Transfer::receive(self, id);
        let (result, rx) = oneshot::channel();
        tx.try_send(Request {
            file: file.into(),
            result,
        })
        .map_err(|_| anyhow::anyhow!("设备忙"))?;
        let file = file.to_owned();
        let desk = self.clone();
        let id = id.to_owned();
        runtime
            .spawn(async move {
                use tokio::io::AsyncWriteExt;
                let url = tokio::time::timeout(Duration::from_secs(15), rx).await??;
                let mut response = client()?.get(url).send().await?.error_for_status()?;
                ensure!(response.status() == 200 && response.content_length() == Some(size));
                let tmp = tempfile::NamedTempFile::new_in(dir)?;
                let mut out = tokio::fs::File::from_std(tmp.reopen()?);
                let mut total = 0;
                while let Some(chunk) = response.chunk().await? {
                    desk.lock().ready(&id)?;
                    total += chunk.len() as u64;
                    ensure!(total <= size);
                    out.write_all(&chunk).await?;
                    guard.progress(total);
                }
                ensure!(total == size);
                out.flush().await?;
                drop(out);
                let mut lock = desk.lock();
                let link = lock.ready(&id)?.desktop.as_mut().context("连接已结束")?;
                let path = downloads::publish(tmp.into_temp_path(), &name)?;
                link.saved.insert(file, path);
                Ok::<(), anyhow::Error>(())
            })
            .await?
    }
}

pub(super) fn client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .no_proxy()
        .connect_timeout(Duration::from_secs(4))
        .read_timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()?)
}

// A remote device can only point us at its own session-bound file endpoint.
pub(super) fn grant(cmd: &Value, peer: Ipv4Addr) -> Result<String> {
    let url = url::Url::parse(cmd["url"].as_str().context("url")?)?;
    ensure!(
        url.scheme() == "http"
            && url.host() == Some(url::Host::Ipv4(peer))
            && url.port().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
    );
    let key = url.path().strip_prefix("/f/").context("path")?;
    ensure!(key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit()));
    Ok(url.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::time::{sleep, timeout};

    #[test]
    fn only_peer_downloads() {
        let peer = Ipv4Addr::new(192, 168, 1, 8);
        for (addr, ok) in [
            ("192.168.1.8:8910", true),
            ("127.0.0.1:8910", false),
            ("192.168.1.9:8910", false),
            ("user@192.168.1.8:8910", false),
        ] {
            assert_eq!(
                grant(
                    &json!({"url":format!("http://{addr}/f/{}","a".repeat(64))}),
                    peer
                )
                .is_ok(),
                ok
            );
        }
    }

    async fn wait_for(desc: &str, f: impl Fn() -> bool) -> Result<()> {
        timeout(Duration::from_secs(16), async {
            while !f() {
                sleep(Duration::from_millis(50)).await
            }
        })
        .await
        .context(desc.to_owned())
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "requires private IPv4 and multicast"]
    async fn desktop_pair_and_transfer() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let start = |name: &str| -> Result<Station> {
            let s = Station::new(Config {
                hostname: name.into(),
                cache: tmp.path().join(name),
                base: url::Url::parse("http://127.0.0.1:1/")?,
            })?;
            tokio::spawn(s.clone().run());
            Ok(s)
        };
        let a = start("PortalQA-A")?;
        a.discover(true);
        let b = start("PortalQA-B")?;
        b.discover(true);
        wait_for("discover", || {
            a.nearby().iter().any(|p| p.name == b.hostname())
                && a.invite_url().is_some()
                && b.invite_url().is_some()
        })
        .await?;
        let target = a
            .nearby()
            .into_iter()
            .find(|p| p.name == b.hostname())
            .unwrap();
        a.connect_nearby(&target)?;
        wait_for("pending", || {
            a.view()["code"].as_str().is_some_and(|v| v.len() == 4)
                && b.view()["peer"] == a.hostname()
        })
        .await?;
        assert_eq!(a.view()["code"], b.view()["code"]);
        assert_eq!(a.view()["outgoing"], true);
        assert_eq!(b.view()["outgoing"], false);
        let id = b.view()["id"].as_str().unwrap().to_owned();
        assert!(b.share(&id, vec![]).is_err());
        b.approve(&id);
        wait_for("ready", || a.view()["phase"] == "ready").await?;
        for (from, to) in [(&a, &b), (&b, &a)] {
            let sid = from.view()["id"].as_str().unwrap().to_owned();
            let src = tmp.path().join(format!("{}.txt", from.hostname()));
            let dst = tmp.path().join(format!("{} (1).txt", from.hostname()));
            to.set_download_dir(tmp.path().into());
            fs::write(&src, from.hostname().repeat(50000))?;
            from.share(&sid, vec![src.clone()])?;
            wait_for("remote list", || {
                to.view()["files"][0]["source"] == "remote"
            })
            .await?;
            let view = to.view();
            let file = view["files"][0]["id"].as_str().unwrap();
            to.download_remote(view["id"].as_str().unwrap(), file)
                .await?;
            assert_eq!(fs::read(src)?, fs::read(dst)?);
            from.revoke(&sid, file)?;
            wait_for("revoke", || {
                to.view()["files"].as_array().unwrap().is_empty()
            })
            .await?;
        }
        b.end(&id);
        wait_for("disconnect", || a.view()["phase"] == "idle").await?;
        wait_for("new invitations", || {
            a.invite_url().is_some() && b.invite_url().is_some()
        })
        .await?;
        a.connect_nearby(&target)?;
        wait_for("re-pair", || {
            b.view()["phase"] == "pending"
                && a.view()["code"]
                    .as_str()
                    .is_some_and(|code| code.len() == 4)
        })
        .await?;
        let fresh = b.view();
        let fresh_id = fresh["id"].as_str().unwrap();
        assert_ne!(fresh_id, id);
        assert_eq!(a.view()["code"], fresh["code"]);
        b.approve(fresh_id);
        wait_for("reconnected", || a.view()["phase"] == "ready").await?;
        b.end(fresh_id);
        Ok(())
    }
}
