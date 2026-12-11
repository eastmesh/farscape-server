//! Frames over a byte stream (USB serial and TCP). The app marks each frame it sends with `<` and the frame's length
//! (two bytes, little-endian); the radio marks the frames it sends with `>`. Anything else on the line, such as text
//! the radio prints while it boots, is skipped.
//!
//! A `>` that is not a frame's (in that text, or in the tail of a frame that was already on its way when the link
//! opened) can look like the start of a frame. The radio sends each frame in one go, so two things give such a marker
//! away: a later read that starts with a whole frame of its own (followed by the next marker, or by a quiet line)
//! before the supposed frame is complete, or the line going quiet short of its end while such a frame waits behind
//! it. Either way the marker is passed over, and the bytes after it are read again. A read can also start on a `>`
//! inside a real frame; until what follows it shows whether it begins a frame, the frame is held back, at most until
//! the line has been quiet for a moment.
//!
//! In the browser the page reads the USB radio (Web Serial) and passes the bytes in; `Hosted::link_data` feeds them
//! here, and its ticks feed nothing so a quiet line is noticed.

use crate::clock::Instant;
use std::time::Duration;

/// Longer than any frame the firmware sends, so a stray `>` with a nonsense length after it is passed over.
const MAX_FRAME: usize = 512;

/// How long the line may stay quiet partway through a frame before the marker that began it is doubted. A frame's
/// bytes come together, apart from a delayed TCP segment.
const QUIET: Duration = Duration::from_millis(500);

/// A frame marked for sending to the radio.
pub fn wrap(frame: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(frame.len() + 3);
    out.push(b'<');
    out.extend_from_slice(&(frame.len() as u16).to_le_bytes());
    out.extend_from_slice(frame);
    out
}

/// What the bytes at the start of a slice are.
enum Header {
    /// A frame's marker, with the frame's length.
    Frame(usize),
    NotOne,
    /// A marker, but its length hasn't arrived yet.
    TooShort,
}

fn header(bytes: &[u8]) -> Header {
    match bytes {
        [b'>', lo, hi, ..] => match usize::from(u16::from_le_bytes([*lo, *hi])) {
            0 => Header::NotOne,
            len if len > MAX_FRAME => Header::NotOne,
            len => Header::Frame(len),
        },
        [b'>'] | [b'>', _] => Header::TooShort,
        _ => Header::NotOne,
    }
}

/// Whether a whole frame starts at a place in what has arrived.
#[derive(PartialEq)]
enum Starts {
    Frame,
    Nothing,
    /// Not enough has arrived to tell.
    Unsure,
}

/// Finds the radio's frames in the bytes as they arrive, however they are split up.
#[derive(Default)]
pub struct Unwrapper {
    pending: Vec<u8>,
    /// Where in `pending` each read's bytes begin.
    reads: Vec<usize>,
    /// When bytes last arrived.
    last_arrival: Option<Instant>,
}

impl Unwrapper {
    /// Take the bytes of one read, made at `now` (none if nothing arrived), handing over each whole frame found.
    pub fn feed(&mut self, bytes: &[u8], now: Instant, mut frame: impl FnMut(Vec<u8>)) {
        if !bytes.is_empty() {
            self.reads.push(self.pending.len());
            self.pending.extend_from_slice(bytes);
            self.last_arrival = Some(now);
        }
        loop {
            let Some(start) = self.pending.iter().position(|&b| b == b'>') else { return self.discard(self.pending.len()) };
            self.discard(start);
            let len = match header(&self.pending) {
                Header::TooShort => return,
                Header::Frame(len) => len,
                Header::NotOne => {
                    self.discard(1);
                    continue;
                }
            };
            let end = 3 + len;
            let arrived = self.pending.len();
            let quiet = self.last_arrival.is_some_and(|t| now.saturating_duration_since(t) >= QUIET);
            // The reads that started partway through this frame.
            let inside: Vec<Starts> = self.reads.iter().filter(|&&at| at > 0 && at < end.min(arrived)).map(|&at| self.starts(at, quiet)).collect();
            let stray = inside.contains(&Starts::Frame) || arrived < end && quiet && (1..arrived).any(|at| self.starts(at, quiet) == Starts::Frame);
            if stray {
                self.discard(1);
                continue;
            }
            if arrived < end || inside.contains(&Starts::Unsure) && !quiet {
                return;
            }
            frame(self.pending[3..end].to_vec());
            self.discard(end);
        }
    }

    /// Whether a whole frame starts at `at`: one followed by the next frame's marker, or by nothing while the line is
    /// `quiet`.
    fn starts(&self, at: usize, quiet: bool) -> Starts {
        match header(&self.pending[at..]) {
            Header::NotOne => Starts::Nothing,
            Header::TooShort => Starts::Unsure,
            Header::Frame(len) => match self.pending.get(at + 3 + len) {
                _ if at + 3 + len > self.pending.len() => Starts::Unsure,
                None if quiet => Starts::Frame,
                None => Starts::Unsure,
                Some(b'>') => Starts::Frame,
                Some(_) => Starts::Nothing,
            },
        }
    }

