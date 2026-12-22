// Stateless RFC 8489 Binding only. No allocation, authentication or relay.
// This service must be reachable only inside the operator's tailnet.
use std::{
    io,
    net::{Ipv4Addr, SocketAddrV4},
    time::{Duration, Instant},
};
use tokio::net::UdpSocket;

pub fn tail_address(ip: Ipv4Addr) -> bool {
    matches!(ip.octets(), [100, 64..=127, _, _]) && ip != Ipv4Addr::new(100, 100, 100, 100)
}

fn binding(request: &[u8], peer: SocketAddrV4) -> Option<[u8; 32]> {
    const COOKIE: u32 = 0x2112a442;
    if !tail_address(*peer.ip())
        || peer.port() == 0
        || request.len() < 20
        || request[..2] != [0, 1]
        || request[4..8] != COOKIE.to_be_bytes()
        || usize::from(u16::from_be_bytes([request[2], request[3]])) + 20 != request.len()
    {
        return None;
    }
    let mut rest = &request[20..];
    while !rest.is_empty() {
        if rest.len() < 4 || rest[0] < 128 {
            return None;
        }
        let n = usize::from(u16::from_be_bytes([rest[2], rest[3]]));
        rest = rest.get(4 + n.next_multiple_of(4)..)?;
    }
    let mut reply = [0; 32];
    reply[..4].copy_from_slice(&[1, 1, 0, 12]);
    reply[4..20].copy_from_slice(&request[4..20]);
    reply[20..26].copy_from_slice(&[0, 32, 0, 8, 0, 1]);
    reply[26..28].copy_from_slice(&(peer.port() ^ 0x2112).to_be_bytes());
    reply[28..].copy_from_slice(&(u32::from(*peer.ip()) ^ COOKIE).to_be_bytes());
    Some(reply)
}

pub async fn serve(socket: UdpSocket) -> io::Result<()> {
    let mut buf = [0; 1025];
    let mut window = Instant::now();
    let mut count = 0;
    loop {
        let (n, addr) = socket.recv_from(&mut buf).await?;
        let std::net::SocketAddr::V4(peer) = addr else {
            continue;
        };
        if n > 1024 {
            continue;
        }
        if window.elapsed() >= Duration::from_secs(1) {
            window = Instant::now();
            count = 0;
        }
        if count >= 128 {
            continue;
        }
        if let Some(reply) = binding(&buf[..n], peer) {
            count += 1;
            let _ = socket.send_to(&reply, addr).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn binding_only() {
        let mut req = [0u8; 20];
        req[1] = 1;
        req[4..8].copy_from_slice(&0x2112a442u32.to_be_bytes());
        req[8..].fill(7);
        let peer = "100.64.1.2:5000".parse().unwrap();
        let r = binding(&req, peer).unwrap();
        assert_eq!(&r[8..20], &req[8..]);
        assert_eq!(&r[26..], &[0x32, 0x9a, 0x45, 0x52, 0xa5, 0x40]);
        assert!(binding(&req, "192.168.0.1:5000".parse().unwrap()).is_none());
        assert!(binding(&req[..19], peer).is_none());
        req[1] = 3;
        assert!(binding(&req, peer).is_none());
        req[1] = 1;
        req[3] = 4;
        assert!(binding(&req, peer).is_none());
    }
}
