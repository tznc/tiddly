//! Blocking HTTP transport behind [`SupabaseRemote`](super::supabase::SupabaseRemote).
//!
//! The desktop app uses [`UreqHttp`]. Other transports (tests, a web
//! worker's synchronous XHR) implement [`Http`] instead.

use std::time::Duration;

/// The error of [`Http::send`] when a response is over its `max_body`.
pub const BODY_TOO_LARGE: &str = "the response body is too large";

/// Default response body limit, the same as ureq's `read_to_string`.
pub const MAX_BODY_BYTES: u64 = 10 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpRequest {
    pub method: &'static str,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpResponse {
    pub status: u16,
    pub body: Vec<u8>,
}

pub trait Http: Send + Sync {
    /// Sends `req` and reads at most `max_body` bytes of the response.
    /// Non-2xx statuses are responses, not errors; `Err` is a network or
    /// transport failure.
    fn send(&self, req: HttpRequest, max_body: u64) -> Result<HttpResponse, String>;
}

#[cfg(not(target_arch = "wasm32"))]
pub struct UreqHttp {
    agent: ureq::Agent,
}

#[cfg(not(target_arch = "wasm32"))]
impl UreqHttp {
    pub fn new() -> Self {
        let agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(30)))
            .build()
            .into();
        Self { agent }
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl Default for UreqHttp {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl Http for UreqHttp {
    fn send(&self, req: HttpRequest, max_body: u64) -> Result<HttpResponse, String> {
        let mut builder = ureq::http::Request::builder()
            .method(req.method)
            .uri(&req.url);
        for (name, value) in &req.headers {
            builder = builder.header(name, value);
        }
        // GET requests carry no body.
        let sent = if req.method == "GET" {
            builder.body(()).map(|request| self.agent.run(request))
        } else {
            builder
                .body(req.body)
                .map(|request| self.agent.run(request))
        };
        let mut response = sent
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
        let status = response.status().as_u16();
        let body = response
            .body_mut()
            .with_config()
            .limit(max_body)
            .read_to_vec()
            .map_err(|e| match e {
                ureq::Error::BodyExceedsLimit(_) => BODY_TOO_LARGE.into(),
                e => e.to_string(),
            })?;
        Ok(HttpResponse { status, body })
    }
}

/// The web worker's transport: a synchronous `XMLHttpRequest`. Browsers allow
/// a synchronous request with a binary response only in a worker, so the web
/// app runs the core there.
#[cfg(target_arch = "wasm32")]
pub struct XhrHttp;

#[cfg(target_arch = "wasm32")]
impl Http for XhrHttp {
    fn send(&self, req: HttpRequest, max_body: u64) -> Result<HttpResponse, String> {
        use web_sys::{XmlHttpRequest, XmlHttpRequestResponseType};
        let js = |error: wasm_bindgen::JsValue| format!("{error:?}");
        let xhr = XmlHttpRequest::new().map_err(js)?;
        xhr.open_with_async(req.method, &req.url, false)
            .map_err(js)?;
        xhr.set_response_type(XmlHttpRequestResponseType::Arraybuffer);
        for (name, value) in &req.headers {
            xhr.set_request_header(name, value).map_err(js)?;
        }
        let mut body = req.body;
        if body.is_empty() {
            xhr.send()
        } else {
            xhr.send_with_opt_u8_array(Some(&mut body))
        }
        .map_err(|error| format!("{} {}: {error:?}", req.method, req.url))?;
        let status = xhr.status().map_err(js)?;
        let bytes = js_sys::Uint8Array::new(&xhr.response().map_err(js)?);
        if u64::from(bytes.length()) > max_body {
            return Err(BODY_TOO_LARGE.into());
        }
        Ok(HttpResponse {
            status,
            body: bytes.to_vec(),
        })
    }
}