    /// Drop the first `n` bytes.
    fn discard(&mut self, n: usize) {
        self.pending.drain(..n);
        self.reads.retain(|&at| at >= n);
        self.reads.iter_mut().for_each(|at| *at -= n);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The frames found in `reads`, each made at its time in milliseconds.
    fn unwrap_timed(reads: &[(u64, &[u8])]) -> Vec<Vec<u8>> {
        let start = Instant::now();
        let mut u = Unwrapper::default();
        let mut frames = Vec::new();
        for (ms, bytes) in reads {
            u.feed(bytes, start + Duration::from_millis(*ms), |f| frames.push(f));
        }
        frames
    }

    /// The frames found in reads made one straight after another.
    fn unwrap_all(chunks: &[&[u8]]) -> Vec<Vec<u8>> {
        unwrap_timed(&chunks.iter().map(|c| (0, *c)).collect::<Vec<_>>())
    }

    #[test]
    fn frames_are_found_among_noise_and_across_reads() {
        assert_eq!(unwrap_all(&[b"boot junk\r\n>\x02", b"\x00\x0a", b"\x0b>\x01\x00\x00"]), [vec![0x0a, 0x0b], vec![0x00]]);
    }

    #[test]
    fn a_stray_marker_is_passed_over() {
        // ">\r\n" reads as a length of 2573, far too long to be a frame.
        assert_eq!(unwrap_all(&[b"ready>\r\n", b">\x01\x00\x07"]), [vec![7]]);
        assert_eq!(unwrap_all(&[b">\x00\x00>\x01\x00\x09"]), [vec![9]], "an empty frame is not a frame");
    }

    #[test]
    fn a_stray_marker_gives_way_to_the_frame_a_later_read_starts_with() {
        // ">\x10\x00" reads as a 16-byte frame; the next read brings two real ones long before that is complete.
        assert_eq!(unwrap_all(&[b"\x99>\x10\x00junk", b">\x02\x00\x05\x06>\x01\x00\x07"]), [vec![5, 6], vec![7]]);
        // With nothing after the real frame, it is clear once the line is quiet.
        let reads: [(u64, &[u8]); 2] = [(0, b"\x99>\x10\x00junk"), (0, b">\x02\x00\x05\x06")];
        assert_eq!(unwrap_timed(&reads), Vec::<Vec<u8>>::new());
        assert_eq!(unwrap_timed(&[reads[0], reads[1], (600, b"")]), [vec![5, 6]]);
        // Short enough to be completed by the next frame's bytes, which it would have swallowed.
        assert_eq!(unwrap_timed(&[(0, b">\x04\x00ab"), (0, b">\x01\x00\x07"), (600, b"")]), [vec![7]]);
        // A real frame that came in the same read as the stray marker is found again too.
        assert_eq!(unwrap_timed(&[(0, b">\x40\x00>\x01\x00\x09"), (0, b">\x01\x00\x0a"), (600, b"")]), [vec![9], vec![10]]);
    }

    #[test]
    fn a_stray_marker_gives_way_once_the_line_is_quiet() {
        let read: &[u8] = b">\x20\x00>\x01\x00\x09";
        assert_eq!(unwrap_timed(&[(0, read), (100, b"")]), Vec::<Vec<u8>>::new(), "a moment's pause proves nothing");
        assert_eq!(unwrap_timed(&[(0, read), (100, b""), (600, b"")]), [vec![9]]);
    }

    #[test]
    fn a_frame_held_up_on_the_way_still_arrives_whole() {
        // Nothing whole behind its marker, so a long pause doesn't make it stray.
        assert_eq!(unwrap_timed(&[(0, b">\x05\x00\x01\x02"), (2000, b""), (2000, b"\x03\x04\x05")]), [vec![1, 2, 3, 4, 5]]);
    }

    #[test]
    fn a_frame_with_markers_inside_comes_out_whole_however_it_is_split() {
        // ">\x01\x00A" inside looks like a frame, but the byte after it is no marker.
        let frame: &[u8] = b">\x07\x00\x05>\x01\x00ABC";
        let then: &[u8] = b">\x01\x00\x09";
        let expected = [frame[3..].to_vec(), vec![9]];
        for a in 1..frame.len() {
            assert_eq!(unwrap_all(&[&frame[..a], &frame[a..], then]), expected, "split at {a}");
            for b in a + 1..frame.len() {
                assert_eq!(unwrap_all(&[&frame[..a], &frame[a..b], &frame[b..], then]), expected, "split at {a} and {b}");
            }
        }
    }

    #[test]
    fn a_frame_whose_last_read_starts_like_a_marker_waits_until_that_is_clear() {
        let frame: &[u8] = b">\x05\x00\x05\x06\x07>\x05";
        let (first, last) = frame.split_at(6);
        // The next frame's marker shows ">\x05>" was no header.
        assert_eq!(unwrap_all(&[first, last, b">\x01\x00\x09"]), [frame[3..].to_vec(), vec![9]]);
        // So does a quiet line.
        assert_eq!(unwrap_timed(&[(0, first), (0, last), (100, b"")]), Vec::<Vec<u8>>::new());
        assert_eq!(unwrap_timed(&[(0, first), (0, last), (600, b"")]), [frame[3..].to_vec()]);
    }

    #[test]
    fn frames_for_the_radio_are_marked_with_their_length() {
        assert_eq!(wrap(&[1, 2]), b"<\x02\x00\x01\x02");
    }
}
