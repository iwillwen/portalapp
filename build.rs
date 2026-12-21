fn main() {
    #[cfg(feature = "desktop")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        use std::path::PathBuf;
        println!("cargo:rerun-if-changed=ui/Portal.ico");
        let icon = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("ui/Portal.ico");
        let script = PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("Portal.rc");
        let path = icon.to_string_lossy().replace('\\', "/");
        std::fs::write(&script, format!("1 ICON \"{path}\"\n")).unwrap();
        embed_resource::compile_for(&script, ["Portal"], embed_resource::NONE)
            .manifest_required()
            .expect("Windows icon resource");
    }
}
