# Choosing Rust and WebAssembly for frontend code

Move a frontend function to Rust when the change makes an important invariant
easier to enforce or measurably improves a user-visible operation. Start with
the production call site and the input and output contracts. Evaluate the
smallest pure function or batch that can deliver the benefit.

## What belongs where

| Code | Default choice | What would justify a move |
| --- | --- | --- |
| Frame coordinates, timestamp arithmetic, and validation of clinical workflow values | Rust with a typed TypeScript adapter | Domain types, checked numeric operations, or exhaustive validation make invalid inputs harder to accept. Preserve backend timestamps and wire vocabulary. |
| Large numerical batches, binary parsing, or repeatedly executed pure calculations | Measure the TypeScript path first | A production-shaped benchmark shows that the Rust version improves the operation after decoding, copying, allocation, and WebAssembly calls. Prefer passing a batch over crossing the boundary once per element. |
| Vue components, Pinia orchestration, HTTP, DOM events, and browser playback | TypeScript | Extract a pure calculation if it independently meets the criteria above. Keep the surrounding lifecycle and UI feedback in their existing owners. |
| Authorization, clinical state transitions, storage, encryption, and release decisions | Backend services and their canonical contracts | Browser code can check the format of a response. Django and the owning packages enforce the decision and persist the result. |

Video timing already uses Rust for numeric checks and ordinal offsets, while
the browser displays the backend's presentation timestamps. Media workflow
validation checks server-classified tokens against a vocabulary shared with
the TypeScript types. Simple navigation over resident Vue data can often be
improved by removing intermediate arrays or reducing scans before considering
a language change.

## Keep the WebAssembly boundary small

- Accept untrusted JavaScript values as `unknown`. Check their types before
  crossing the boundary so the WebAssembly ABI cannot coerce an invalid value.
  Use explicit units, numeric bounds, and domain types. Use the existing API
  vocabulary and generated types wherever they express the contract.
- Prefer safe Rust and bounded inputs. Prefer scalar arguments or bounded
  typed buffers with an explicit owner and lifetime. Keep mutable shared
  state, raw pointers, and calls back into JavaScript out of the hot path
  wherever practical. Document the invariant and verification for any
  unavoidable `unsafe` block.
- Return explicit validation results and translate failures through the
  existing UI error path. Reject malformed, out-of-range, or mismatched
  inputs before applying changes. Preserve retry, cancellation, and stale
  response behavior at the TypeScript boundary.
- Compile Rust with the existing Vite plugin and use the same path in
  Vitest. Keep generated WebAssembly in build output and source definitions
  in the repository. Use synthetic data for measurements and reproducers.

## Verify the benefit

1. Establish what must stay equivalent. Exercise the normal caller and check
   invalid values, boundary values, ordering and duplicates where relevant,
   plus existing error behavior. Use cases that could expose coercion or
   precision loss across the WebAssembly boundary.
2. Name the user operation and baseline before claiming a speedup. Measure
   equivalent small and realistic workloads. Include browser-side marshaling
   and allocation, sample warmed runs, and report the input size, runtime,
   median, and any material regression. Check first-use compilation and bundle
   size separately when they affect the operation.
3. Keep the simpler version when the gain is within measurement noise or the
   cost shifts to the JavaScript adapter. A safety-driven port can be worthwhile
   with comparable performance when the stronger invariant is identified and
   verified.
4. Run the affected tests, frontend type checking and lint, and the structure
   validator. When the build path or an ABI changes, also verify the production
   bundle and exercise the compiled module in a browser.
