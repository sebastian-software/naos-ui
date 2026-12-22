//! C-ABI WASM wrapper around the Naos compiler core.
//!
//! Per ADR 0025 this crate stays a thin boundary: `naos-core` remains
//! target-agnostic, and results cross the boundary as JSON using the serde
//! serialization the core already has. The module is built for
//! `wasm32-unknown-unknown` and has zero imports, so it instantiates in
//! browsers, Node, and edge runtimes without any shim.
//!
//! # Memory protocol
//!
//! Every buffer that crosses the boundary is an exact-length allocation
//! created by [`naos_alloc`] and released by [`naos_free`]. The caller
//! allocates and fills the UTF-8 request JSON, calls [`naos_transform`] with
//! a pointer-sized out-parameter for the response length, and receives the
//! response buffer pointer as the return value. Both the request and the
//! response buffer must be released with [`naos_free`].

use naos_core::{
    CompileMode, CompilerDiagnostic, PackageContext, TransformRequest as CoreTransformRequest,
    render_declarative_shadow_dom_module_with_inline_styles, transform_component_request,
};
use serde::{Deserialize, Serialize};

/// Transform request crossing the WASM boundary as JSON.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TransformRequest {
    /// Original TypeScript/TSX source.
    source: String,
    /// Filename used for parser source-type detection and diagnostics.
    filename: String,
    /// Package name used for tag derivation and registration metadata.
    package_name: String,
    /// Optional package version used for registration metadata.
    package_version: Option<String>,
    /// Validated Custom Element prefix for tag derivation.
    tag_prefix: String,
    /// DOM construction backend: `auto`, `imperative`, or `template`.
    dom_backend: Option<String>,
    /// Whether to generate a source map (`true` when omitted).
    sourcemap: Option<bool>,
    /// Compilation mode: `development`, `production`, or `auto` (`auto` when omitted).
    mode: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OkEnvelope<'a, T: Serialize> {
    ok: bool,
    core_version: &'a str,
    result: T,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ErrEnvelope<'a> {
    ok: bool,
    core_version: &'a str,
    message: &'a str,
    diagnostics: &'a [CompilerDiagnostic],
}

/// Declarative Shadow DOM render request crossing the WASM boundary as JSON.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RenderDsdRequest {
    /// Original TypeScript/TSX source.
    source: String,
    /// Filename used for parser source-type detection and diagnostics.
    filename: String,
    /// Package name used for tag derivation and registration metadata.
    package_name: String,
    /// Optional package version used for registration metadata.
    package_version: Option<String>,
    /// Validated Custom Element prefix for tag derivation.
    tag_prefix: String,
    /// Optional JSON object containing initial prop values.
    props_json: Option<String>,
    /// Optional JSON object with resolved `?inline` CSS by local import name.
    inline_styles_json: Option<String>,
}

/// Allocates an exact-length buffer the caller can fill with request bytes.
///
/// Returns a null pointer only when `len` is zero.
#[unsafe(no_mangle)]
pub extern "C" fn naos_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return std::ptr::null_mut();
    }
    let buffer = vec![0u8; len].into_boxed_slice();
    Box::into_raw(buffer).cast::<u8>()
}

/// Releases a buffer previously produced by [`naos_alloc`] or returned by
/// [`naos_transform`].
///
/// # Safety
///
/// `ptr` and `len` must describe exactly one live buffer produced by this
/// module; the buffer must not be released twice.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn naos_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let slice = std::ptr::slice_from_raw_parts_mut(ptr, len);
    drop(unsafe { Box::from_raw(slice) });
}

/// Transforms a component module described by a UTF-8 request JSON buffer.
///
/// Returns the response buffer pointer and writes its byte length to
/// `out_len`. The response contains JSON: `{ ok: true, coreVersion, result }`
/// with the serialized core `TransformResult` on success, or
/// `{ ok: false, coreVersion, message, diagnostics }` with structured
/// compiler diagnostics on failure. A malformed request is reported the same
/// way with an empty diagnostics list.
///
/// # Safety
///
/// `ptr` and `len` must describe a live, initialized buffer produced by
/// [`naos_alloc`] containing valid UTF-8, or `len` must be zero. `out_len`
/// must point to a writable `usize` slot (4 bytes on `wasm32`); when it is
/// null, nothing is produced and a null pointer is returned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn naos_transform(
    ptr: *const u8,
    len: usize,
    out_len: *mut usize,
) -> *mut u8 {
    if out_len.is_null() {
        return std::ptr::null_mut();
    }
    let request_bytes = unsafe { request_slice(ptr, len) };
    unsafe { write_response(transform_response(request_bytes), out_len) }
}

