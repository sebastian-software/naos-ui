#![warn(missing_docs, rustdoc::broken_intra_doc_links)]
//! Node.js binding surface for the Naos compiler.

use std::collections::VecDeque;
use std::sync::{Arc, Condvar, Mutex, OnceLock, PoisonError, mpsc};

use napi::bindgen_prelude::{Object, ToNapiValue};
use napi_derive::napi;

const DIAGNOSTIC_REASON_PREFIX: &str = "NAOS_COMPILER_DIAGNOSTICS:";
const DIAGNOSTIC_CODE_INTERNAL_ERROR: &str = "NAOS_INTERNAL_ERROR";

/// Stack for one compile. The core rejects syntax trees nested deeper than
/// it can handle, but the parser has to build the tree first, and it recurses
/// once per level. The JS thread's stack (often 8 MiB or less) overflows at a
/// few thousand nested levels, which would kill the whole Node process. Thread
/// stacks are reserved address space and only committed as they are used.
const COMPILE_STACK_BYTES: usize = 512 * 1024 * 1024;

/// Upper bound on persistent large-stack workers. Keeps virtual address space
/// reservations modest on high-core hosts while saturating multi-core builds.
const MAX_POOL_WORKERS: usize = 16;

type PoolJob = Box<dyn FnOnce() + Send + 'static>;

struct PoolState {
    queue: VecDeque<PoolJob>,
    idle_workers: usize,
    live_workers: usize,
    starting_workers: usize,
    shutdown: bool,
}

struct PoolInner {
    max_workers: usize,
    stack_size: usize,
    state: Mutex<PoolState>,
    available: Condvar,
}

struct CompilePool {
    inner: Arc<PoolInner>,
}

impl CompilePool {
    fn new(max_workers: usize, stack_size: usize) -> Self {
        Self {
            inner: Arc::new(PoolInner {
                max_workers,
                stack_size,
                state: Mutex::new(PoolState {
                    queue: VecDeque::new(),
                    idle_workers: 0,
                    live_workers: 0,
                    starting_workers: 0,
                    shutdown: false,
                }),
                available: Condvar::new(),
            }),
        }
    }

    /// Enqueues `job` on a persistent large-stack worker, spawning workers on
    /// demand up to `max_workers`. Returns `Err(job)` when no worker can be
    /// spawned so the caller can fall back to running inline.
    fn submit(&self, job: PoolJob) -> Result<(), PoolJob> {
        let mut state = self
            .inner
            .state
            .lock()
            .unwrap_or_else(PoisonError::into_inner);

        loop {
            if state.shutdown {
                return Err(job);
            }

            let should_spawn = state.live_workers + state.starting_workers < self.inner.max_workers
                && state.queue.len() >= state.idle_workers;
            if should_spawn {
                state.starting_workers += 1;
                drop(state);

                let worker_inner = Arc::clone(&self.inner);
                let spawned = std::thread::Builder::new()
                    .name("naos-compile".to_owned())
                    .stack_size(self.inner.stack_size)
                    .spawn(move || worker_loop(&worker_inner));

                let mut state = self
                    .inner
                    .state
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner);
                state.starting_workers -= 1;
                match spawned {
                    Ok(_) => {
                        state.live_workers += 1;
                        if state.shutdown {
                            self.inner.available.notify_all();
                            return Err(job);
                        }
                        state.queue.push_back(job);
                        self.inner.available.notify_all();
                        return Ok(());
                    }
                    Err(_) => {
                        if state.live_workers == 0 || state.shutdown {
                            self.inner.available.notify_all();
                            return Err(job);
                        }
                        state.queue.push_back(job);
                        self.inner.available.notify_one();
                        return Ok(());
                    }
                }
            }

            if state.live_workers > 0 {
                state.queue.push_back(job);
                self.inner.available.notify_one();
                return Ok(());
            }

            if state.starting_workers > 0 {
                state = self
                    .inner
                    .available
                    .wait(state)
                    .unwrap_or_else(PoisonError::into_inner);
                continue;
            }

            return Err(job);
        }
    }

    fn run_guarded<T: Send + 'static>(
        &self,
        work: impl FnOnce() -> T + Send + 'static,
    ) -> Result<T, String> {
        let (tx, rx) = mpsc::sync_channel(1);
        let job: PoolJob = Box::new(move || {
            let outcome = catch_compile_panic(work);
            let _ = tx.send(outcome);
        });
        if let Err(inline_job) = self.submit(job) {
            inline_job();
        }
        rx.recv()
            .unwrap_or_else(|_| Err("the compile did not run".to_owned()))
    }
}

