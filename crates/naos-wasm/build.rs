//! Sizes the wasm shadow stack so deep recursion hits the host's native stack
//! limit (a catchable RangeError, or InternalError in Firefox) before the
//! shadow stack runs out. With the default 1 MiB, nesting of ~750 elements overflowed the shadow
//! stack instead, and on x64 Chromium that out-of-bounds store crashes the
//! whole renderer rather than raising a WebAssembly trap.
const WASM_STACK_BYTES: u32 = 16 * 1024 * 1024;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("wasm32") {
        println!("cargo:rustc-link-arg-cdylib=-zstack-size={WASM_STACK_BYTES}");
    }
}
