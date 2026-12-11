//! Steam OpenID 2.0 sign-in for a desktop app.
//!
//! Steam is an OpenID provider. Piston sends the person to Steam's own login page in their normal browser, so the
//! password and Steam Guard stay on steamcommunity.com and never touch Piston. When they finish, Steam redirects the
//! browser to a one-shot listener on `127.0.0.1` (random port, this process only). That request carries a signed
//! assertion. Piston does not trust it on sight: it checks the fields it needs are signed, then asks Steam
//! (`check_authentication`) whether the assertion is genuine, and only then takes the SteamID out of it.
//!
//! Steam returns the SteamID and nothing else. No password, no token, no cookie.

use std::{sync::Arc, time::Duration};

use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::Notify,
    time::Instant,
};

use crate::{steam::SteamClient, webapi::valid_steamid};

pub const OP_ENDPOINT: &str = "https://steamcommunity.com/openid/login";
const NS: &str = "http://specs.openid.net/auth/2.0";
const SELECT: &str = "http://specs.openid.net/auth/2.0/identifier_select";
const RETURN_PATH: &str = "/openid/return";
const MAX_REQUEST: usize = 16 * 1024;

/// A sign-in that has been started: the listener is open and waiting for the browser to come back.
pub struct Pending {
    listener: TcpListener,
    state: String,
    pub return_to: String,
    /// The URL to open in the browser.
    pub login_url: String,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// A random one-time value that ties the return request to this sign-in attempt.
fn nonce() -> Result<String, String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|_| "Couldn’t get random bytes from the system".to_string())?;
    Ok(hex(&b))
}

fn encode(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            o.push(b as char);
        } else {
            o.push_str(&format!("%{b:02X}"));
        }
    }
    o
}

/// The Steam login URL for a given return address.
pub fn login_url(op: &str, realm: &str, return_to: &str) -> String {
    let q = [
        ("openid.ns", NS),
        ("openid.mode", "checkid_setup"),
        ("openid.return_to", return_to),
        ("openid.realm", realm),
        ("openid.identity", SELECT),
        ("openid.claimed_id", SELECT),
    ];
    let q: Vec<String> = q.iter().map(|(k, v)| format!("{k}={}", encode(v))).collect();
    format!("{op}?{}", q.join("&"))
}

/// Open the loopback listener and build the Steam login URL.
pub async fn begin(op: &str) -> Result<Pending, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| format!("Couldn’t open a local port for Steam to return to: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let state = nonce()?;
    let realm = format!("http://127.0.0.1:{port}/");
    let return_to = format!("http://127.0.0.1:{port}{RETURN_PATH}?state={state}");
    let login_url = login_url(op, &realm, &return_to);
    Ok(Pending { listener, state, return_to, login_url })
}

/* ---------- the tiny HTTP side ---------- */

/// `GET /path?query HTTP/1.1` → (path, query pairs). Anything else is not a request Piston answers.
pub fn parse_request(head: &str) -> Option<(String, Vec<(String, String)>)> {
    let line = head.lines().next()?;
    let mut parts = line.split(' ');
    if parts.next()? != "GET" {
        return None;
    }
    let target = parts.next()?;
    if !parts.next()?.starts_with("HTTP/1.") {
        return None;
    }
    let url = tauri::Url::parse(&format!("http://127.0.0.1{target}")).ok()?;
    let pairs = url.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
    Some((url.path().to_string(), pairs))
}

async fn read_head(s: &mut TcpStream) -> Option<String> {
    let mut buf = Vec::with_capacity(2048);
    let mut chunk = [0u8; 2048];
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let left = deadline.checked_duration_since(Instant::now())?;
        let n = tokio::time::timeout(left, s.read(&mut chunk)).await.ok()?.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.windows(4).any(|w| w == b"\r\n\r\n") {
            return String::from_utf8(buf).ok();
        }
        if buf.len() > MAX_REQUEST {
            return None;
        }
    }
}

