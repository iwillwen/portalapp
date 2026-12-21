//! Headless one-shot sender and interactive HTTP host.
mod http;
#[path = "../../../apps/desktop/src/desktop/identity.rs"]
mod identity;
use anyhow::{Context, Result, bail, ensure};
use portal::{
    env_or,
    station::{Config, Station},
};
use qrcode::{
    QrCode,
    render::{svg, unicode::Dense1x2},
};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{self, BufRead, IsTerminal, Write},
    path::PathBuf,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use tokio::time::{sleep, timeout};

const HELP: &str = r#"Portal CLI · 单次发送
portal-cli list-ips
portal-cli start --lan [--ip IPv4] [--receive-dir DIR] [--qr] [--json] [-- 文件…]
portal-cli send [--lan] [--ip IPv4] [选项] [--] 文件 [文件…]
  --qr             将二维码输出到终端的 stderr
  --svg PATH       另存二维码 SVG，不覆盖已有文件
  --json           stdout 输出 JSON Lines，首行为邀请
  --auto-approve   允许首个持有邀请的局域网设备下载，无需输入配对码
  --background     返回邀请后在后台继续服务，必须同时指定 --auto-approve
  --timeout SEC    限制等待扫码的时间，1 到 300 秒，默认 300
默认输出 URL，扫码后在终端输入手机显示的四位码。每次仅分享指定的普通文件。
可通过 QD_PUBLIC_BASE 覆盖公网入口。请只把邀请链接和二维码交给接收人。"#;

#[derive(Default)]
struct Options {
    lan: bool,
    interactive: bool,
    ip: Option<std::net::Ipv4Addr>,
    dir: Option<PathBuf>,
    paths: Vec<PathBuf>,
    svg: Option<PathBuf>,
    qr: bool,
    json: bool,
    auto: bool,
    bg: bool,
    wait: u64,
}
fn options() -> Result<Options> {
    let mut args = env::args_os().skip(1);
    let interactive = match args.next().as_deref().and_then(|s| s.to_str()) {
        Some("list-ips") => {
            for ip in Station::available_lan_ips() {
                println!("{ip}");
            }
            std::process::exit(0)
        }
        Some("send") => false,
        Some("start") => true,
        None | Some("-h" | "--help" | "help") => {
            println!("{HELP}");
            std::process::exit(0)
        }
        Some("--version" | "-V") => {
            println!("portal-cli {}", env!("CARGO_PKG_VERSION"));
            std::process::exit(0)
        }
        _ => bail!("{HELP}"),
    };
    let mut o = Options {
        interactive,
        wait: 300,
        ..Default::default()
    };
    let mut positional = false;
    while let Some(arg) = args.next() {
        match if positional { None } else { arg.to_str() } {
            Some("--") => positional = true,
            Some("--lan") => o.lan = true,
            Some("--ip") => {
                o.ip = Some(
                    args.next()
                        .context("Missing IPv4")?
                        .to_string_lossy()
                        .parse()?,
                )
            }
            Some("--receive-dir") => o.dir = Some(args.next().context("Missing directory")?.into()),
            Some("--qr") => o.qr = true,
            Some("--json") => o.json = true,
            Some("--auto-approve") => o.auto = true,
            Some("--background") => o.bg = true,
            Some("--svg") => o.svg = Some(args.next().context("缺少 SVG 路径")?.into()),
            Some("--timeout") => {
                o.wait = args
                    .next()
                    .context("缺少超时秒数")?
                    .to_string_lossy()
                    .parse()?
            }
            Some("-h" | "--help") => {
                println!("{HELP}");
                std::process::exit(0)
            }
            Some(v) if v.starts_with('-') => bail!("未知选项 {v}，文件名以 - 开头请使用 --"),
            _ => o.paths.push(arg.into()),
        }
    }
    ensure!((1..=300).contains(&o.wait), "等待时长需在 1–300 秒之间");
    ensure!(!o.bg || o.auto, "后台模式需显式指定 --auto-approve");
    ensure!(o.ip.is_none() || o.lan, "--ip requires --lan");
    ensure!(
        !interactive || (o.lan && !o.auto && !o.bg),
        "start --lan requires manual approval"
    );
    ensure!(interactive || o.dir.is_none(), "send is read only");
    ensure!(
        (if interactive { 0 } else { 1 }..=500).contains(&o.paths.len()),
        "请指定 1–500 个文件"
    );
    if let Some(path) = &o.svg {
        ensure!(!path.try_exists()?, "二维码文件已存在")
    }
    for path in &o.paths {
        ensure!(
            fs::symlink_metadata(path)
                .with_context(|| format!("无法读取 {}", path.display()))?
                .is_file(),
            "只能分享普通文件，目录请先压缩"
        );
        fs::File::open(path)?;
    }
    Ok(o)
}

