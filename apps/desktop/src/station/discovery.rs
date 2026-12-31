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
pub(super) fn start(desk: &Station, ip: Ipv4Addr, port: u16, id: String) -> Result<Discovery> {
    let daemon = ServiceDaemon::new()?;
    let display = desk.display_name();
    let name = display.as_str();
    let service = ServiceInfo::new(
        KIND,
        &format!("{}-{}", &name[..name.len().min(45)], id),
        &format!("{name}.local."),
        std::net::IpAddr::V4(ip),
        port,
        &[("name", name), ("id", &id[..]), ("v", "2")][..],
    )?;
    let full = service.get_fullname().to_owned();
    let mut enabled = desk.0.browsing.subscribe();
    let browser = daemon.clone();
    daemon.register(service)?;
    let desk = desk.clone();
    desk.0.nearby.lock().unwrap().clear();
    let task = tokio::spawn(async move {
        loop {
            if !*enabled.borrow_and_update() {
                if enabled.changed().await.is_err() {
                    break;
                }
                continue;
            }
            let Ok(events) = browser.browse(KIND) else {
                break;
            };
            let mut peers = std::collections::BTreeMap::new();
            loop {
                let event = tokio::select! {
                    _=enabled.changed()=>break,
                    next=events.recv_async()=>match next {Ok(event)=>event,Err(_)=>return}
                };
                match event {
                    ServiceEvent::ServiceResolved(s) => {
                        let Some(name) = s.get_property_val_str("name") else {
                            continue;
                        };
                        if !valid_hostname(name)
                            || s.get_property_val_str("id") == Some(&id)
                            || s.get_property_val_str("v") != Some("2")
                        {
                            continue;
                        }
                        if let Some(ip) =
                            s.get_addresses_v4().into_iter().find(|ip| ip.is_private())
                        {
                            let Some(instance) = s.get_property_val_str("id") else {
                                continue;
                            };
                            if instance.len() != 16
                                || !instance.bytes().all(|b| b.is_ascii_hexdigit())
                                || s.get_port() == 0
                            {
                                continue;
                            }
                            peers.insert(
                                s.get_fullname().to_owned(),
                                Nearby {
                                    name: name.to_owned(),
                                    address: std::net::SocketAddrV4::new(ip, s.get_port()),
                                    instance: instance.into(),
                                    invitation: None,
                                },
                            );
                        }
                    }
                    ServiceEvent::ServiceRemoved(_, key) => {
                        peers.remove(&key);
                    }
                    _ => continue,
                }
                *desk.0.nearby.lock().unwrap() = peers.values().cloned().collect();
            }
            let _ = browser.stop_browse(KIND);
            desk.0.nearby.lock().unwrap().clear();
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
    a.discover(true);
    b.discover(true);
    let _a = start(&a, ip, 42101, random_id()[..16].into())?;
    let _b = start(&b, ip, 42102, random_id()[..16].into())?;
    for _ in 0..100 {
        if a.nearby().iter().any(|s| s.name == b.hostname())
            && b.nearby().iter().any(|s| s.name == a.hostname())
        {
            ensure!(!a.nearby().iter().any(|s| s.name == a.hostname()));
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    anyhow::bail!("peer not found")
}
