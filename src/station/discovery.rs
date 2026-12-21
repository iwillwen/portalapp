use super::*;
use mdns_sd::{ServiceDaemon, ServiceEvent, ServiceInfo};
use std::net::Ipv4Addr;

const KIND: &str = "_portal._tcp.local.";
pub(super) struct Discovery(ServiceDaemon, String, tokio::task::JoinHandle<()>);
impl Drop for Discovery {
    fn drop(&mut self) {
        self.2.abort();
        let _ = self.0.unregister(&self.1);
        let _ = self.0.shutdown();
    }
}
pub(super) fn start(desk: &Station, ip: Ipv4Addr, port: u16) -> Result<Discovery> {
    let daemon = ServiceDaemon::new()?;
    let id = random_id()[..16].to_owned();
    let name = desk.hostname();
    let service = ServiceInfo::new(
        KIND,
        &format!("{}-{}", &name[..name.len().min(45)], id),
        &format!("{name}.local."),
        std::net::IpAddr::V4(ip),
        port,
        &[("name", name), ("id", &id[..]), ("v", "1")][..],
    )?;
    let full = service.get_fullname().to_owned();
    let events = daemon.browse(KIND)?;
    daemon.register(service)?;
    let desk = desk.clone();
    desk.0.nearby.lock().unwrap().clear();
    let task = tokio::spawn(async move {
        let mut peers = std::collections::BTreeMap::new();
        while let Ok(event) = events.recv_async().await {
            match event {
                ServiceEvent::ServiceResolved(s) => {
                    let Some(name) = s.get_property_val_str("name") else {
                        continue;
                    };
                    if !valid_hostname(name)
                        || s.get_property_val_str("id") == Some(&id)
                        || s.get_property_val_str("v") != Some("1")
                    {
                        continue;
                    }
                    if let Some(ip) = s.get_addresses_v4().into_iter().find(|ip| ip.is_private()) {
                        peers.insert(s.get_fullname().to_owned(), format!("{name}  ·  {ip}"));
                    }
                }
                ServiceEvent::ServiceRemoved(_, key) => {
                    peers.remove(&key);
                }
                _ => continue,
            }
            *desk.0.nearby.lock().unwrap() = peers.values().cloned().collect();
        }
    });
    Ok(Discovery(daemon, full, task))
}

#[tokio::test]
#[ignore = "requires multicast on a physical LAN"]
async fn discovers_other_portal_instances() -> Result<()> {
    let root = tempfile::tempdir()?;
    let ip = match local_ip_address::local_ip()? {
        std::net::IpAddr::V4(ip) => ip,
        _ => anyhow::bail!("no IPv4"),
    };
    let create = |name: &str| {
        Station::new(Config {
            hostname: name.into(),
            cache: root.path().join(name),
            base: url::Url::parse("https://example.org/")?,
        })
    };
    let a = create("Portal-Discovery-A")?;
    let b = create("Portal-Discovery-B")?;
    let _a = start(&a, ip, 42101)?;
    let _b = start(&b, ip, 42102)?;
    for _ in 0..100 {
        if a.nearby().iter().any(|s| s.starts_with(b.hostname()))
            && b.nearby().iter().any(|s| s.starts_with(a.hostname()))
        {
            ensure!(!a.nearby().iter().any(|s| s.starts_with(a.hostname())));
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    anyhow::bail!("peer not found")
}
