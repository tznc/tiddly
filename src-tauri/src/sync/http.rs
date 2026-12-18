//! Blocking HTTP transport behind [`SupabaseRemote`](super::supabase::SupabaseRemote).
//!
//! The desktop app uses [`UreqHttp`]. Other transports (tests, a web
//! worker's synchronous XHR) implement [`Http`] instead.

use std::time::Duration;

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
            .map_err(|e| e.to_string())?;
        Ok(HttpResponse { status, body })
    }
}
