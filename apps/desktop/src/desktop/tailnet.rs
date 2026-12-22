use portal_signaling::stun;
use std::{
    net::{IpAddr, Ipv4Addr},
    sync::atomic::{AtomicU32, Ordering},
    time::Duration,
};
use tokio::net::UdpSocket;

static ACTIVE: AtomicU32 = AtomicU32::new(0);

pub(super) fn endpoint() -> Option<String> {
    let ip = ACTIVE.load(Ordering::Relaxed);
    (ip != 0).then(|| format!("Tailscale STUN · {}:3478", Ipv4Addr::from(ip)))
}

// Match the Tailscale ULA prefix on the same adapter. A carrier CGNAT
// address alone is not enough to enable a UDP listener.
fn address() -> Option<Ipv4Addr> {
    let interfaces = local_ip_address::list_afinet_netifas().ok()?;
    interfaces.iter().find_map(|(name, ip)| {
        let IpAddr::V4(v4) = ip else { return None };
        let tailnet = interfaces.iter().any(|(other, addr)| {
            name == other
                && matches!(addr,IpAddr::V6(v6) if v6.segments()[..3]==[0xfd7a,0x115c,0xa1e0])
        });
        (tailnet && stun::tail_address(*v4)).then_some(*v4)
    })
}

pub(super) async fn run() {
    let mut poll = tokio::time::interval(Duration::from_secs(10));
    loop {
        poll.tick().await;
        let Some(ip) = address() else { continue };
        let Ok(socket) = UdpSocket::bind((ip, 3478)).await else {
            continue;
        };
        ACTIVE.store(ip.into(), Ordering::Relaxed);
        tokio::select! {
            _=stun::serve(socket)=>{},
            _=async{loop{poll.tick().await;if address()!=Some(ip){break}}}=>{}
        }
        ACTIVE.store(0, Ordering::Relaxed);
    }
}