async fn reply(s: &mut TcpStream, status: &str, title: &str, text: &str) {
    let body = format!(
        "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\"><title>{title}</title>\
         <style>body{{font:16px system-ui,sans-serif;background:#181818;color:#eee;display:grid;place-items:center;height:100vh;margin:0}}\
         main{{max-width:28em;padding:24px;text-align:center}}h1{{font-size:20px;font-weight:600}}p{{color:#aaa}}</style>\
         <main><h1>{title}</h1><p>{text}</p></main>"
    );
    let head = format!(
        "HTTP/1.1 {status}\r\ncontent-type: text/html; charset=utf-8\r\ncontent-length: {}\r\ncache-control: no-store\r\nreferrer-policy: no-referrer\r\nconnection: close\r\n\r\n",
        body.len()
    );
    let _ = s.write_all(head.as_bytes()).await;
    let _ = s.write_all(body.as_bytes()).await;
    let _ = s.shutdown().await;
}

/// What came back: the assertion's fields and the open connection, so the page can say how it went.
pub struct Returned {
    pub params: Vec<(String, String)>,
    pub conn: TcpStream,
}

/// Why waiting ended without an assertion.
#[derive(Debug, PartialEq)]
pub enum Wait {
    Cancelled,
    TimedOut,
    Io(String),
}

impl Pending {
    /// Wait for the browser to come back with this attempt's `state`. Requests for other paths (a favicon, a probe),
    /// requests with a wrong or missing `state`, and non-GET requests get a plain error page and are ignored.
    pub async fn wait(&self, cancel: &Notify, limit: Duration) -> Result<Returned, Wait> {
        let deadline = Instant::now() + limit;
        loop {
            let mut conn = tokio::select! {
                _ = cancel.notified() => return Err(Wait::Cancelled),
                _ = tokio::time::sleep_until(deadline) => return Err(Wait::TimedOut),
                a = self.listener.accept() => a.map_err(|e| Wait::Io(e.to_string()))?.0,
            };
            let Some(head) = read_head(&mut conn).await else { continue };
            match parse_request(&head) {
                Some((path, params)) if path == RETURN_PATH && params.iter().any(|(k, v)| k == "state" && *v == self.state) => {
                    return Ok(Returned { params, conn });
                }
                _ => reply(&mut conn, "404 Not Found", "Not found", "Piston is waiting for Steam. Switch back to the Steam sign-in page.").await,
            }
        }
    }
}

pub async fn finish_page(conn: &mut TcpStream, result: &Result<String, String>) {
    match result {
        Ok(_) => reply(conn, "200 OK", "You’re signed in", "You can close this tab and go back to Piston.").await,
        Err(_) => reply(conn, "200 OK", "Sign-in didn’t finish", "Go back to Piston to see what happened and try again.").await,
    }
}

/* ---------- checking the assertion ---------- */

fn get<'a>(params: &'a [(String, String)], key: &str) -> Option<&'a str> {
    params.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
}

/// The SteamID inside a claimed identity URL such as `https://steamcommunity.com/openid/id/7656119…`.
pub fn steamid_from_claimed(claimed: &str) -> Option<String> {
    let id = claimed.strip_prefix("https://steamcommunity.com/openid/id/").or_else(|| claimed.strip_prefix("http://steamcommunity.com/openid/id/"))?;
    valid_steamid(id).then(|| id.to_string())
}

/// Everything that can be checked locally. Steam's own signature check comes next.
pub fn check_fields(params: &[(String, String)], op: &str, return_to: &str) -> Result<String, String> {
    let bad = |why: &str| Err(format!("Steam’s reply didn’t check out ({why})."));
    match get(params, "openid.mode") {
        Some("id_res") => {}
        Some("cancel") => return Err("Sign-in was cancelled on Steam’s page.".into()),
        _ => return bad("unexpected mode"),
    }
    if get(params, "openid.ns") != Some(NS) {
        return bad("wrong protocol");
    }
    if get(params, "openid.op_endpoint") != Some(op) {
        return bad("not from Steam");
    }
    if get(params, "openid.return_to") != Some(return_to) {
        return bad("different return address");
    }
    /* the fields that name the person must be covered by Steam's signature, or they could have been added by anyone */
    let signed: Vec<&str> = get(params, "openid.signed").unwrap_or_default().split(',').collect();
    for needed in ["op_endpoint", "claimed_id", "return_to", "response_nonce"] {
        if !signed.contains(&needed) {
            return bad("unsigned fields");
        }
    }
    let claimed = get(params, "openid.claimed_id").unwrap_or_default();
    if let Some(identity) = get(params, "openid.identity") {
        if identity != claimed {
            return bad("identity mismatch");
        }
    }
    steamid_from_claimed(claimed).ok_or_else(|| "Steam’s reply didn’t check out (no SteamID).".to_string())
}

