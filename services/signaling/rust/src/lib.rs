pub mod stun;
// The optional browser rendezvous holds only opaque, expiring envelopes.
// The human-readable code and the per-room AES key stay on the two devices.
use axum::{Json, Router, extract::DefaultBodyLimit, http::StatusCode as Status, routing::post};
use serde::Deserialize;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const TTL: Duration = Duration::from_secs(300);
struct Room {
    created: Instant,
    owner: String,
    offer: String,
    reply: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    op: String,
    id: String,
    #[serde(default)]
    owner: String,
    #[serde(default)]
    envelope: String,
}
fn valid(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
type Rooms = HashMap<String, Room>;
fn exchange(rooms: &mut Rooms, r: Request, now: Instant) -> Result<Json<String>, Status> {
    if !valid(&r.id) {
        return Err(Status::BAD_REQUEST);
    }
    if matches!(r.op.as_str(), "create" | "answer" | "reply")
        && (!(56..=3000).contains(&r.envelope.len())
            || !r.envelope.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err(Status::BAD_REQUEST);
    }
    rooms.retain(|_, v| now.duration_since(v.created) < TTL);
    if matches!(r.op.as_str(), "create" | "reply") {
        if !valid(&r.owner) {
            return Err(Status::BAD_REQUEST);
        }
        if rooms.len() >= 1024 {
            return Err(Status::TOO_MANY_REQUESTS);
        }
        if rooms.contains_key(&r.id) {
            return Err(Status::CONFLICT);
        }
        let (offer, reply) = if r.op == "create" {
            (r.envelope, None)
        } else {
            (String::new(), Some(r.envelope))
        };
        rooms.insert(
            r.id,
            Room {
                created: now,
                owner: r.owner,
                offer,
                reply,
            },
        );
        return Ok(Json(String::new()));
    }
    let room = rooms.get_mut(&r.id).ok_or(Status::NOT_FOUND)?;
    match r.op.as_str() {
        "get" if room.reply.is_none() => Ok(Json(room.offer.clone())),
        "answer" if room.reply.is_none() => {
            room.reply = Some(r.envelope);
            Ok(Json(String::new()))
        }
        "take" | "cancel" if room.owner == r.owner => {
            if r.op == "take" && room.reply.is_none() {
                return Ok(Json(String::new()));
            }
            let room = rooms.remove(&r.id).unwrap();
            Ok(Json(room.reply.unwrap_or_default()))
        }
        _ => Err(Status::CONFLICT),
    }
}
pub fn routes() -> Router {
    let rooms = Arc::new(Mutex::new(Rooms::new()));
    let weak = Arc::downgrade(&rooms);
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(5)).await;
            let Some(map) = weak.upgrade() else { break };
            map.lock().unwrap().retain(|_, r| r.created.elapsed() < TTL);
        }
    });
    Router::new()
        .route(
            "/pair",
            post(move |Json(r): Json<Request>| async move {
                exchange(&mut rooms.lock().unwrap(), r, Instant::now())
            }),
        )
        .layer(DefaultBodyLimit::max(4096))
}

#[test]
fn expiry_and_single_use() {
    let mut m = Rooms::new();
    let now = Instant::now();
    let req = |op: &str| Request {
        op: op.into(),
        id: "1".repeat(64),
        owner: "2".repeat(64),
        envelope: "a".repeat(96),
    };
    assert!(exchange(&mut m, req("create"), now).is_ok());
    assert!(exchange(&mut m, req("get"), now + TTL - Duration::from_secs(1)).is_ok());
    assert_eq!(
        exchange(&mut m, req("get"), now + TTL).unwrap_err(),
        Status::NOT_FOUND
    );
    assert!(exchange(&mut m, req("create"), now).is_ok());
    assert!(exchange(&mut m, req("answer"), now).is_ok());
    assert!(exchange(&mut m, req("answer"), now).is_err());
    assert!(
        exchange(
            &mut m,
            Request {
                owner: "b".repeat(64),
                ..req("take")
            },
            now
        )
        .is_err()
    );
    assert!(exchange(&mut m, req("take"), now).is_ok());
    assert!(m.is_empty());
}