/// Prerenders a component module as Declarative Shadow DOM host HTML.
///
/// Same memory protocol and response envelope as [`naos_transform`]; the
/// success payload carries the serialized core render result.
///
/// # Safety
///
/// Same as [`naos_transform`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn naos_render_dsd(
    ptr: *const u8,
    len: usize,
    out_len: *mut usize,
) -> *mut u8 {
    if out_len.is_null() {
        return std::ptr::null_mut();
    }
    let request_bytes = unsafe { request_slice(ptr, len) };
    unsafe { write_response(render_dsd_response(request_bytes), out_len) }
}

/// Returns the compiler core version as a UTF-8 buffer.
///
/// # Safety
///
/// `out_len` must point to a writable `usize` slot (4 bytes on `wasm32`);
/// when it is null, a null pointer is returned. The returned buffer must be
/// released with [`naos_free`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn naos_core_version(out_len: *mut usize) -> *mut u8 {
    if out_len.is_null() {
        return std::ptr::null_mut();
    }
    unsafe { write_response(naos_core::core_version().to_owned(), out_len) }
}

/// Borrows the request buffer. `naos_alloc(0)` returns null, so a null
/// pointer or a zero length is an empty request (reported as malformed),
/// never a slice built from a null pointer.
///
/// # Safety
///
/// Unless `ptr` is null or `len` is zero, `ptr` and `len` must describe a
/// live, initialized buffer.
unsafe fn request_slice<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        return &[];
    }
    unsafe { std::slice::from_raw_parts(ptr, len) }
}

/// # Safety
///
/// `out_len` must be non-null and point to a writable `usize` slot.
unsafe fn write_response(response: String, out_len: *mut usize) -> *mut u8 {
    let response = response.into_bytes().into_boxed_slice();
    unsafe { out_len.write(response.len()) };
    Box::into_raw(response).cast::<u8>()
}

fn transform_response(request_bytes: &[u8]) -> String {
    let core_version = naos_core::core_version();
    let request: TransformRequest = match serde_json::from_slice(request_bytes) {
        Ok(request) => request,
        Err(error) => {
            return error_response_json(
                core_version,
                &format!("Malformed transform request: {error}"),
                &[],
            );
        }
    };

    let mode = match CompileMode::parse(request.mode.as_deref()) {
        Ok(mode) => mode,
        Err(error) => {
            let diagnostics =
                error.diagnostics_with_source(&request.filename, Some(&request.source));
            return error_response_json(core_version, &error.to_string(), &diagnostics);
        }
    };

    let core_request = CoreTransformRequest {
        source: request.source,
        filename: request.filename,
        package: PackageContext {
            name: request.package_name,
            version: request.package_version,
            tag_prefix: request.tag_prefix,
        },
        dom_backend: request.dom_backend,
        sourcemap: request.sourcemap,
        mode: Some(mode),
    };
    match transform_component_request(&core_request) {
        Ok(result) => ok_response_json(core_version, result),
        Err(error) => {
            let diagnostics =
                error.diagnostics_with_source(&core_request.filename, Some(&core_request.source));
            error_response_json(core_version, &error.to_string(), &diagnostics)
        }
    }
}

fn render_dsd_response(request_bytes: &[u8]) -> String {
    let core_version = naos_core::core_version();
    let request: RenderDsdRequest = match serde_json::from_slice(request_bytes) {
        Ok(request) => request,
        Err(error) => {
            return error_response_json(
                core_version,
                &format!("Malformed render request: {error}"),
                &[],
            );
        }
    };

    let package = PackageContext {
        name: request.package_name,
        version: request.package_version,
        tag_prefix: request.tag_prefix,
    };
    match render_declarative_shadow_dom_module_with_inline_styles(
        &request.source,
        &request.filename,
        &package,
        request.props_json.as_deref(),
        request.inline_styles_json.as_deref(),
    ) {
        Ok(result) => ok_response_json(core_version, result),
        Err(error) => {
            let diagnostics =
                error.diagnostics_with_source(&request.filename, Some(&request.source));
            error_response_json(core_version, &error.to_string(), &diagnostics)
        }
    }
}

fn ok_response_json<T: Serialize>(core_version: &str, result: T) -> String {
    serialize_envelope(
        core_version,
        &OkEnvelope {
            ok: true,
            core_version,
            result,
        },
    )
}

fn error_response_json(
    core_version: &str,
    message: &str,
    diagnostics: &[CompilerDiagnostic],
) -> String {
    serialize_envelope(
        core_version,
        &ErrEnvelope {
            ok: false,
            core_version,
            message,
            diagnostics,
        },
    )
}