/// The body of Steam's `check_authentication` answer is `key:value` lines; the assertion is genuine only when it says `is_valid:true`.
pub fn is_valid(body: &str) -> bool {
    body.lines().any(|l| l.trim() == "is_valid:true")
}

/// Check an assertion end to end and return the SteamID it vouches for.
pub async fn verify(client: &SteamClient, op: &str, params: &[(String, String)], return_to: &str) -> Result<String, String> {
    let id = check_fields(params, op, return_to)?;
    /* send back exactly what Steam sent, with only the mode changed */
    let form: Vec<(String, String)> = params
        .iter()
        .filter(|(k, _)| k.starts_with("openid."))
        .map(|(k, v)| if k == "openid.mode" { (k.clone(), "check_authentication".to_string()) } else { (k.clone(), v.clone()) })
        .collect();
    let body = client.post_form(op, &form).await.map_err(|_| "Couldn’t reach Steam to confirm the sign-in.".to_string())?;
    if is_valid(&body) { Ok(id) } else { Err("Steam did not confirm that sign-in.".into()) }
}

/// Convenience for the caller: wait, verify, and answer the browser tab.
pub async fn complete(pending: Pending, client: &SteamClient, op: &str, cancel: Arc<Notify>, limit: Duration) -> Result<String, String> {
    let mut back = match pending.wait(&cancel, limit).await {
        Ok(b) => b,
        Err(Wait::Cancelled) => return Err("Sign-in was cancelled.".into()),
        Err(Wait::TimedOut) => return Err("Sign-in timed out. Start again when you are ready.".into()),
        Err(Wait::Io(e)) => return Err(format!("Sign-in failed: {e}")),
    };
    let result = verify(client, op, &back.params, &pending.return_to).await;
    finish_page(&mut back.conn, &result).await;
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    const RT: &str = "http://127.0.0.1:5000/openid/return?state=abc";
    const ID: &str = "76561198000000000";

    fn assertion() -> Vec<(String, String)> {
        let claimed = format!("https://steamcommunity.com/openid/id/{ID}");
        [
            ("state", "abc"),
            ("openid.ns", NS),
            ("openid.mode", "id_res"),
            ("openid.op_endpoint", OP_ENDPOINT),
            ("openid.claimed_id", claimed.as_str()),
            ("openid.identity", claimed.as_str()),
            ("openid.return_to", RT),
            ("openid.response_nonce", "2026-12-11T00:00:00ZAbCd"),
            ("openid.assoc_handle", "1234567890"),
            ("openid.signed", "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle"),
            ("openid.sig", "c2ln"),
        ]
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
    }
    fn without(mut p: Vec<(String, String)>, k: &str) -> Vec<(String, String)> {
        p.retain(|(n, _)| n != k);
        p
    }
    fn with(mut p: Vec<(String, String)>, k: &str, v: &str) -> Vec<(String, String)> {
        p.retain(|(n, _)| n != k);
        p.push((k.into(), v.into()));
        p
    }

    #[test]
    fn login_url_is_steams_own_page_and_carries_the_return_address() {
        let u = login_url(OP_ENDPOINT, "http://127.0.0.1:5000/", RT);
        assert!(u.starts_with("https://steamcommunity.com/openid/login?"));
        assert!(u.contains("openid.mode=checkid_setup"));
        assert!(u.contains("openid.return_to=http%3A%2F%2F127.0.0.1%3A5000%2Fopenid%2Freturn%3Fstate%3Dabc"));
        assert!(u.contains("openid.identity=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0%2Fidentifier_select"));
        assert!(!u.contains(' '));
    }

    #[test]
    fn request_parsing() {
        let (p, q) = parse_request("GET /openid/return?state=abc&openid.mode=id_res&x=a%20b HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        assert_eq!(p, "/openid/return");
        assert_eq!(q, vec![("state".into(), "abc".into()), ("openid.mode".into(), "id_res".into()), ("x".into(), "a b".into())]);
        assert!(parse_request("POST /openid/return HTTP/1.1\r\n\r\n").is_none());
        assert!(parse_request("GET /x\r\n\r\n").is_none());
        assert!(parse_request("").is_none());
    }

    #[test]
    fn steamid_extraction() {
        assert_eq!(steamid_from_claimed(&format!("https://steamcommunity.com/openid/id/{ID}")).as_deref(), Some(ID));
        assert_eq!(steamid_from_claimed(&format!("http://steamcommunity.com/openid/id/{ID}")).as_deref(), Some(ID));
        for bad in [
            "https://evil.example/openid/id/76561198000000000",
            "https://steamcommunity.com.evil.example/openid/id/76561198000000000",
            "https://steamcommunity.com/openid/id/123",
            "https://steamcommunity.com/openid/id/76561198000000000/extra",
            "",
        ] {
            assert_eq!(steamid_from_claimed(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_good_assertion_passes_the_local_checks() {
        assert_eq!(check_fields(&assertion(), OP_ENDPOINT, RT).as_deref(), Ok(ID));
    }

    #[test]
    fn bad_assertions_are_refused() {
        let a = assertion;
        assert!(check_fields(&with(a(), "openid.mode", "cancel"), OP_ENDPOINT, RT).unwrap_err().contains("cancelled"));
        assert!(check_fields(&with(a(), "openid.mode", "setup_needed"), OP_ENDPOINT, RT).is_err());
        assert!(check_fields(&with(a(), "openid.op_endpoint", "https://evil.example/openid/login"), OP_ENDPOINT, RT).is_err());
        assert!(check_fields(&with(a(), "openid.return_to", "http://127.0.0.1:5000/openid/return?state=zzz"), OP_ENDPOINT, RT).is_err());
        assert!(check_fields(&with(a(), "openid.claimed_id", "https://evil.example/openid/id/76561198000000000"), OP_ENDPOINT, RT).is_err());
        assert!(check_fields(&with(a(), "openid.identity", "https://steamcommunity.com/openid/id/76561198000000001"), OP_ENDPOINT, RT).is_err());
        assert!(check_fields(&without(a(), "openid.ns"), OP_ENDPOINT, RT).is_err());
        /* claimed_id not covered by the signature: anyone could have added it */
        assert!(check_fields(&with(a(), "openid.signed", "signed,op_endpoint,return_to,response_nonce"), OP_ENDPOINT, RT).is_err());
        assert!(check_fields(&without(a(), "openid.signed"), OP_ENDPOINT, RT).is_err());
    }

    #[test]
    fn steams_verdict() {
        assert!(is_valid("ns:http://specs.openid.net/auth/2.0\nis_valid:true\n"));
        assert!(is_valid("ns:http://specs.openid.net/auth/2.0\r\nis_valid:true\r\n"));
        assert!(!is_valid("ns:http://specs.openid.net/auth/2.0\nis_valid:false\n"));
        assert!(!is_valid(""));
        assert!(!is_valid("<html>is_valid:true is not a line</html>"));
    }

    /* ---- the whole flow against a local stand-in for Steam ---- */

    /// A one-request HTTP server that answers with `body`, and hands back the request it saw.
    async fn mock_steam(body: &'static str) -> (String, tokio::task::JoinHandle<String>) {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/openid/login", l.local_addr().unwrap());
        let h = tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let mut got = Vec::new();
            let mut b = [0u8; 4096];
            loop {
                let n = s.read(&mut b).await.unwrap();
                got.extend_from_slice(&b[..n]);
                let t = String::from_utf8_lossy(&got).to_string();
                if let Some(i) = t.find("\r\n\r\n") {
                    let len = t.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").and_then(|v| v.trim().parse::<usize>().ok())).unwrap_or(0);
                    if got.len() >= i + 4 + len {
                        break;
                    }
                }
            }
            let resp = format!("HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
            s.write_all(resp.as_bytes()).await.unwrap();
            let _ = s.shutdown().await;
            String::from_utf8_lossy(&got).to_string()
        });
        (url, h)
    }

    fn query_of(p: &Pending, op: &str) -> String {
        let a = assertion();
        let mut a = with(a, "openid.op_endpoint", op);
        a = with(a, "openid.return_to", &p.return_to);
        a = with(a, "state", &p.state);
        let q: Vec<String> = a.iter().map(|(k, v)| format!("{k}={}", encode(v))).collect();
        format!("{RETURN_PATH}?{}", q.join("&"))
    }

    #[tokio::test]
    async fn full_flow_with_a_confirming_steam() {
        let (op, steam) = mock_steam("ns:http://specs.openid.net/auth/2.0\nis_valid:true\n").await;
        let pending = begin(&op).await.unwrap();
        assert!(pending.login_url.starts_with(&op));
        let q = query_of(&pending, &op);
        let client = SteamClient::new();
        let cancel = Arc::new(Notify::new());
        let (op2, ret) = (op.clone(), pending.return_to.clone());
        let page = tokio::spawn({
            let pending_port = pending.listener.local_addr().unwrap().port();
            async move {
                /* a stray request first (favicon), then the real return */
                let mut s = TcpStream::connect(("127.0.0.1", pending_port)).await.unwrap();
                s.write_all(b"GET /favicon.ico HTTP/1.1\r\n\r\n").await.unwrap();
                let mut o = String::new();
                let _ = s.read_to_string(&mut o).await;
                assert!(o.starts_with("HTTP/1.1 404"));
                let mut s = TcpStream::connect(("127.0.0.1", pending_port)).await.unwrap();
                s.write_all(format!("GET {q} HTTP/1.1\r\n\r\n").as_bytes()).await.unwrap();
                let mut o = String::new();
                let _ = s.read_to_string(&mut o).await;
                o
            }
        });
        let id = {
            let mut back = pending.wait(&cancel, Duration::from_secs(5)).await.ok().unwrap();
            let r = verify(&client, &op2, &back.params, &ret).await;
            finish_page(&mut back.conn, &r).await;
            r
        };
        assert_eq!(id.as_deref(), Ok(ID));
        let browser_page = page.await.unwrap();
        assert!(browser_page.contains("You’re signed in"));
        /* Steam was asked to check the assertion, with the mode swapped and nothing added */
        let seen = steam.await.unwrap();
        assert!(seen.starts_with("POST /openid/login"));
        assert!(seen.contains("openid.mode=check_authentication"));
        assert!(seen.contains("openid.sig=c2ln"));
        assert!(!seen.contains("state="));
    }

    #[tokio::test]
    async fn steam_saying_no_refuses_the_sign_in() {
        let (op, _steam) = mock_steam("ns:http://specs.openid.net/auth/2.0\nis_valid:false\n").await;
        let pending = begin(&op).await.unwrap();
        let q = query_of(&pending, &op);
        let client = SteamClient::new();
        let ret = pending.return_to.clone();
        let port = pending.listener.local_addr().unwrap().port();
        let tab = tokio::spawn(async move {
            let mut s = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            s.write_all(format!("GET {q} HTTP/1.1\r\n\r\n").as_bytes()).await.unwrap();
            let mut o = String::new();
            let _ = s.read_to_string(&mut o).await;
            o
        });
        let mut back = pending.wait(&Notify::new(), Duration::from_secs(5)).await.ok().unwrap();
        let r = verify(&client, &op, &back.params, &ret).await;
        finish_page(&mut back.conn, &r).await;
        assert_eq!(r, Err("Steam did not confirm that sign-in.".into()));
        assert!(tab.await.unwrap().contains("didn’t finish"));
    }

    #[tokio::test]
    async fn a_return_with_the_wrong_state_is_ignored() {
        let pending = begin(OP_ENDPOINT).await.unwrap();
        let port = pending.listener.local_addr().unwrap().port();
        let tab = tokio::spawn(async move {
            let mut s = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            s.write_all(format!("GET {RETURN_PATH}?state=nope&openid.mode=id_res HTTP/1.1\r\n\r\n").as_bytes()).await.unwrap();
            let mut o = String::new();
            let _ = s.read_to_string(&mut o).await;
            o
        });
        /* answered with an error page, and the wait carries on until it times out */
        assert_eq!(pending.wait(&Notify::new(), Duration::from_millis(400)).await.err(), Some(Wait::TimedOut));
        assert!(tab.await.unwrap().starts_with("HTTP/1.1 404"));
    }

    #[tokio::test]
    async fn waiting_can_be_cancelled_and_times_out() {
        let pending = begin(OP_ENDPOINT).await.unwrap();
        let cancel = Notify::new();
        cancel.notify_one();
        assert_eq!(pending.wait(&cancel, Duration::from_secs(5)).await.err(), Some(Wait::Cancelled));
        assert_eq!(pending.wait(&Notify::new(), Duration::from_millis(100)).await.err(), Some(Wait::TimedOut));
    }
}
