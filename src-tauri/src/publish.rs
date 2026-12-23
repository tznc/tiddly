//! Publishing to pub.tiddly.app. The webview builds the site with TiddlyWiki
//! (src/publish/site.ts) and gets presigned R2 URLs from the publish Edge
//! Function; this module supplies the tiddlers and does the uploads, which
//! keeps the webview clear of R2's CORS rules.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::app_core::AppResult;
use crate::TwFields;

/// Progress of the running upload, read by `publish_upload_progress`.
pub static PROGRESS: Mutex<PublishProgress> = Mutex::new(PublishProgress { done: 0, total: 0 });
const WORKERS: usize = 6;
const ATTEMPTS: usize = 3;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishFile {
    pub url: String,
    pub body: String,
    pub content_type: String,
    /// An image tiddler to upload instead of `body`, so its bytes never pass through the webview.
    #[serde(default)]
    pub tiddler: Option<String>,
    #[serde(skip)]
    pub bytes: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishProgress {
    pub done: usize,
    pub total: usize,
}

/// Every tiddler with all its fields, system tiddlers included: the site
/// builder needs `$:/SiteTitle`, `$:/DefaultTiddlers` and global macros.
pub fn all_tiddlers(snapshot: Vec<(String, TwFields)>) -> Vec<TwFields> {
    snapshot
        .into_iter()
        .map(|(title, mut fields)| {
            fields.insert("title".into(), title);
            fields
        })
        .collect()
}

/// PUTs every file, `WORKERS` at a time, retrying each up to `ATTEMPTS`
/// times. Stops at the first file that keeps failing.
pub fn upload<P, R>(files: &[PublishFile], put: P, mut report: R) -> AppResult<()>
where
    P: Fn(&PublishFile) -> Result<(), String> + Sync,
    R: FnMut(PublishProgress) + Send,
{
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    let failure: Mutex<Option<String>> = Mutex::new(None);
    let report = Mutex::new(&mut report);
    let total = files.len();
    thread::scope(|scope| {
        for _ in 0..WORKERS.min(total.max(1)) {
            scope.spawn(|| loop {
                if failure.lock().map(|f| f.is_some()).unwrap_or(true) {
                    return;
                }
                let index = next.fetch_add(1, Ordering::SeqCst);
                let Some(file) = files.get(index) else { return };
                let mut last = String::new();
                let ok = (0..ATTEMPTS).any(|attempt| {
                    if attempt > 0 {
                        thread::sleep(Duration::from_millis(250 * attempt as u64));
                    }
                    put(file).map_err(|e| last = e).is_ok()
                });
                if !ok {
                    if let Ok(mut f) = failure.lock() {
                        f.get_or_insert(last);
                    }
                    return;
                }
                let count = done.fetch_add(1, Ordering::SeqCst) + 1;
                if let Ok(mut r) = report.lock() {
                    (*r)(PublishProgress { done: count, total });
                }
            });
        }
    });
    match failure.into_inner().map_err(|e| e.to_string())? {
        Some(error) => Err(format!("upload failed: {error}")),
        None => Ok(()),
    }
}

pub fn http_put(file: &PublishFile) -> Result<(), String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_global(Some(Duration::from_secs(300)))
        .build()
        .into();
    let response = agent
        .put(&file.url)
        .header("content-type", &file.content_type)
        .send(file.bytes.as_deref().unwrap_or(file.body.as_bytes()))
        .map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    if (200..300).contains(&status) {
        Ok(())
    } else {
        Err(format!("HTTP {status}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    use std::sync::atomic::AtomicUsize;

    fn file(url: &str) -> PublishFile {
        PublishFile {
            url: url.into(),
            body: "x".into(),
            content_type: "text/html".into(),
            ..PublishFile::default()
        }
    }

    #[test]
    fn all_tiddlers_keeps_system_tiddlers_and_sets_titles() {
        let mut site_title = BTreeMap::new();
        site_title.insert("text".to_string(), "Notes".to_string());
        let got = all_tiddlers(vec![
            ("$:/SiteTitle".into(), site_title),
            ("Home".into(), BTreeMap::new()),
        ]);
        assert_eq!(
            got[0].get("title").map(String::as_str),
            Some("$:/SiteTitle")
        );
        assert_eq!(got[0].get("text").map(String::as_str), Some("Notes"));
        assert_eq!(got[1].get("title").map(String::as_str), Some("Home"));
    }

    #[test]
    fn upload_puts_every_file_and_reports_progress_to_the_total() {
        let files: Vec<_> = (0..20)
            .map(|i| file(&format!("https://r2.test/{i}")))
            .collect();
        let puts = AtomicUsize::new(0);
        let mut seen = Vec::new();
        upload(
            &files,
            |_| {
                puts.fetch_add(1, Ordering::SeqCst);
                Ok(())
            },
            |p| seen.push(p),
        )
        .unwrap();
        assert_eq!(puts.load(Ordering::SeqCst), 20);
        assert_eq!(seen.len(), 20);
        assert_eq!(seen.iter().map(|p| p.done).max(), Some(20));
        assert!(seen.iter().all(|p| p.total == 20));
    }

    #[test]
    fn upload_retries_a_flaky_put() {
        let tries = AtomicUsize::new(0);
        let flaky = |_: &PublishFile| {
            if tries.fetch_add(1, Ordering::SeqCst) < 2 {
                Err("503".to_string())
            } else {
                Ok(())
            }
        };
        upload(&[file("https://r2.test/a")], flaky, |_| {}).unwrap();
        assert_eq!(tries.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn upload_fails_when_a_file_keeps_failing() {
        let err = upload(
            &[file("https://r2.test/a")],
            |_| Err("HTTP 403".to_string()),
            |_| {},
        )
        .unwrap_err();
        assert_eq!(err, "upload failed: HTTP 403");
    }

    #[test]
    fn http_put_sends_the_body_and_content_type() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            use std::io::{Read, Write};
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            // Headers and body can arrive in separate reads.
            let mut bytes = Vec::new();
            let mut buf = [0u8; 4096];
            while !String::from_utf8_lossy(&bytes).ends_with("<p>hi</p>") {
                let n = stream.read(&mut buf).unwrap();
                if n == 0 {
                    break;
                }
                bytes.extend_from_slice(&buf[..n]);
            }
            let request = String::from_utf8_lossy(&bytes).to_string();
            stream
                .write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n")
                .unwrap();
            request
        });
        let f = PublishFile {
            url: format!("http://{addr}/w/a/v1/index.html"),
            body: "<p>hi</p>".into(),
            content_type: "text/html; charset=utf-8".into(),
            ..PublishFile::default()
        };
        http_put(&f).unwrap();
        let request = server.join().unwrap().to_lowercase();
        assert!(request.starts_with("put /w/a/v1/index.html"));
        assert!(request.contains("content-type: text/html; charset=utf-8"));
        assert!(request.ends_with("<p>hi</p>"));
    }
}