impl Drop for CompilePool {
    fn drop(&mut self) {
        let mut state = self
            .inner
            .state
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        state.shutdown = true;
        self.inner.available.notify_all();
    }
}

fn worker_loop(inner: &PoolInner) {
    let mut state = inner.state.lock().unwrap_or_else(PoisonError::into_inner);
    loop {
        if let Some(job) = state.queue.pop_front() {
            drop(state);
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(job));
            state = inner.state.lock().unwrap_or_else(PoisonError::into_inner);
        } else if state.shutdown {
            state.live_workers = state.live_workers.saturating_sub(1);
            return;
        } else {
            state.idle_workers += 1;
            state = inner
                .available
                .wait(state)
                .unwrap_or_else(PoisonError::into_inner);
            state.idle_workers -= 1;
        }
    }
}

fn default_pool_workers() -> usize {
    std::thread::available_parallelism()
        .map(std::num::NonZeroUsize::get)
        .unwrap_or(1)
        .clamp(1, MAX_POOL_WORKERS)
}

fn compile_pool() -> &'static CompilePool {
    static POOL: OnceLock<CompilePool> = OnceLock::new();
    POOL.get_or_init(|| CompilePool::new(default_pool_workers(), COMPILE_STACK_BYTES))
}

fn catch_compile_panic<T>(work: impl FnOnce() -> T) -> Result<T, String> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(work))
        .map_err(|panic| panic_message(panic.as_ref()))
}

fn to_napi_error(error: &naos_core::CompilerError, filename: &str, source: &str) -> napi::Error {
    diagnostics_error(
        &error.to_string(),
        &error.diagnostics_with_source(filename, Some(source)),
    )
}

fn diagnostics_error(message: &str, diagnostics: &[naos_core::CompilerDiagnostic]) -> napi::Error {
    let payload = serde_json::json!({
        "message": message,
        "diagnostics": diagnostics,
    });
    napi::Error::from_reason(format!("{DIAGNOSTIC_REASON_PREFIX}{payload}"))
}

/// Runs one compile on the persistent large-stack worker pool and turns a
/// panic into a `NAOS_INTERNAL_ERROR` diagnostic. A panic that unwinds into
/// the N-API callback, or a stack overflow on the JS thread, would otherwise
/// abort the process that hosts the compiler, such as a Vite dev server.
fn run_compile<T: Send + 'static>(
    filename: &str,
    compile: impl FnOnce() -> napi::Result<T> + Send + 'static,
) -> napi::Result<T> {
    run_guarded(compile).unwrap_or_else(|detail| Err(internal_error(filename, &detail)))
}

/// Dispatches one compile asynchronously onto the persistent large-stack
/// worker pool and resolves or rejects a JS Promise directly from the worker.
fn run_compile_async<'env, T: ToNapiValue + Send + 'static>(
    env: &'env napi::Env,
    filename: String,
    compile: impl FnOnce() -> napi::Result<T> + Send + 'static,
) -> napi::Result<Object<'env>> {
    let (deferred, promise) = env.create_deferred()?;
    let job: PoolJob = Box::new(move || {
        let outcome = catch_compile_panic(compile)
            .unwrap_or_else(|detail| Err(internal_error(&filename, &detail)));
        match outcome {
            Ok(value) => deferred.resolve(move |_env| Ok(value)),
            Err(error) => deferred.reject(error),
        }
    });
    if let Err(inline_job) = compile_pool().submit(job) {
        inline_job();
    }
    Ok(promise)
}

