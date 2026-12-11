//! Reading and writing the fields of companion frames. Integers are little-endian, coordinates are millionths of a
//! degree, and fixed-size text fields end at their first NUL.

/// Reads fields from the front of a frame. A read past the end returns `None` and leaves nothing to read.
pub(crate) struct Reader<'a> {
    rest: &'a [u8],
}

impl<'a> Reader<'a> {
    pub fn new(frame: &'a [u8]) -> Self {
        Reader { rest: frame }
    }

    pub fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        if self.rest.len() < n {
            self.rest = &[];
            return None;
        }
        let (head, tail) = self.rest.split_at(n);
        self.rest = tail;
        Some(head)
    }

    pub fn array<const N: usize>(&mut self) -> Option<[u8; N]> {
        self.take(N)?.try_into().ok()
    }

    pub fn u8(&mut self) -> Option<u8> {
        self.array::<1>().map(|[b]| b)
    }

    pub fn i8(&mut self) -> Option<i8> {
        self.u8().map(|b| b as i8)
    }

    pub fn u16(&mut self) -> Option<u16> {
        self.array().map(u16::from_le_bytes)
    }

    pub fn u32(&mut self) -> Option<u32> {
        self.array().map(u32::from_le_bytes)
    }

    pub fn i32(&mut self) -> Option<i32> {
        self.array().map(i32::from_le_bytes)
    }

    pub fn degrees(&mut self) -> Option<f64> {
        self.i32().map(|v| f64::from(v) / 1e6)
    }

    /// A fixed-size text field.
    pub fn fixed_text(&mut self, size: usize) -> Option<String> {
        self.take(size).map(text_to_nul)
    }

    /// Everything left, as text without the NUL padding some firmware adds at the end.
    pub fn rest_text(&mut self) -> String {
        String::from_utf8_lossy(self.rest()).trim_end_matches('\0').to_owned()
    }

    pub fn rest(&mut self) -> &'a [u8] {
        std::mem::take(&mut self.rest)
    }
}

/// Text up to the first NUL (or the end).
pub(crate) fn text_to_nul(bytes: &[u8]) -> String {
    let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
    String::from_utf8_lossy(&bytes[..end]).into_owned()
}

/// The longest start of `text` that fits in `max` bytes without splitting a character.
pub fn clip_utf8(text: &str, max: usize) -> &str {
    let mut end = text.len().min(max);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

/// Builds a frame: its code byte, then each field in turn.
pub(crate) struct Writer(Vec<u8>);

impl Writer {
    pub fn new(code: u8) -> Self {
        let mut frame = Vec::with_capacity(64);
        frame.push(code);
        Writer(frame)
    }

    pub fn u8(mut self, v: u8) -> Self {
        self.0.push(v);
        self
    }

    pub fn u32(self, v: u32) -> Self {
        self.bytes(&v.to_le_bytes())
    }

    pub fn i32(self, v: i32) -> Self {
        self.bytes(&v.to_le_bytes())
    }

    pub fn degrees(self, v: f64) -> Self {
        self.i32((v * 1e6).round() as i32)
    }

    pub fn bytes(mut self, b: &[u8]) -> Self {
        self.0.extend_from_slice(b);
        self
    }

    /// Text as it is, to the end of the frame, cut to `max` bytes.
    pub fn text(self, text: &str, max: usize) -> Self {
        self.bytes(clip_utf8(text, max).as_bytes())
    }

    /// Text in a NUL-padded field of `size` bytes, always leaving room for one NUL.
    pub fn fixed_text(self, text: &str, size: usize) -> Self {
        let mut field = vec![0u8; size];
        let text = clip_utf8(text, size - 1).as_bytes();
        field[..text.len()].copy_from_slice(text);
        self.bytes(&field)
    }

    pub fn done(self) -> Vec<u8> {
        self.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_fields_in_order_and_stops_at_the_end() {
        let mut r = Reader::new(&[1, 0x34, 0x12, 0xFF, b'h', b'i', 0, 9, 7]);
        assert_eq!(r.u8(), Some(1));
        assert_eq!(r.u16(), Some(0x1234));
        assert_eq!(r.i8(), Some(-1));
        assert_eq!(r.fixed_text(4).as_deref(), Some("hi"));
        assert_eq!(r.u32(), None, "only one byte left");
        assert_eq!(r.u8(), None, "a short read leaves nothing");
    }

    #[test]
    fn text_is_clipped_on_character_boundaries() {
        assert_eq!(clip_utf8("Bob 🚲", 5), "Bob ");
        assert_eq!(clip_utf8("Bob 🚲", 8), "Bob 🚲");
        let field = Writer::new(9).fixed_text("ab🚲", 5).done();
        assert_eq!(field, [9, b'a', b'b', 0, 0, 0], "the emoji would leave no room for the NUL");
        assert_eq!(Writer::new(1).degrees(-0.12).done()[1..], (-120_000i32).to_le_bytes());
    }
}
