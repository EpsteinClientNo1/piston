//! The art cache: Steam's game art on this device, so covers still show with no network.
//!
//! The UI never loads Steam's CDN directly. It asks for `piston-art://localhost/<host>/<appid>/<file>` (on Windows
//! `http://piston-art.localhost/...`) and this module answers from a folder in the app's cache directory, going to the
//! CDN only for a file it does not have. Every path the UI can ask for is checked against a short list of Steam's own
//! fixed art file names for a numeric app id, so the UI cannot make Piston fetch or read anything else.
//!
//! * A file that is cached and less than a week old is served as it is. An older one is refreshed from the CDN, and the
//!   old copy is served if the CDN cannot be reached.
//! * A file the CDN does not have (a 404) is remembered for ten minutes; a failed connection makes the next requests
//!   skip the network for half a minute, so being offline costs nothing per tile.
//! * Only real images are kept (checked by their first bytes), at most 8 MB each.
//! * The cache stays under the size the person chose; when it grows past that, the oldest files go first.
//!
//! No credentials, no account data and no API calls are involved: these are public CDN files.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime},
};

use tauri::{http, AppHandle, Manager};
use tokio::sync::Semaphore;

use crate::settings::Settings;

const FRESH: Duration = Duration::from_secs(7 * 24 * 3600);
const MISS_MEMORY: Duration = Duration::from_secs(600);
const OFFLINE_MEMORY: Duration = Duration::from_secs(30);
const MAX_IMAGE: usize = 8 * 1024 * 1024;
/// Where the real files live. Tests point these at a local server.
const NEW: &str = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps";
const OLD: &str = "https://cdn.akamai.steamstatic.com/steam/apps";
const ICON: &str = "https://cdn.akamai.steamstatic.com/steamcommunity/public/images/apps";
/// The fixed art file names Steam's CDN uses per app (the same ones `src/data/art.js` lists).
const FILES: [&str; 6] = ["library_600x900.jpg", "library_hero.jpg", "header.jpg", "capsule_616x353.jpg", "capsule_231x87.jpg", "logo.png"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Host {
    New,
    Old,
    Icon,
}

impl Host {
    fn key(self) -> &'static str {
        match self {
            Host::New => "n",
            Host::Old => "o",
            Host::Icon => "i",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ArtRef {
    pub host: Host,
    pub app: u32,
    pub file: String,
}

impl ArtRef {
    /// `n/1145360/header.jpg`: which CDN path, which app, which fixed file name. Anything else is refused.
    pub fn parse(path: &str) -> Option<ArtRef> {
        let p = path.trim_start_matches('/');
        let mut parts = p.split('/');
        let (h, app, file) = (parts.next()?, parts.next()?, parts.next()?);
        if parts.next().is_some() || app.is_empty() || app.len() > 10 || !app.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let app: u32 = app.parse().ok().filter(|a| *a > 0)?;
        let host = match h {
            "n" => Host::New,
            "o" => Host::Old,
            "i" => Host::Icon,
            _ => return None,
        };
        let ok = match host {
            Host::Icon => file.strip_suffix(".jpg").is_some_and(|h| h.len() == 40 && h.bytes().all(|b| b.is_ascii_hexdigit())),
            _ => FILES.contains(&file),
        };
        ok.then(|| ArtRef { host, app, file: file.to_string() })
    }

    fn rel(&self) -> PathBuf {
        Path::new(self.host.key()).join(self.app.to_string()).join(&self.file)
    }
}

/// Where the CDN files are fetched from.
#[derive(Clone)]
pub struct Hosts {
    pub new: String,
    pub old: String,
    pub icon: String,
}

impl Default for Hosts {
    fn default() -> Self {
        Hosts { new: NEW.into(), old: OLD.into(), icon: ICON.into() }
    }
}

impl Hosts {
    fn url(&self, r: &ArtRef) -> String {
        let base = match r.host {
            Host::New => &self.new,
            Host::Old => &self.old,
            Host::Icon => &self.icon,
        };
        format!("{base}/{}/{}", r.app, r.file)
    }
}

/// What the first bytes say the file is. Anything that is not a picture is never stored or served.
pub fn sniff(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if b.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("image/png")
    } else if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else if b.starts_with(b"GIF8") {
        Some("image/gif")
    } else {
        None
    }
}

pub struct Art {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
}

#[derive(Default)]
struct Memory {
    missing: HashMap<ArtRef, Instant>,
    offline_until: Option<Instant>,
}

pub struct ArtCache {
    dir: Mutex<Option<PathBuf>>,
    http: reqwest::Client,
    hosts: Hosts,
    settings: Arc<Settings>,
    mem: Mutex<Memory>,
    gate: Semaphore,
    writes: AtomicU32,
}

impl ArtCache {
    pub fn new(settings: Arc<Settings>) -> Arc<ArtCache> {
        Self::with_hosts(settings, Hosts::default())
    }

    pub fn with_hosts(settings: Arc<Settings>, hosts: Hosts) -> Arc<ArtCache> {
        let http = reqwest::Client::builder().user_agent("Piston/0.1").timeout(Duration::from_secs(10)).connect_timeout(Duration::from_secs(5)).build().expect("http client");
        Arc::new(ArtCache { dir: Mutex::new(None), http, hosts, settings, mem: Mutex::new(Memory::default()), gate: Semaphore::new(6), writes: AtomicU32::new(0) })
    }

    /// Point at the folder the files live in. Called once at startup.
    pub fn init(&self, dir: &Path) {
        *self.dir.lock().unwrap() = Some(dir.to_path_buf());
    }

    fn root(&self) -> Option<PathBuf> {
        self.dir.lock().unwrap().clone()
    }

    fn read(&self, r: &ArtRef) -> Option<(Vec<u8>, Duration)> {
        let path = self.root()?.join(r.rel());
        let age = std::fs::metadata(&path).ok()?.modified().ok().and_then(|m| SystemTime::now().duration_since(m).ok()).unwrap_or_default();
        Some((std::fs::read(path).ok()?, age))
    }

    fn write(&self, r: &ArtRef, bytes: &[u8]) {
        let Some(root) = self.root() else { return };
        let path = root.join(r.rel());
        let Some(dir) = path.parent() else { return };
        if std::fs::create_dir_all(dir).is_err() {
            return;
        }
        let tmp = path.with_extension("part");
        if std::fs::write(&tmp, bytes).is_ok() && std::fs::rename(&tmp, &path).is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
    }

    /// The picture for this reference: from disk when it is there and fresh, otherwise from the CDN. `None` means
    /// there is none (the CDN does not have it, or it is not cached and Steam cannot be reached).
    pub async fn get(&self, r: &ArtRef) -> Option<Art> {
        /* a copy that is not a picture (a damaged file) counts as no copy */
        let have = self.read(r).and_then(|(bytes, age)| sniff(&bytes).map(|mime| (Art { bytes, mime }, age)));
        let stale = match have {
            Some((art, age)) if age < FRESH => return Some(art),
            Some((art, _)) => Some(art),
            None => None,
        };
        {
            let m = self.mem.lock().unwrap();
            if m.offline_until.is_some_and(|t| Instant::now() < t) || m.missing.get(r).is_some_and(|t| t.elapsed() < MISS_MEMORY) {
                return stale;
            }
        }
        let _permit = self.gate.acquire().await.ok()?;
        match self.http.get(self.hosts.url(r)).send().await {
            Ok(res) if res.status().is_success() => match res.bytes().await {
                Ok(b) if b.len() <= MAX_IMAGE => match sniff(&b) {
                    Some(mime) => {
                        let bytes = b.to_vec();
                        self.write(r, &bytes);
                        self.trim_now_and_then();
                        Some(Art { bytes, mime })
                    }
                    None => {
                        self.remember_missing(r);
                        stale
                    }
                },
                Ok(_) => stale,
                Err(_) => {
                    self.go_offline();
                    stale
                }
            },
            Ok(res) if matches!(res.status().as_u16(), 403 | 404 | 410) => {
                self.remember_missing(r);
                stale
            }
            Ok(_) => stale,
            Err(_) => {
                self.go_offline();
                stale
            }
        }
    }

    fn remember_missing(&self, r: &ArtRef) {
        let mut m = self.mem.lock().unwrap();
        m.missing.retain(|_, t| t.elapsed() < MISS_MEMORY);
        m.missing.insert(r.clone(), Instant::now());
    }
    fn go_offline(&self) {
        self.mem.lock().unwrap().offline_until = Some(Instant::now() + OFFLINE_MEMORY);
    }

    /// Back online: forget the offline pause and every remembered 404.
    pub fn reset_memory(&self) {
        *self.mem.lock().unwrap() = Memory::default();
    }

    fn files(&self) -> Vec<(PathBuf, u64, SystemTime)> {
        let mut out = Vec::new();
        let Some(root) = self.root() else { return out };
        let mut stack = vec![root];
        while let Some(d) = stack.pop() {
            let Ok(rd) = std::fs::read_dir(&d) else { continue };
            for e in rd.flatten() {
                let p = e.path();
                match e.metadata() {
                    Ok(m) if m.is_dir() => stack.push(p),
                    Ok(m) => out.push((p, m.len(), m.modified().unwrap_or(SystemTime::UNIX_EPOCH))),
                    Err(_) => {}
                }
            }
        }
        out
    }

    /// How many files are saved and how many bytes they take.
    pub fn stats(&self) -> (u64, u64) {
        let f = self.files();
        (f.len() as u64, f.iter().map(|x| x.1).sum())
    }

    /// Bring the cache under the chosen size, oldest files first, down to 90% so it is not trimmed on every write.
    pub fn trim(&self) {
        self.trim_to(self.settings.art_cache_bytes());
    }

    fn trim_to(&self, cap: u64) {
        let mut files = self.files();
        let mut total: u64 = files.iter().map(|f| f.1).sum();
        if total <= cap {
            return;
        }
        files.sort_by_key(|f| f.2);
        let goal = cap / 10 * 9;
        for (p, size, _) in files {
            if total <= goal {
                break;
            }
            if std::fs::remove_file(&p).is_ok() {
                total -= size;
            }
        }
    }

    /// Checked at most once in a while: a full directory walk per write would be wasteful.
    fn trim_now_and_then(&self) {
        if self.writes.fetch_add(1, Ordering::Relaxed) % 50 == 49 {
            self.trim();
        }
    }

    /// Delete every saved picture.
    pub fn clear(&self) {
        if let Some(root) = self.root() {
            for sub in ["n", "o", "i"] {
                let _ = std::fs::remove_dir_all(root.join(sub));
            }
        }
        self.reset_memory();
    }
}

/// Decode `%XX` escapes. The webview encodes the whole path (slashes included) when it builds the URL.
pub fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(h, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Answer one `piston-art` request.
pub async fn respond(cache: &ArtCache, uri_path: &str) -> http::Response<Vec<u8>> {
    let art = match percent_decode(uri_path).and_then(|p| ArtRef::parse(&p)) {
        Some(r) => cache.get(&r).await,
        None => None,
    };
    let build = http::Response::builder().header("Access-Control-Allow-Origin", "*");
    match art {
        Some(a) => build.status(200).header("Content-Type", a.mime).header("Cache-Control", "private, max-age=3600").body(a.bytes),
        None => build.status(404).header("Cache-Control", "no-store").body(Vec::new()),
    }
    .expect("static response parts are valid")
}

/// Register where the files live, from the app's cache folder.
pub fn init_from(app: &AppHandle) {
    if let (Ok(dir), Some(cache)) = (app.path().app_cache_dir(), app.try_state::<Arc<ArtCache>>()) {
        cache.init(&dir.join("art"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use tempfile::tempdir;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    const JPEG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4];

    fn r(host: Host, app: u32, file: &str) -> ArtRef {
        ArtRef { host, app, file: file.into() }
    }

    #[test]
    fn only_fixed_art_names_for_numeric_apps_parse() {
        assert_eq!(ArtRef::parse("n/1145360/header.jpg"), Some(r(Host::New, 1145360, "header.jpg")));
        assert_eq!(ArtRef::parse("/o/413150/library_600x900.jpg"), Some(r(Host::Old, 413150, "library_600x900.jpg")));
        let icon = format!("i/7/{}.jpg", "ab".repeat(20));
        assert!(ArtRef::parse(&icon).is_some());
        for bad in [
            "", "n", "n/1/", "n/0/header.jpg", "n/abc/header.jpg", "n/1/other.jpg", "n/1/../header.jpg", "n/1/header.jpg/x", "x/1/header.jpg",
            "n/99999999999/header.jpg", "n/-1/header.jpg", "i/7/short.jpg", "i/7/header.jpg", "n/1/header.jpg?x", "n/1/%2e%2e", "n//header.jpg",
        ] {
            assert!(ArtRef::parse(bad).is_none(), "{bad}");
        }
        /* a traversal that survives percent decoding is still refused */
        assert!(percent_decode("n%2F1%2F..%2Fheader.jpg").and_then(|p| ArtRef::parse(&p)).is_none());
    }

    #[test]
    fn the_webviews_encoded_path_decodes() {
        assert_eq!(percent_decode("/n%2F1145360%2Fheader.jpg").as_deref(), Some("/n/1145360/header.jpg"));
        assert_eq!(percent_decode("/n/1/header.jpg").as_deref(), Some("/n/1/header.jpg"));
        assert!(percent_decode("/%zz").is_none() && percent_decode("/%2").is_none());
    }

    #[test]
    fn only_pictures_are_recognised() {
        assert_eq!(sniff(JPEG), Some("image/jpeg"));
        assert_eq!(sniff(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0]), Some("image/png"));
        assert_eq!(sniff(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert!(sniff(b"<html>nope</html>").is_none() && sniff(b"").is_none());
    }

    /// A tiny HTTP server: answers `/<app>/<file>` with what `route` says, counting the requests.
    async fn serve(route: impl Fn(&str) -> (u16, Vec<u8>) + Send + Sync + 'static) -> (String, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let hits = Arc::new(AtomicUsize::new(0));
        let (h, route) = (hits.clone(), Arc::new(route));
        tokio::spawn(async move {
            loop {
                let Ok((mut s, _)) = listener.accept().await else { return };
                let (h, route) = (h.clone(), route.clone());
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 2048];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let line = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or_default().to_string();
                    let path = line.split(' ').nth(1).unwrap_or("/").to_string();
                    h.fetch_add(1, Ordering::SeqCst);
                    let (code, body) = route(&path);
                    let head = format!("HTTP/1.1 {code} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                    let _ = s.write_all(head.as_bytes()).await;
                    let _ = s.write_all(&body).await;
                });
            }
        });
        (base, hits)
    }

    fn cache(base: &str, dir: &Path) -> Arc<ArtCache> {
        let settings = Settings::new();
        let c = ArtCache::with_hosts(settings, Hosts { new: base.into(), old: format!("{base}/old"), icon: format!("{base}/icon") });
        c.init(dir);
        c
    }

    #[tokio::test]
    async fn a_picture_is_fetched_once_then_served_from_disk() {
        let (base, hits) = serve(|_| (200, JPEG.to_vec())).await;
        let d = tempdir().unwrap();
        let c = cache(&base, d.path());
        let want = r(Host::New, 7, "header.jpg");
        let a = c.get(&want).await.unwrap();
        assert_eq!((a.bytes.as_slice(), a.mime), (JPEG, "image/jpeg"));
        assert!(d.path().join("n/7/header.jpg").is_file());
        for _ in 0..3 {
            assert!(c.get(&want).await.is_some());
        }
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn it_still_answers_with_the_network_gone() {
        let (base, _) = serve(|_| (200, JPEG.to_vec())).await;
        let d = tempdir().unwrap();
        let want = r(Host::New, 7, "header.jpg");
        assert!(cache(&base, d.path()).get(&want).await.is_some());
        /* a new cache over the same folder, pointed at a port nobody listens on */
        let off = cache("http://127.0.0.1:1", d.path());
        assert!(off.get(&want).await.is_some(), "cached art is served offline");
        assert!(off.get(&r(Host::New, 8, "header.jpg")).await.is_none(), "uncached art is simply missing");
    }

    #[tokio::test]
    async fn a_404_is_remembered_and_not_stored() {
        let (base, hits) = serve(|_| (404, Vec::new())).await;
        let d = tempdir().unwrap();
        let c = cache(&base, d.path());
        let want = r(Host::New, 9, "library_600x900.jpg");
        assert!(c.get(&want).await.is_none());
        assert!(c.get(&want).await.is_none());
        assert_eq!(hits.load(Ordering::SeqCst), 1, "asked once, not per tile");
        assert!(!d.path().join("n/9/library_600x900.jpg").exists());
        c.reset_memory();
        assert!(c.get(&want).await.is_none());
        assert_eq!(hits.load(Ordering::SeqCst), 2, "coming back online forgets it");
    }

    #[tokio::test]
    async fn going_offline_stops_the_network_asking() {
        let d = tempdir().unwrap();
        let c = cache("http://127.0.0.1:1", d.path());
        assert!(c.get(&r(Host::New, 1, "header.jpg")).await.is_none());
        assert!(c.mem.lock().unwrap().offline_until.is_some());
    }

    #[tokio::test]
    async fn something_that_is_not_a_picture_is_never_kept() {
        let (base, _) = serve(|_| (200, b"<html>captive portal</html>".to_vec())).await;
        let d = tempdir().unwrap();
        let c = cache(&base, d.path());
        assert!(c.get(&r(Host::New, 3, "header.jpg")).await.is_none());
        assert!(!d.path().join("n/3/header.jpg").exists());
    }

    #[tokio::test]
    async fn an_old_copy_is_refreshed_and_kept_if_the_cdn_is_down() {
        let (base, hits) = serve(|_| (200, [JPEG, b"new"].concat())).await;
        let d = tempdir().unwrap();
        let want = r(Host::Old, 5, "header.jpg");
        let file = d.path().join("o/5/header.jpg");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, JPEG).unwrap();
        let old = SystemTime::now() - Duration::from_secs(10 * 24 * 3600);
        std::fs::File::options().write(true).open(&file).unwrap().set_modified(old).unwrap();
        let c = cache(&base, d.path());
        let a = c.get(&want).await.unwrap();
        assert!(a.bytes.ends_with(b"new"), "refreshed");
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        /* make it old again and take the network away: the old copy is served */
        std::fs::File::options().write(true).open(&file).unwrap().set_modified(old).unwrap();
        let off = cache("http://127.0.0.1:1", d.path());
        assert!(off.get(&want).await.unwrap().bytes.ends_with(b"new"));
    }

    #[tokio::test]
    async fn the_response_is_a_picture_or_a_plain_404() {
        let (base, _) = serve(|p| if p.contains("/7/") { (200, JPEG.to_vec()) } else { (404, Vec::new()) }).await;
        let d = tempdir().unwrap();
        let c = cache(&base, d.path());
        let ok = respond(&c, "/n%2F7%2Fheader.jpg").await;
        assert_eq!(ok.status(), 200);
        assert_eq!(ok.headers()["content-type"], "image/jpeg");
        assert_eq!(respond(&c, "/n%2F8%2Fheader.jpg").await.status(), 404);
        for bad in ["/", "/n%2F7%2F..%2F..%2Fsecret", "/etc/passwd", "/n%2Fx%2Fheader.jpg"] {
            assert_eq!(respond(&c, bad).await.status(), 404, "{bad}");
        }
    }

    #[test]
    fn the_cache_trims_oldest_first_and_clears() {
        let d = tempdir().unwrap();
        let c = ArtCache::new(Settings::new());
        c.init(d.path());
        let big = vec![0xFFu8; 400 * 1024];
        for (i, age) in [(1u32, 300u64), (2, 200), (3, 100)] {
            let f = d.path().join(format!("n/{i}/header.jpg"));
            std::fs::create_dir_all(f.parent().unwrap()).unwrap();
            std::fs::write(&f, &big).unwrap();
            std::fs::File::options().write(true).open(&f).unwrap().set_modified(SystemTime::now() - Duration::from_secs(age)).unwrap();
        }
        assert_eq!(c.stats(), (3, 3 * 400 * 1024));
        c.trim_to(10 * 1024 * 1024);
        assert_eq!(c.stats().0, 3, "under the cap nothing goes");
        /* a 1 MB cap trims to 90% of it: the two newest (800 KB) fit, the oldest goes */
        c.trim_to(1024 * 1024);
        assert_eq!(c.stats().0, 2);
        assert!(!d.path().join("n/1/header.jpg").exists() && d.path().join("n/3/header.jpg").exists());
        c.clear();
        assert_eq!(c.stats(), (0, 0));
    }
}
