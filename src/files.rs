//! The few file operations the shared core needs (history, caches, settings, saved logins).
//!
//! Native builds use real files in `util::data_dir()`. The browser build (hosted mode) keeps the
//! same paths in memory; the page loads them at startup and saves what changed (see
//! `take_changes`), so the core never needs to know where its data lives.

use std::io;
use std::path::Path;

#[cfg(not(target_arch = "wasm32"))]
mod imp {
    use super::*;
    use std::fs::{File, OpenOptions};
    use std::io::Write;

    pub fn read(path: &Path) -> io::Result<Vec<u8>> {
        std::fs::read(path)
    }

    /// Replace a file in one step, readable only by this user. The new contents go to a `.new`
    /// file first, created fresh so it never writes through an existing file or link; one left by a
    /// save cut short (power loss) is cleared first, or every later save would fail.
    pub fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
        let temp = path.with_extension("new");
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)] { use std::os::unix::fs::OpenOptionsExt; options.mode(0o600); }
        let mut file = match options.open(&temp) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => { std::fs::remove_file(&temp)?; options.open(&temp)? }
            other => other?,
        };
        let result = (|| { file.write_all(bytes)?; file.sync_all()?; drop(file); std::fs::rename(&temp, path) })();
        if result.is_err() { let _ = std::fs::remove_file(&temp); }
        result
    }

    pub fn remove(path: &Path) -> io::Result<()> {
        std::fs::remove_file(path)
    }

    pub fn create_dir_all(path: &Path) -> io::Result<()> {
        std::fs::create_dir_all(path)
    }

    /// True if the file's last byte isn't a newline (a write was cut short).
    pub fn ends_mid_line(path: &Path) -> bool {
        use std::io::{Read, Seek, SeekFrom};
        let mut last = [0u8; 1];
        File::open(path).and_then(|mut f| { f.seek(SeekFrom::End(-1))?; f.read_exact(&mut last) }).is_ok_and(|_| last[0] != b'\n')
    }

    /// A file kept open for appending lines.
    pub struct Appender(File);

    impl Appender {
        pub fn open(path: &Path) -> io::Result<Appender> {
            OpenOptions::new().create(true).append(true).open(path).map(Appender)
        }
        pub fn append(&mut self, bytes: &[u8]) -> io::Result<()> {
            self.0.write_all(bytes)
        }
    }
}

#[cfg(target_arch = "wasm32")]
mod imp {
    use super::*;
    use std::cell::RefCell;
    use std::collections::{BTreeMap, BTreeSet};

    #[derive(Default)]
    struct Mem {
        files: BTreeMap<String, Vec<u8>>,
        /// Paths written or removed since the page last saved.
        changed: BTreeSet<String>,
    }

    thread_local! {
        static MEM: RefCell<Mem> = RefCell::default();
    }

    fn key(path: &Path) -> String {
        path.to_string_lossy().into_owned()
    }

    fn missing() -> io::Error {
        io::Error::new(io::ErrorKind::NotFound, "no such file")
    }

    pub fn read(path: &Path) -> io::Result<Vec<u8>> {
        MEM.with(|m| m.borrow().files.get(&key(path)).cloned()).ok_or_else(missing)
    }

    pub fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
        let k = key(path);
        MEM.with(|m| {
            let mut m = m.borrow_mut();
            m.files.insert(k.clone(), bytes.to_vec());
            m.changed.insert(k);
        });
        Ok(())
    }

    pub fn remove(path: &Path) -> io::Result<()> {
        let k = key(path);
        MEM.with(|m| {
            let mut m = m.borrow_mut();
            let had = m.files.remove(&k).is_some();
            m.changed.insert(k);
            if had { Ok(()) } else { Err(missing()) }
        })
    }

    pub fn create_dir_all(_: &Path) -> io::Result<()> {
        Ok(())
    }

    pub fn ends_mid_line(path: &Path) -> bool {
        read(path).ok().and_then(|b| b.last().copied()).is_some_and(|c| c != b'\n')
    }

    pub struct Appender(String);

    impl Appender {
        pub fn open(path: &Path) -> io::Result<Appender> {
            Ok(Appender(key(path)))
        }
        pub fn append(&mut self, bytes: &[u8]) -> io::Result<()> {
            MEM.with(|m| {
                let mut m = m.borrow_mut();
                m.files.entry(self.0.clone()).or_default().extend_from_slice(bytes);
                m.changed.insert(self.0.clone());
            });
            Ok(())
        }
    }

    /// Put a saved file back at startup (not counted as a change).
    pub fn load(path: &str, bytes: Vec<u8>) {
        MEM.with(|m| { m.borrow_mut().files.insert(path.to_owned(), bytes); });
    }

    /// Files changed since the last call: their contents, or `None` if removed.
    pub fn take_changes() -> Vec<(String, Option<Vec<u8>>)> {
        MEM.with(|m| {
            let mut m = m.borrow_mut();
            let changed = std::mem::take(&mut m.changed);
            changed.into_iter().map(|k| { let v = m.files.get(&k).cloned(); (k, v) }).collect()
        })
    }
}

pub use imp::*;

pub fn read_to_string(path: &Path) -> io::Result<String> {
    String::from_utf8(read(path)?).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

/// Read a file only if it is no larger than `max` bytes.
pub fn read_limited(path: &Path, max: usize) -> Option<Vec<u8>> {
    read(path).ok().filter(|b| b.len() <= max)
}
