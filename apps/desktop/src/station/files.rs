use super::*;
use std::collections::HashSet;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
pub(super) fn safe(raw: &str) -> String {
    let mut name: String = raw
        .chars()
        .map(|c| {
            if c.is_control()
                || "/\\:\"|<>?*".contains(c)
                || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
            {
                '_'
            } else {
                c
            }
        })
        .collect();
    while name.len() > 220 {
        name.pop();
    }
    let name = name.trim_matches(['.', ' ']);
    let base = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    if name.is_empty() {
        "file".into()
    } else if matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((base.starts_with("COM") || base.starts_with("LPT")) && base.len() == 4)
    {
        format!("_{name}")
    } else {
        name.into()
    }
}

// Dropping a transfer releases its slot even on cancellation.
pub(super) struct Transfer {
    desk: Station,
    id: String,
    send: bool,
    complete: bool,
}
impl Transfer {
    pub(super) fn receive(d: &Station, id: &str) -> Self {
        Self {
            desk: d.clone(),
            id: id.into(),
            send: false,
            complete: false,
        }
    }

    fn finish(&mut self, ids: &HashSet<String>) {
        if let Ok(s) = self.desk.lock().ready(&self.id) {
            for i in &mut s.files {
                if ids.contains(&i.id) {
                    i.done = true
                }
            }
        }
        self.complete = true;
    }
    pub(super) fn progress(&self, bytes: u64) {
        let mut st = self.desk.lock();
        if let Ok(s) = st.ready(&self.id) {
            let p = if self.send {
                &mut s.sending
            } else {
                &mut s.receiving
            };
            if let Some(p) = p {
                p.bytes = bytes
            }
            s.activity = Instant::now();
        }
    }
}
impl Drop for Transfer {
    fn drop(&mut self) {
        if let Ok(s) = self.desk.lock().ready(&self.id) {
            if self.send {
                s.sending = None;
                if !self.complete {
                    s.error = Some("下载中断，请检查源文件并重试".into())
                }
            } else {
                s.receiving = None
            }
            s.activity = Instant::now();
            s.seen = s.activity;
        }
    }
}
pub(super) async fn open(item: &Item) -> Result<tokio::fs::File> {
    ensure!(tokio::fs::symlink_metadata(&item.path).await?.is_file());
    let file = tokio::fs::File::open(&item.path).await?;
    let meta = file.metadata().await?;
    ensure!(meta.is_file() && meta.len() == item.size && meta.modified()? == item.modified);
    Ok(file)
}
async fn zip(items: Vec<Item>, sink: tokio::io::DuplexStream) -> Result<()> {
    use async_zip::{Compression, ZipEntryBuilder, base::write::ZipFileWriter};
    let mut writer = ZipFileWriter::with_tokio(sink);
    let mut used = HashSet::new();
    let mut buf = vec![0; 128 * 1024];
    for item in items {
        let mut file = open(&item).await?.take(item.size);
        let mut name = item.name.clone();
        let mut num = 2;
        while !used.insert(name.to_lowercase()) {
            name = format!("({num}) {}", item.name);
            num += 1
        }
        let entry = ZipEntryBuilder::new(name.into(), Compression::Stored);
        let mut w = writer.write_entry_stream(entry).await?;
        loop {
            let n = file.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            futures_util::AsyncWriteExt::write_all(&mut w, &buf[..n]).await?;
        }
        ensure!(file.limit() == 0);
        w.close().await?;
    }
    writer.close().await?;
    Ok(())
}

