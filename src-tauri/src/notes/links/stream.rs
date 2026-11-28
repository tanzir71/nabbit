use super::parse::MAX_FILE_BYTES;
use crate::error::{msg, Result};
use dom_query::Document;
use html5ever::{parse_document, tendril::TendrilSink, tree_builder::TreeBuilderOpts, ParseOpts};
use std::io::{self, Read};

pub(super) struct Limited<R> {
    input: R,
    remaining: u64,
}
impl<R> Limited<R> {
    pub fn new(input: R) -> Self {
        Self {
            input,
            remaining: MAX_FILE_BYTES,
        }
    }
}
impl<R: Read> Read for Limited<R> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if buffer.is_empty() {
            return Ok(0);
        }
        if self.remaining == 0 {
            let mut extra = [0];
            return if self.input.read(&mut extra)? == 0 {
                Ok(0)
            } else {
                Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "A bookmark file exceeds the 16 MB import limit",
                ))
            };
        }
        let cap = buffer.len().min(self.remaining as usize);
        let read = self.input.read(&mut buffer[..cap])?;
        self.remaining -= read as u64;
        Ok(read)
    }
}

pub(super) fn html(input: impl Read) -> Result<Document> {
    let mut input = Limited::new(input);
    // Match dom_query's HTML5 recovery/scripting policy, feeding bounded UTF-8
    // chunks instead of retaining a duplicate complete source String.
    let mut parser = parse_document(
        Document::default(),
        ParseOpts {
            tree_builder: TreeBuilderOpts {
                scripting_enabled: false,
                ..Default::default()
            },
            ..Default::default()
        },
    );
    let mut buffer = [0; 16_384];
    let mut pending = Vec::new();
    loop {
        let read = input.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        pending.extend_from_slice(&buffer[..read]);
        let valid = match std::str::from_utf8(&pending) {
            Ok(value) => value.len(),
            Err(error) if error.error_len().is_none() => error.valid_up_to(),
            Err(_) => return Err(msg("Bookmark files must contain UTF-8 text")),
        };
        if valid != 0 {
            parser.process(
                std::str::from_utf8(&pending[..valid])
                    .expect("validated UTF-8 prefix")
                    .into(),
            );
            pending.drain(..valid);
        }
    }
    if !pending.is_empty() {
        return Err(msg("Bookmark files must contain UTF-8 text"));
    }
    Ok(parser.finish())
}
