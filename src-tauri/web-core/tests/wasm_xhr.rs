//! The web worker's HTTP transport (`XhrHttp`). Synchronous XHR with a binary
//! response only works in a worker, so these run in a dedicated worker. See
//! wasm_smoke.rs for how to run them.
#![cfg(target_arch = "wasm32")]

use tiddly_web_core::sync::http::{Http, HttpRequest, XhrHttp};
use wasm_bindgen_test::{wasm_bindgen_test, wasm_bindgen_test_configure};

wasm_bindgen_test_configure!(run_in_dedicated_worker);

fn get(url: &str) -> HttpRequest {
    HttpRequest {
        method: "GET",
        url: url.into(),
        headers: Vec::new(),
        body: Vec::new(),
    }
}

#[wasm_bindgen_test]
fn reads_the_status_and_body() {
    let response = XhrHttp.send(get("data:text/plain,hello"), 1024).unwrap();
    assert_eq!(response.status, 200);
    assert_eq!(response.body, b"hello");
}

#[wasm_bindgen_test]
fn refuses_a_body_over_the_limit() {
    assert!(XhrHttp.send(get("data:text/plain,hello"), 3).is_err());
}

#[wasm_bindgen_test]
fn reports_a_transport_failure_as_an_error() {
    assert!(XhrHttp
        .send(get("http://127.0.0.1:9/unreachable"), 1024)
        .is_err());
}