fn print_invite(o: &Options, info: &Value) -> Result<()> {
    let url = info["url"].as_str().context("未获取连接地址")?;
    if o.qr || o.svg.is_some() {
        let qr = QrCode::new(url)?;
        if let Some(path) = &o.svg {
            let mut tmp = tempfile::NamedTempFile::new_in(
                path.parent()
                    .filter(|p| !p.as_os_str().is_empty())
                    .unwrap_or_else(|| std::path::Path::new(".")),
            )?;
            tmp.write_all(
                qr.render::<svg::Color>()
                    .min_dimensions(512, 512)
                    .build()
                    .as_bytes(),
            )?;
            tmp.persist_noclobber(path)?;
        }
        if o.qr {
            let image = qr.render::<Dense1x2>().build();
            for line in image.lines() {
                if io::stderr().is_terminal() {
                    eprintln!("\x1b[30;107m{line}\x1b[0m")
                } else {
                    eprintln!("{line}")
                }
            }
        }
    }
    if o.json {
        println!("{info}")
    } else {
        println!("{url}")
    }
    io::stdout().flush()?;
    Ok(())
}

fn background(o: &Options) -> Result<()> {
    let mut command = Command::new(env::current_exe()?);
    command
        .args(env::args_os().skip(1))
        .env("PORTAL_CLI_CHILD", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.spawn()?;
    let result = (|| {
        let mut line = String::new();
        io::BufReader::new(child.stdout.take().unwrap()).read_line(&mut line)?;
        ensure!(!line.is_empty(), "后台服务启动失败，请检查局域网和配置");
        let info: Value = serde_json::from_str(&line)?;
        print_invite(o, &info)
    })();
    if result.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    result
}

async fn serve(o: Options, child: bool) -> Result<()> {
    let (id, _) = identity::load()?;
    let base = if o.lan {
        identity::base_url("https://unused.invalid/")?
    } else {
        identity::base_url(&env_or("QD_PUBLIC_BASE", &id.public_base))?
    };
    let temp = tempfile::Builder::new().prefix("portal-cli-").tempdir()?;
    let cfg = Config {
        base,
        hostname: id.hostname,
        cache: temp.path().to_owned(),
    };
    let desk = if o.interactive {
        let desk = Station::new(cfg)?;
        let dir = o.dir.clone().unwrap_or(env::current_dir()?);
        fs::create_dir_all(&dir)?;
        ensure!(dir.is_dir(), "Invalid directory");
        desk.set_download_dir(dir.canonicalize()?);
        desk
    } else {
        Station::sender(cfg)?
    };
    desk.set_lan_only(o.lan);
    if let Some(ip) = o.ip {
        desk.select_lan_ip(ip)?;
    }
    let run = tokio::spawn(desk.clone().run());
    let link = timeout(Duration::from_secs(12), async {
        loop {
            if let Some(link) = desk.invite_url() {
                break link;
            }
            sleep(Duration::from_millis(50)).await
        }
    })
    .await
    .context("无法生成邀请，请连接局域网并检查 IPv4 网络")?;
    let started = Instant::now();
    let info = json!({"event":"invite","url":link,"pid":std::process::id(),"expiresIn":o.wait,"files":o.paths.len(),"svg":o.svg});
    if child {
        println!("{info}");
        io::stdout().flush()?
    } else {
        print_invite(&o, &info)?
    }
    let report = |event: &str| {
        if !child && o.json {
            println!("{}", json!({"event":event}));
        }
    };
    let result = async {
        loop {
            ensure!(
                started.elapsed() < Duration::from_secs(o.wait),
                "邀请已过期"
            );
            ensure!(
                desk.invite_url().is_none_or(|new| new == link),
                "邀请已失效，请重新发送"
            );
            if desk.view()["phase"] == "pending" {
                break;
            }
            sleep(Duration::from_millis(100)).await;
        }
        let state = desk.view();
        let id = state["id"].as_str().context("连接已结束")?;
        if o.interactive {
            return http::interact(&desk, id, &o).await;
        }
        if !o.auto {
            report("pending");
            eprint!("请输入手机显示的四位配对码，回车取消：");
            let (tx, rx) = tokio::sync::oneshot::channel();
            std::thread::spawn(move || {
                let mut line = String::new();
                if io::stdin().read_line(&mut line).is_ok() {
                    let _ = tx.send(line);
                }
            });
            let code = timeout(Duration::from_secs(60), rx)
                .await
                .context("配对已超时")??;
            ensure!(
                state["code"].as_str() == Some(code.trim()),
                "配对码不匹配，已取消"
            );
        }
        desk.approve(id);
        desk.share(id, o.paths.clone())?;
        report("ready");
        if !child && !o.json {
            eprintln!("已连接，请在手机上点击下载。按 Ctrl+C 结束。")
        }
        let mut served = None;
        loop {
            let view = desk.view();
            if view["id"] != id {
                break;
            }
            if served.is_none()
                && view["files"].as_array().is_some_and(|files| {
                    !files.is_empty() && files.iter().all(|f| f["done"] == true)
                })
            {
                served = Some(Instant::now());
                report("served");
            }
            if served.is_some_and(|t| t.elapsed() >= Duration::from_secs(10))
                && view["sending"].is_null()
            {
                break;
            }
            sleep(Duration::from_millis(250)).await;
        }
        ensure!(served.is_some(), "连接已结束，未确认全部文件传输完成");
        report("ended");
        Ok(())
    };
    let status = tokio::select! {result=result=>result,_=tokio::signal::ctrl_c()=>Err(anyhow::anyhow!("已取消"))};
    desk.close();
    run.abort();
    let _ = run.await;
    status
}
fn main() -> Result<()> {
    let o = options()?;
    let child = o.bg && env::var_os("PORTAL_CLI_CHILD").is_some();
    if o.bg && !child {
        return background(&o);
    }
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()?
        .block_on(serve(o, child))
}
