#![cfg(feature = "agent")]
use portal::{
    hub,
    station::{Config, Station},
};
use std::fs;
use tokio::{
    net::TcpListener,
    time::{Duration, sleep},
};

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "requires Playwright, a LAN interface and unzip"]
async fn store_smoke() {
    let root = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = url::Url::parse(&format!(
        "http://{}/quick-drop/",
        listener.local_addr().unwrap()
    ))
    .unwrap();
    // Exercise a split-exit LAN through the same loopback proxy contract as production.
    let app = axum::Router::new()
        .nest("/quick-drop", hub::public())
        .layer(axum::middleware::from_fn(
            |mut req: axum::extract::Request, next: axum::middleware::Next| async move {
                let ip = if req.headers().contains_key("origin") {
                    "198.51.100.2"
                } else {
                    "192.0.2.1"
                };
                req.headers_mut()
                    .insert("x-forwarded-for", ip.parse().unwrap());
                next.run(req).await
            },
        ));
    tokio::spawn(async move {
        axum::serve(
            listener,
            app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
        )
        .await
        .unwrap()
    });
    // Public verification uses only disposable, unpredictable QA rooms and synthetic data.
    let live = std::env::var("QD_LIVE_RTC").as_deref() == Ok("1");
    let base = if live {
        url::Url::parse(include_str!("../../web/public-base.txt").trim()).unwrap()
    } else {
        base
    };
    let base = if std::env::var("QD_TEST_STORE").as_deref() == Ok("1") {
        base.join(&format!("store/{}/", &portal::random_id()[..32]))
            .unwrap()
    } else {
        base
    };
    let create = |hostname: &str| {
        let hostname = if live {
            portal::random_id()[..16].to_owned()
        } else {
            hostname.to_owned()
        };
        Station::new(Config {
            hostname: hostname.clone(),
            base: base.clone(),
            cache: root.path().join(hostname),
        })
        .unwrap()
    };
    let first = create("01");
    let second = create("02");
    let inbox = root.path().join("Downloads");
    fs::create_dir(&inbox).unwrap();
    second.set_download_dir(inbox.clone());
    tokio::spawn(first.clone().run());
    tokio::spawn(second.clone().run());
    for _ in 0..100 {
        if first.status() == "端到端直连" && second.status() == "端到端直连" {
            break;
        }
        sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(second.status(), "端到端直连");
    let source = root.path().join("报告.txt");
    fs::write(&source, "hello world").unwrap();
    let big = root.path().join("large.bin");
    let size = std::env::var("QD_RTC_MIB")
        .unwrap_or("2".into())
        .parse::<u64>()
        .unwrap()
        * 1024
        * 1024
        + 17;
    fs::File::create(&big).unwrap().set_len(size).unwrap();
    let empty = root.path().join("empty.txt");
    fs::write(&empty, "").unwrap();
    let mut child = tokio::process::Command::new("node")
        .args(["../../test/store.cjs", base.as_str()])
        .env("FIRST_INVITE", first.invite_url().unwrap())
        .env("SECOND_INVITE", second.invite_url().unwrap())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut paired = false;
    let mut saved = false;
    let mut rejected = false;
    for _ in 0..4000 {
        let v = second.view();
        if !paired && v["phase"] == "pending" {
            assert_eq!(first.view()["phase"], "idle");
            let id = v["id"].as_str().unwrap();
            second.approve("stale");
            assert_eq!(second.view()["phase"], "pending");
            sleep(Duration::from_millis(900)).await;
            second.approve(id);
            second
                .share(
                    id,
                    vec![source.clone(), source.clone(), big.clone(), empty.clone()],
                )
                .unwrap();
            paired = true;
        }
        if !saved && v["files"].as_array().is_some_and(|files| files.len() == 6) {
            let path = root.path().join("saved");
            second
                .save(
                    v["id"].as_str().unwrap(),
                    v["files"][4]["id"].as_str().unwrap(),
                    &path,
                )
                .unwrap();
            assert_eq!(fs::read(path).unwrap(), vec![42u8; 2 * 1024 * 1024 + 1]);
            assert_eq!(v["files"][5]["size"], 0);
            saved = true;
        }
        let other = first.view();
        if other["phase"] == "pending" {
            assert_eq!(second.view()["phase"], "idle");
            sleep(Duration::from_millis(500)).await;
            first.end(other["id"].as_str().unwrap());
            rejected = true;
        }
        if let Some(status) = child.try_wait().unwrap() {
            assert!(status.success());
            break;
        }
        sleep(Duration::from_millis(40)).await;
    }
    assert!(child.try_wait().unwrap().is_some_and(|s| s.success()));
    assert!(paired && saved && rejected);
    let mut lengths = fs::read_dir(inbox)
        .unwrap()
        .map(|f| f.unwrap().metadata().unwrap().len())
        .collect::<Vec<_>>();
    lengths.sort_unstable();
    assert_eq!(lengths, [0, 2 * 1024 * 1024 + 1]);
    assert_eq!(second.view()["phase"], "idle");
    assert_eq!(
        fs::read_dir(root.path().join(second.hostname()))
            .unwrap()
            .count(),
        1
    );
}