/// Runs `work` on the persistent large-stack pool, or on the calling thread if
/// the OS refuses that stack, and returns a panic as its message.
fn run_guarded<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    compile_pool().run_guarded(work)
}

fn panic_message(panic: &(dyn std::any::Any + Send)) -> String {
    panic
        .downcast_ref::<&str>()
        .map(|message| (*message).to_owned())
        .or_else(|| panic.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "unknown panic".to_owned())
}

fn internal_error(filename: &str, detail: &str) -> napi::Error {
    let message = format!("The Naos compiler crashed while compiling {filename}: {detail}");
    let diagnostic = naos_core::CompilerDiagnostic {
        code: DIAGNOSTIC_CODE_INTERNAL_ERROR.to_owned(),
        severity: naos_core::DiagnosticSeverity::Error,
        message: message.clone(),
        filename: filename.to_owned(),
        span: None,
        loc: None,
        hint: Some(
            "Report this as a Naos compiler bug, with the source file that triggers it.".to_owned(),
        ),
        docs_url: Some(naos_core::diagnostic_docs_url(
            DIAGNOSTIC_CODE_INTERNAL_ERROR,
        )),
    };
    diagnostics_error(&message, &[diagnostic])
}

/// Version metadata for the loaded native compiler.
#[napi(object)]
pub struct NativeInfo {
    /// Current Rust compiler core package version.
    pub core_version: String,
}

/// Returns metadata for the native compiler.
#[napi]
#[must_use]
pub fn get_native_info() -> NativeInfo {
    NativeInfo {
        core_version: naos_core::core_version().to_string(),
    }
}

/// Request passed to the native component transform workflow.
#[napi(object)]
pub struct NativeTransformRequest {
    /// Original TypeScript/TSX source.
    pub source: String,
    /// Filename used for parser source-type detection and diagnostics.
    pub filename: String,
    /// Package name read from the owning package file.
    pub package_name: String,
    /// Optional package version read from the owning package file.
    pub package_version: Option<String>,
    /// Validated Custom Element prefix for the owning package.
    pub tag_prefix: String,
    /// DOM construction backend: `auto`, `imperative`, or `template`.
    pub dom_backend: Option<String>,
    /// Whether to generate a source map (`true` when omitted).
    pub sourcemap: Option<bool>,
    /// Compilation mode: `development`, `production`, or `auto` (`auto` when omitted).
    pub mode: Option<String>,
}

/// Source map returned by the native compiler transform.
#[napi(object)]
pub struct NativeSourceMap {
    /// Source map version.
    pub version: u32,
    /// Generated output filename.
    pub file: String,
    /// Original source filenames.
    pub sources: Vec<String>,
    /// Original source text.
    pub sources_content: Vec<String>,
    /// Symbol names referenced by mappings.
    pub names: Vec<String>,
    /// Source map v3 VLQ mappings.
    pub mappings: String,
}

/// `?inline` style import captured by the compiler.
#[napi(object)]
pub struct NativeStyleImport {
    /// Local binding name used in the component options.
    pub local_name: String,
    /// Import source specifier, including the `?inline` query.
    pub source: String,
}

/// Public prop declaration captured by the compiler.
#[napi(object)]
pub struct NativePropDefinition {
    /// Public prop (property) name.
    pub prop_name: String,
    /// Observed HTML attribute name for reflected kinds.
    pub attribute_name: String,
    /// Prop conversion kind: `string`, `boolean`, `number`, or `rich`.
    pub kind: String,
    /// Source text of the default value expression.
    pub default_value: String,
}

/// Typed event declaration captured by the compiler.
#[napi(object)]
pub struct NativeEventDefinition {
    /// Custom event name dispatched by the component.
    pub event_name: String,
    /// TypeScript detail type source, when provided.
    pub detail_type: Option<String>,
}

