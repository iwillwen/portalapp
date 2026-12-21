use super::*;

pub(super) async fn interact(desk: &Station, id: &str, o: &Options) -> Result<()> {
    let (tx, mut rx) = tokio::sync::mpsc::channel(8);
    std::thread::spawn(move || {
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            if tx.blocking_send(line).is_err() {
                break;
            }
        }
    });
    let code = desk.view()["code"].as_str().context("expired")?.to_owned();
    if o.json {
        println!("{}", json!({"event":"pending","code":code}));
    } else {
        eprintln!("Pairing code: {code} • allow {code} / reject")
    }
    let mut ready = false;
    let mut last = Value::Null;
    let mut seen = std::collections::HashSet::new();
    let mut tick = tokio::time::interval(Duration::from_millis(200));
    loop {
        tokio::select! {
            _=tick.tick()=>{
                let view=desk.view();
                if view["id"]!=id {break}
                if !ready {continue}
                let mut files=view["files"].clone();
                for f in files.as_array_mut().context("files")?{
                    let incoming=f["source"]=="phone";
                    f["source"]=json!(if incoming{"peer"}else{"local"});
                    let fid=f["id"].as_str().unwrap();
                    if incoming && seen.insert(fid.to_owned()) && let Some(path)=desk.saved_path(id,fid) {
                        if o.json {println!("{}",json!({"event":"saved","fileId":fid,"path":path}))}
                        else {println!("saved {:?}",path)}
                    }
                }
                if files!=last {
                    if o.json {println!("{}",json!({"event":"files","files":files}))}else{println!("{files}")}
                    last=files;
                }
            }
            line=rx.recv()=>{
                let Some(line)=line else {break};
                let msg=if o.json{serde_json::from_str(&line).unwrap_or(Value::Null)}else{
                    let (cmd,arg)=line.trim().split_once(' ').unwrap_or((line.trim(),""));
                    json!({"command":cmd,"code":arg,"path":arg,"id":arg})
                };
                match msg["command"].as_str().unwrap_or("") {
                    "allow" if !ready && msg["code"]==code=>{
                        desk.approve(id);
                        desk.share(id,o.paths.clone())?;
                        ready=true;
                        if o.json {println!("{}",json!({"event":"ready"}))}else{println!("ready")}
                    },
                    "reject"|"close"=>break,
                    "list" if ready=>last=Value::Null,
                    "share" if ready && msg["path"].is_string() && desk.share(id,vec![msg["path"].as_str().unwrap().into()]).is_ok()=>{},
                    "revoke" if ready && desk.revoke(id,msg["id"].as_str().unwrap_or("")).is_ok()=>{},
                    _=>if o.json{println!("{}",json!({"event":"error","message":"INVALID_COMMAND_OR_CODE"}))}else{eprintln!("Invalid command or code")}
                }
            }
        }
    }
    if o.json {
        println!("{}", json!({"event":"ended"}))
    }
    Ok(())
}
