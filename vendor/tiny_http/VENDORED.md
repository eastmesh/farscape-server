# tiny_http 0.12.0, patched for Farscape

This is tiny_http 0.12.0 from crates.io (MIT OR Apache-2.0, see the licence files), used through
`[patch.crates-io]` in the top-level `Cargo.toml`. Its tests, benchmarks, examples and
dev-dependencies are left out. The only code change is in `src/util/task_pool.rs`, marked
"Farscape fix".

## Why

tiny_http serves each open connection on a pooled thread, for as long as the connection stays open.
A new connection only got a new thread when no pooled thread was idle. A thread that is idle stays
counted as idle until it wakes and takes work, so when a browser loading the page opened several
connections at once, the connections beyond the idle threads were queued instead of getting
threads, and were not read until some other connection closed. Browsers keep connections open, so
a script, font or image requested on one of them could wait indefinitely and the page never
finished loading. Older Safari (iOS 15, older Macs) opens a connection for each file it loads in
parallel and hit this often; with 8 connections opened at once, only 4 were answered.

The fix starts a thread unless more threads are idle than connections already queued.

## Updating tiny_http

Check whether the new release still decides when to start a thread the same way in `TaskPool::spawn`.
If it does, copy the release here, apply the same change, and keep `connection_burst_is_answered`
in `src/web.rs` passing. If it no longer needs the fix, remove this folder and the patch entry.
