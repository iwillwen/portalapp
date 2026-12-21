#![cfg(feature = "agent")]
use portal::hub;
#[tokio::test]
async fn no_signaling_or_invite_state() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, hub::public()).await.unwrap() });
    let c = reqwest::Client::new();
    for prefix in ["", "/store/012345678901234567890123456789ab"] {
        for op in ["offer", "answer", "poll"] {
            assert_eq!(
                c.post(format!("{base}{prefix}/rtc/desk"))
                    .json(&serde_json::json!({"op":op}))
                    .send()
                    .await
                    .unwrap()
                    .status(),
                404
            );
        }
        assert_eq!(
            c.get(format!("{base}{prefix}/guest-wifi"))
                .send()
                .await
                .unwrap()
                .status(),
            404
        );
        for (route, relative) in [("/", "./"), ("/s/Lab-Mac", "../")] {
            let body = c
                .get(format!("{base}{prefix}{route}"))
                .send()
                .await
                .unwrap()
                .text()
                .await
                .unwrap();
            let script = body
                .split_once(&format!("src=\"{relative}"))
                .unwrap_or_else(|| panic!("{prefix}{route} {body}"))
                .1
                .split('"')
                .next()
                .unwrap();
            assert!(script.starts_with("app-") && script.ends_with(".js"));
            let js = c
                .get(format!("{base}{prefix}/{script}"))
                .send()
                .await
                .unwrap();
            assert!(js.status().is_success());
            assert_eq!(js.headers()["content-type"], "text/javascript");
        }
        for path in ["style.css", "portal.png", "mark.svg", "transfer.svg"] {
            assert!(
                c.get(format!("{base}{prefix}/{path}"))
                    .send()
                    .await
                    .unwrap()
                    .status()
                    .is_success()
            );
        }
        assert_eq!(
            c.get(format!("{base}{prefix}/s/-mac"))
                .send()
                .await
                .unwrap()
                .status(),
            404
        );
    }
}