pub(super) struct Upload {
    guard: Transfer,
    dest: tokio::fs::File,
    path: tempfile::TempPath,
    permanent: bool,
    name: String,
    size: u64,
    written: u64,
    snippet: Option<Vec<u8>>,
}
impl Upload {
    pub fn start(d: &Station, id: &str, name: &str, size: u64) -> Result<Self> {
        let mut state = d.lock();
        let downloads = state.downloads.clone();
        let s = state.ready(id)?;
        ensure!(s.receiving.is_none(), "请等待上一个上传结束");
        let files = s.files.iter().filter(|f| f.source == Source::Phone);
        ensure!(
            files.clone().count() < 500
                && size <= (10u64 << 30) - files.map(|f| f.size).sum::<u64>(),
            "每次最多接收 500 个文件，共 10 GiB"
        );
        let name = safe(name);
        let (file, path) =
            tempfile::NamedTempFile::new_in(downloads.as_deref().unwrap_or(s.dir.path()))
                .context("无法保存，请检查接收目录和磁盘空间")?
                .into_parts();
        s.receiving = Some(Progress {
            file_id: None,
            name: name.clone(),
            size,
            bytes: 0,
        });
        s.activity = Instant::now();
        Ok(Self {
            guard: Transfer::receive(d, id),
            dest: tokio::fs::File::from_std(file),
            snippet: None,
            path,
            name,
            size,
            written: 0,
            permanent: downloads.is_some(),
        })
    }
    pub fn mark_text(&mut self) {
        if cfg!(feature = "desktop") && self.size <= 4096 {
            self.snippet = Some(Vec::new());
        }
    }
    pub async fn push(&mut self, chunk: &[u8]) -> Result<()> {
        self.written += chunk.len() as u64;
        ensure!(self.written <= self.size, "上传超出声明大小");
        self.dest.write_all(chunk).await.context("无法写入文件")?;
        if let Some(snippet) = &mut self.snippet {
            snippet.extend_from_slice(chunk);
        }
        self.guard.progress(self.written);
        Ok(())
    }
    pub async fn finish(mut self) -> Result<()> {
        ensure!(self.written == self.size, "上传不完整");
        self.dest.flush().await.context("无法写入文件")?;
        drop(self.dest);
        let mut state = self.guard.desk.lock();
        let s = state.ready(&self.guard.id)?;
        let path = if self.permanent {
            downloads::publish(self.path, &self.name)
                .context("无法保存，请检查接收目录和磁盘空间")?
        } else {
            self.path.keep().context("无法保存临时文件")?
        };
        s.files.push(Item {
            source: Source::Phone,
            id: random_id(),
            name: self.name,
            size: self.size,
            done: true,
            path,
            modified: SystemTime::now(),
            text: self
                .snippet
                .and_then(|bytes| String::from_utf8(bytes).ok())
                .filter(|s| !s.trim().is_empty() && json!(s).to_string().len() < 14000),
            _temporary: None,
        });
        self.guard.complete = true;
        Ok(())
    }
}

pub(super) struct Archive {
    guard: Transfer,
    reader: tokio::io::DuplexStream,
    writer: tokio::task::JoinHandle<Result<()>>,
    ids: HashSet<String>,
    bytes: u64,
}
impl Archive {
    pub fn start(d: &Station, id: &str, expected: &[String]) -> Result<Self> {
        let mut state = d.lock();
        let s = state.ready(id)?;
        ensure!(s.sending.is_none(), "请等待下载完成");
        let items: Vec<_> = s
            .files
            .iter()
            .filter(|f| f.source == Source::Computer)
            .cloned()
            .collect();
        ensure!(
            !items.is_empty() && items.iter().map(|f| &f.id).eq(expected),
            "文件列表已变化"
        );
        s.error = None;
        s.sending = Some(Progress {
            file_id: None,
            name: "Portal.zip".into(),
            size: items.iter().map(|i| i.size).sum(),
            bytes: 0,
        });
        s.activity = Instant::now();
        let (sink, reader) = tokio::io::duplex(256 * 1024);
        Ok(Self {
            guard: Transfer {
                desk: d.clone(),
                id: id.into(),
                send: true,
                complete: false,
            },
            reader,
            writer: tokio::spawn(zip(items, sink)),
            ids: expected.iter().cloned().collect(),
            bytes: 0,
        })
    }
    pub async fn read(&mut self, buf: &mut [u8]) -> Result<usize> {
        let n = self.reader.read(buf).await?;
        self.bytes += n as u64;
        self.guard.progress(self.bytes);
        if n == 0 {
            (&mut self.writer).await??;
            self.guard.finish(&self.ids);
        }
        Ok(n)
    }
}
impl Drop for Archive {
    fn drop(&mut self) {
        self.writer.abort()
    }
}