/// Result returned by the native component transform workflow.
#[napi(object)]
pub struct NativeTransformResult {
    /// Generated JavaScript module source.
    pub code: String,
    /// Source map generated by the Rust compiler.
    pub map: Option<NativeSourceMap>,
    /// Whether the generated code differs from the input module source.
    pub has_changed: bool,
    /// `?inline` style imports the compiler saw in the module.
    pub style_imports: Vec<NativeStyleImport>,
    /// Custom Element tag name derived from package and component names.
    pub tag_name: String,
    /// Generated JavaScript class name.
    pub class_name: String,
    /// Public authoring export name for function components.
    pub export_name: Option<String>,
    /// Whether the component renders into a shadow root.
    pub shadow: bool,
    /// Whether the module registers the element itself; `false` with the component option `define: false`.
    pub define: bool,
    /// Whether the component declares a native form control.
    pub form_associated: bool,
    /// Optional native live/default property model.
    pub form_model: Option<String>,
    /// Public prop declarations for typed-element emission.
    pub props: Vec<NativePropDefinition>,
    /// Typed event declarations for typed-element emission.
    pub events: Vec<NativeEventDefinition>,
    /// Package name that owns this component.
    pub package_name: String,
    /// Optional version of the package that owns this component.
    pub package_version: Option<String>,
    /// Custom Element prefix resolved for the package.
    pub tag_prefix: String,
}

fn native_prop_kind(kind: naos_core::PropKind) -> String {
    match kind {
        naos_core::PropKind::String => "string".to_owned(),
        naos_core::PropKind::Boolean => "boolean".to_owned(),
        naos_core::PropKind::Number => "number".to_owned(),
        naos_core::PropKind::Rich => "rich".to_owned(),
    }
}

impl From<naos_core::SourceMap> for NativeSourceMap {
    fn from(source_map: naos_core::SourceMap) -> Self {
        Self {
            file: source_map.file,
            mappings: source_map.mappings,
            names: source_map.names,
            sources: source_map.sources,
            sources_content: source_map.sources_content,
            version: u32::from(source_map.version),
        }
    }
}

/// Request passed to the native Declarative Shadow DOM prerender workflow.
#[napi(object)]
pub struct NativeDeclarativeShadowDomRequest {
    /// Original TypeScript/TSX source.
    pub source: String,
    /// Filename used for parser source-type detection and diagnostics.
    pub filename: String,
    /// Package name read from the owning package file.
    pub package_name: String,
    /// Optional package version read from the owning package file.
    pub package_version: Option<String>,
    /// Validated Custom Element prefix for the owning package.
    pub tag_prefix: String,
    /// Optional JSON object containing initial prop values.
    pub props_json: Option<String>,
    /// Optional JSON object containing resolved `?inline` CSS text by local import name.
    pub inline_styles_json: Option<String>,
}

/// Result returned by the native Declarative Shadow DOM prerender workflow.
#[napi(object)]
pub struct NativeDeclarativeShadowDomResult {
    /// Package-stable Custom Element tag name, for example `acme-counter`.
    pub tag_name: String,
    /// Generated JavaScript class name.
    pub class_name: String,
    /// Public authoring export name for function components.
    pub export_name: Option<String>,
    /// Full custom element host HTML.
    pub html: String,
    /// Serialized `<template shadowrootmode="open">` fragment.
    pub template_html: String,
    /// Whether the component renders into a shadow root.
    pub shadow: bool,
    /// Whether the result includes Declarative Shadow DOM.
    pub uses_declarative_shadow_dom: bool,
    /// Package name that owns this component.
    pub package_name: String,
    /// Optional version of the package that owns this component.
    pub package_version: Option<String>,
    /// Custom Element prefix resolved for the package.
    pub tag_prefix: String,
}

/// Transforms an Naos component module into native Custom Element source.
///
/// # Errors
///
/// Returns a Node error when parsing, analysis, or code generation fails.
#[napi]
#[allow(clippy::needless_pass_by_value)]
pub fn transform_component(request: NativeTransformRequest) -> napi::Result<NativeTransformResult> {
    let filename = request.filename.clone();
    run_compile(&filename, move || transform_component_on_thread(request))
}

