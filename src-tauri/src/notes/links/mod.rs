//! Explicit link capture and read-only, allow-listed bookmark import.
pub mod capture;
mod chromium_stream;
pub mod control;
pub mod intake;
pub mod parse;
pub mod picker;
pub mod service;
pub mod sources;
pub mod store;
mod stream;
#[cfg(test)]
mod tests;
pub mod title;
#[cfg(test)]
mod title_tests;