fn serialize_envelope<T: Serialize>(core_version: &str, envelope: &T) -> String {
    serde_json::to_string(envelope).unwrap_or_else(|error| {
        let version = serde_json::to_string(core_version).unwrap_or_else(|_| "\"\"".to_owned());
        let message = serde_json::to_string(&format!("Failed to serialize WASM response: {error}"))
            .unwrap_or_else(|_| "\"Failed to serialize WASM response\"".to_owned());
        format!(r#"{{"ok":false,"coreVersion":{version},"message":{message},"diagnostics":[]}}"#)
    })
}

#[cfg(test)]
mod tests {
    use super::{naos_alloc, naos_core_version, naos_free, naos_render_dsd, naos_transform};

    type WasmEntry = unsafe extern "C" fn(*const u8, usize, *mut usize) -> *mut u8;

    fn call_json(entry: WasmEntry, request: &serde_json::Value) -> serde_json::Value {
        let request_bytes = request.to_string().into_bytes();
        let request_ptr = naos_alloc(request_bytes.len());
        let mut response_len = 0usize;
        let response_ptr = unsafe {
            std::ptr::copy_nonoverlapping(request_bytes.as_ptr(), request_ptr, request_bytes.len());
            entry(request_ptr, request_bytes.len(), &raw mut response_len)
        };
        let response_bytes =
            unsafe { std::slice::from_raw_parts(response_ptr, response_len) }.to_vec();
        unsafe {
            naos_free(request_ptr, request_bytes.len());
            naos_free(response_ptr, response_len);
        }
        serde_json::from_slice(&response_bytes).expect("response should be valid JSON")
    }

    fn call_transform(request: &serde_json::Value) -> serde_json::Value {
        call_json(naos_transform, request)
    }

    #[test]
    fn transform_round_trips_a_component_module() {
        let response = call_transform(&serde_json::json!({
            "source": "import { state } from \"@naos-ui/core\";\n\nexport function Counter() {\n  const count = state(0);\n  return <button onClick={() => count.set(count() + 1)}>{count()}</button>;\n}\n",
            "filename": "counter.wc.tsx",
            "packageName": "@naos-ui/playground",
            "packageVersion": "0.0.0",
            "tagPrefix": "play1",
        }));

        assert_eq!(response["ok"], true);
        // Core serde serialization is snake_case; the JS glue consumes it as-is.
        assert_eq!(response["result"]["tag_name"], "play1-counter");
        let code = response["result"]["code"]
            .as_str()
            .expect("code should be a string");
        assert!(code.contains("__naosDefineComponent(\"play1-counter\""));
        assert!(
            response["coreVersion"]
                .as_str()
                .is_some_and(|version| !version.is_empty())
        );
    }

    #[test]
    fn transform_accepts_the_template_dom_backend() {
        let response = call_transform(&serde_json::json!({
            "source": "export function StaticPanel() { return <section><span>Static</span></section>; }\n",
            "filename": "static-panel.wc.tsx",
            "packageName": "@naos-ui/playground",
            "packageVersion": "0.0.0",
            "tagPrefix": "play1",
            "domBackend": "template",
        }));

        assert_eq!(response["ok"], true);
        let code = response["result"]["code"]
            .as_str()
            .expect("code should be a string");
        assert!(code.contains("content.cloneNode(true)"));
    }

    #[test]
    fn transform_skips_source_maps_when_sourcemap_is_false() {
        let disabled = call_transform(&serde_json::json!({
            "source": "export function Panel() { return <section>Hi</section>; }\n",
            "filename": "panel.wc.tsx",
            "packageName": "@naos-ui/playground",
            "packageVersion": "0.0.0",
            "tagPrefix": "play1",
            "sourcemap": false,
        }));

        assert_eq!(disabled["ok"], true);
        assert!(disabled["result"]["map"].is_null());

        let enabled = call_transform(&serde_json::json!({
            "source": "export function Panel() { return <section>Hi</section>; }\n",
            "filename": "panel.wc.tsx",
            "packageName": "@naos-ui/playground",
            "packageVersion": "0.0.0",
            "tagPrefix": "play1",
            "sourcemap": true,
        }));

        assert_eq!(enabled["ok"], true);
        assert!(enabled["result"]["map"].is_object());
    }

    #[test]
    fn transform_reports_structured_diagnostics() {
        let response = call_transform(&serde_json::json!({
            "source": "export function Broken() {\n  return <p>{flag ? <b>yes</b> : <i>no</i>}</p>;\n}\n",
            "filename": "broken.wc.tsx",
            "packageName": "@naos-ui/playground",
            "packageVersion": null,
            "tagPrefix": "play1",
        }));

        assert_eq!(response["ok"], false);
        let diagnostics = response["diagnostics"]
            .as_array()
            .expect("diagnostics should be an array");
        assert!(!diagnostics.is_empty());
        assert_eq!(diagnostics[0]["code"], "NAOS_UNSUPPORTED_CONDITIONAL_JSX");
    }

    #[test]
    fn malformed_requests_fail_without_trapping() {
        let response = call_transform(&serde_json::json!({ "unexpected": true }));

        assert_eq!(response["ok"], false);
        assert!(
            response["message"]
                .as_str()
                .is_some_and(|message| message.contains("Malformed transform request"))
        );
    }

    #[test]
    fn empty_and_null_requests_fail_without_trapping() {
        for entry in [naos_transform as WasmEntry, naos_render_dsd] {
            let mut response_len = 0usize;
            let response_ptr = unsafe { entry(std::ptr::null(), 0, &raw mut response_len) };
            let response: serde_json::Value = serde_json::from_slice(unsafe {
                std::slice::from_raw_parts(response_ptr, response_len)
            })
            .expect("response should be valid JSON");
            unsafe { naos_free(response_ptr, response_len) };

            assert_eq!(response["ok"], false);
            assert!(
                response["message"]
                    .as_str()
                    .is_some_and(|message| message.starts_with("Malformed"))
            );
        }
    }

    #[test]
    fn null_out_len_returns_null() {
        let request = b"{}";
        let transform =
            unsafe { naos_transform(request.as_ptr(), request.len(), std::ptr::null_mut()) };
        let render =
            unsafe { naos_render_dsd(request.as_ptr(), request.len(), std::ptr::null_mut()) };
        let version = unsafe { naos_core_version(std::ptr::null_mut()) };

        assert!(transform.is_null());
        assert!(render.is_null());
        assert!(version.is_null());
    }

    #[test]
    fn render_dsd_round_trips_a_component_module() {
        let response = call_json(
            naos_render_dsd,
            &serde_json::json!({
                "source": "export function Badge({ label = \"Hi\" }) {\n  return <span>{label}</span>;\n}\n",
                "filename": "badge.wc.tsx",
                "packageName": "@naos-ui/playground",
                "packageVersion": "0.0.0",
                "tagPrefix": "play1",
                "propsJson": "{\"label\":\"Served\"}",
                "inlineStylesJson": null,
            }),
        );

        assert_eq!(response["ok"], true);
        assert_eq!(response["result"]["tag_name"], "play1-badge");
        let html = response["result"]["html"]
            .as_str()
            .expect("html should be a string");
        assert!(html.contains("<play1-badge"));
        assert!(html.contains("Served"));
    }

    #[test]
    fn core_version_is_exposed() {
        let mut version_len = 0usize;
        let version_ptr = unsafe { naos_core_version(&raw mut version_len) };
        let version = String::from_utf8(
            unsafe { std::slice::from_raw_parts(version_ptr, version_len) }.to_vec(),
        )
        .expect("version should be UTF-8");
        unsafe { naos_free(version_ptr, version_len) };

        assert_eq!(version, naos_core::core_version());
    }

    #[test]
    fn transform_honors_compile_mode_and_rejects_invalid_mode() {
        let source = "import { For, inspect, state } from \"@naos-ui/core\";\nexport function List() {\n  const items = state([{ id: 1, name: \"a\" }]);\n  inspect(items());\n  return <ul><For each={items()}>{(item) => <li key={item.id}>{item.name}</li>}</For></ul>;\n}\n";

        let prod = call_transform(&serde_json::json!({
            "source": source,
            "filename": "list.wc.tsx",
            "packageName": "@naos-ui/playground",
            "packageVersion": "0.0.0",
            "tagPrefix": "play1",
            "mode": "production",
        }));
        assert_eq!(prod["ok"], true);
        let prod_code = prod["result"]["code"].as_str().expect("code string");
        assert!(!prod_code.contains("warnDuplicateKey"));
        assert!(!prod_code.contains("console.debug"));
        assert!(!prod_code.contains("#isDevelopment"));
        assert!(!prod_code.contains("import.meta.env"));

        let dev = call_transform(&serde_json::json!({
            "source": source,
            "filename": "list.wc.tsx",
            "packageName": "@naos-ui/playground",
            "packageVersion": "0.0.0",
            "tagPrefix": "play1",
            "mode": "development",
        }));
        assert_eq!(dev["ok"], true);
        let dev_code = dev["result"]["code"].as_str().expect("code string");
        assert!(dev_code.contains("warnDuplicateKey"));
        assert!(dev_code.contains("console.debug"));
        assert!(!dev_code.contains("import.meta.env"));

        let invalid = call_transform(&serde_json::json!({
            "source": source,
            "filename": "list.wc.tsx",
            "packageName": "@naos-ui/playground",
            "packageVersion": "0.0.0",
            "tagPrefix": "play1",
            "mode": "bogus",
        }));
        assert_eq!(invalid["ok"], false);
        assert!(
            invalid["message"]
                .as_str()
                .is_some_and(|message| message.contains("Unknown mode `bogus`"))
        );
    }
}