/// Asynchronously transforms an Naos component module on the persistent
/// large-stack worker pool.
///
/// # Errors
///
/// Rejects the returned Promise when parsing, analysis, or code generation fails.
#[napi(ts_return_type = "Promise<NativeTransformResult>")]
#[allow(clippy::needless_pass_by_value)]
pub fn transform_component_async(
    env: &napi::Env,
    request: NativeTransformRequest,
) -> napi::Result<Object<'_>> {
    let filename = request.filename.clone();
    run_compile_async(env, filename, move || {
        transform_component_on_thread(request)
    })
}

#[allow(clippy::needless_pass_by_value)]
fn transform_component_on_thread(
    request: NativeTransformRequest,
) -> napi::Result<NativeTransformResult> {
    let mode = naos_core::CompileMode::parse(request.mode.as_deref())
        .map_err(|error| to_napi_error(&error, &request.filename, &request.source))?;
    let core_request = naos_core::TransformRequest {
        source: request.source,
        filename: request.filename,
        package: naos_core::PackageContext {
            name: request.package_name,
            version: request.package_version,
            tag_prefix: request.tag_prefix,
        },
        dom_backend: request.dom_backend,
        sourcemap: request.sourcemap,
        mode: Some(mode),
    };
    naos_core::transform_component_request(&core_request)
        .map(|result| NativeTransformResult {
            code: result.code,
            map: result.map.map(Into::into),
            has_changed: result.has_changed,
            style_imports: result
                .style_imports
                .into_iter()
                .map(|style_import| NativeStyleImport {
                    local_name: style_import.local_name,
                    source: style_import.source,
                })
                .collect(),
            tag_name: result.tag_name,
            class_name: result.class_name,
            export_name: result.export_name,
            shadow: result.shadow,
            define: result.define,
            form_associated: result.form_associated,
            form_model: result.form_model,
            props: result
                .props
                .into_iter()
                .map(|prop| NativePropDefinition {
                    prop_name: prop.prop_name,
                    attribute_name: prop.attribute_name,
                    kind: native_prop_kind(prop.kind),
                    default_value: prop.default_value,
                })
                .collect(),
            events: result
                .events
                .into_iter()
                .map(|event| NativeEventDefinition {
                    event_name: event.event_name,
                    detail_type: event.detail_type,
                })
                .collect(),
            package_name: result.package.name,
            package_version: result.package.version,
            tag_prefix: result.package.tag_prefix,
        })
        .map_err(|error| to_napi_error(&error, &core_request.filename, &core_request.source))
}

/// Prerenders an Naos component module as Declarative Shadow DOM host HTML.
///
/// # Errors
///
/// Returns a Node error when parsing, analysis, or serialization fails.
#[napi]
#[allow(clippy::needless_pass_by_value)]
pub fn render_declarative_shadow_dom(
    request: NativeDeclarativeShadowDomRequest,
) -> napi::Result<NativeDeclarativeShadowDomResult> {
    let filename = request.filename.clone();
    run_compile(&filename, move || {
        render_declarative_shadow_dom_on_thread(request)
    })
}

/// Asynchronously prerenders an Naos component module as Declarative Shadow DOM
/// host HTML on the persistent large-stack worker pool.
///
/// # Errors
///
/// Rejects the returned Promise when parsing, analysis, or serialization fails.
#[napi(ts_return_type = "Promise<NativeDeclarativeShadowDomResult>")]
#[allow(clippy::needless_pass_by_value)]
pub fn render_declarative_shadow_dom_async(
    env: &napi::Env,
    request: NativeDeclarativeShadowDomRequest,
) -> napi::Result<Object<'_>> {
    let filename = request.filename.clone();
    run_compile_async(env, filename, move || {
        render_declarative_shadow_dom_on_thread(request)
    })
}

