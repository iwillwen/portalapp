fn main() {
    if cfg!(all(
        feature = "mobile",
        not(any(feature = "desktop", feature = "cli"))
    )) {
        // Native clients never serve the browser shell.
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
        std::fs::write(out.join("assets.rs"), "&[]").unwrap();
        println!("cargo:rerun-if-changed=build.rs");
    } else {
        build_web();
    }
    #[cfg(feature = "desktop")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        use std::path::PathBuf;
        println!("cargo:rerun-if-changed=assets/Portal.ico");
        let icon = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("assets/Portal.ico");
        let script = PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("Portal.rc");
        let path = icon.to_string_lossy().replace('\\', "/");
        std::fs::write(&script, format!("1 ICON \"{path}\"\n")).unwrap();
        embed_resource::compile_for(&script, ["Portal"], embed_resource::NONE)
            .manifest_required()
            .expect("Windows icon resource");
    }
}

// Compile into Cargo's per-target directory so a concurrent Pages build
// cannot invalidate these content-hashed assets.
fn build_web() {
    use std::{env, fs, path::PathBuf, process::Command};
    for path in [
        "../web",
        "../../packages/sdk/src",
        "../../vite.config.mts",
        "../../tsconfig.json",
        "../../package.json",
        "../../package-lock.json",
        "../../services/signaling/release.json",
        "../../packages/cli/package.json",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let web = out.join("web");
    let status = Command::new("node")
        .current_dir("../..")
        .args([
            "node_modules/vite/bin/vite.js",
            "build",
            "--mode",
            "embedded",
            "--outDir",
        ])
        .arg(&web)
        .arg("--emptyOutDir")
        .status()
        .expect("Install Node.js and run npm ci before building Portal");
    assert!(
        status.success(),
        "Vite build failed. Run npm ci and npm run build:web to check dependencies"
    );
    let mut assets = String::from("&[\n");
    for item in fs::read_dir(web).unwrap() {
        let path = item.unwrap().path();
        let name = path.file_name().unwrap().to_str().unwrap();
        let mime = match path.extension().and_then(|s| s.to_str()) {
            Some("webmanifest") => "application/manifest+json",
            Some("js") => "text/javascript",
            Some("css") => "text/css",
            Some("png") => "image/png",
            Some("svg") => "image/svg+xml",
            Some("txt") => "text/plain",
            _ => continue,
        };
        assets.push_str(&format!(
            "({name:?},{mime:?},include_bytes!({path:?}) as &[u8]),\n"
        ));
    }
    assets.push(']');
    fs::write(out.join("assets.rs"), assets).unwrap();
}