#[allow(clippy::needless_pass_by_value)]
fn render_declarative_shadow_dom_on_thread(
    request: NativeDeclarativeShadowDomRequest,
) -> napi::Result<NativeDeclarativeShadowDomResult> {
    let package = naos_core::PackageContext {
        name: request.package_name,
        version: request.package_version,
        tag_prefix: request.tag_prefix,
    };
    naos_core::render_declarative_shadow_dom_module_with_inline_styles(
        &request.source,
        &request.filename,
        &package,
        request.props_json.as_deref(),
        request.inline_styles_json.as_deref(),
    )
    .map(|result| NativeDeclarativeShadowDomResult {
        tag_name: result.tag_name,
        class_name: result.class_name,
        export_name: result.export_name,
        html: result.html,
        template_html: result.template_html,
        shadow: result.shadow,
        uses_declarative_shadow_dom: result.uses_declarative_shadow_dom,
        package_name: result.package.name,
        package_version: result.package.version,
        tag_prefix: result.package.tag_prefix,
    })
    .map_err(|error| to_napi_error(&error, &request.filename, &request.source))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Only napi-free helpers are tested here: the test binary is not loaded by
    // Node, so it cannot link the N-API symbols. The JS suite in
    // packages/compiler covers the binding end to end.

    #[test]
    fn run_guarded_should_return_a_panic_as_its_message() {
        let result = run_guarded::<()>(|| panic!("index out of bounds"));
        assert_eq!(result, Err("index out of bounds".to_owned()));
        let formatted = run_guarded::<()>(|| panic!("depth {}", 3));
        assert_eq!(formatted, Err("depth 3".to_owned()));
    }

    #[test]
    fn run_guarded_should_give_the_work_a_large_stack() {
        fn depth(level: usize) -> usize {
            let frame = [level; 64];
            if level == 0 {
                return frame[0];
            }
            std::hint::black_box(depth(level - 1)) + 1
        }
        // About 50 MiB of frames: overflows a default 2 MiB test thread.
        assert_eq!(run_guarded(|| depth(100_000)), Ok(100_000));
    }

    #[test]
    fn compile_pool_reuses_workers_across_sequential_calls_and_recovers_from_panics() {
        let pool = CompilePool::new(1, 4 * 1024 * 1024);
        let first_id = pool.run_guarded(|| std::thread::current().id());
        let panicked = pool.run_guarded::<()>(|| panic!("boom"));
        let second_id = pool.run_guarded(|| std::thread::current().id());

        assert_eq!(panicked, Err("boom".to_owned()));
        assert!(first_id.is_ok());
        assert_eq!(first_id, second_id);
    }

    #[test]
    fn compile_pool_runs_concurrent_jobs_in_parallel_across_workers() {
        let pool = Arc::new(CompilePool::new(2, 4 * 1024 * 1024));
        let barrier = Arc::new(std::sync::Barrier::new(2));

        let pool_a = Arc::clone(&pool);
        let barrier_a = Arc::clone(&barrier);
        let handle_a = std::thread::spawn(move || {
            pool_a.run_guarded(move || {
                barrier_a.wait();
                std::thread::current().id()
            })
        });

        let pool_b = Arc::clone(&pool);
        let barrier_b = Arc::clone(&barrier);
        let handle_b = std::thread::spawn(move || {
            pool_b.run_guarded(move || {
                barrier_b.wait();
                std::thread::current().id()
            })
        });

        let id_a = handle_a.join().ok().and_then(Result::ok);
        let id_b = handle_b.join().ok().and_then(Result::ok);
        assert!(id_a.is_some());
        assert!(id_b.is_some());
        assert_ne!(id_a, id_b);
    }

    #[test]
    fn compile_pool_falls_back_inline_when_no_workers_are_configured() {
        let pool = CompilePool::new(0, 4 * 1024 * 1024);
        let caller = std::thread::current().id();
        assert_eq!(pool.run_guarded(|| std::thread::current().id()), Ok(caller));
        assert_eq!(
            pool.run_guarded::<()>(|| panic!("inline panic")),
            Err("inline panic".to_owned())
        );
    }
}
