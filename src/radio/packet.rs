//! MeshCore packets as they travel over the air: the ones the radio reports hearing, and the signed adverts that
//! contact cards carry.
//!
//! A packet starts with a header byte (route type in bits 0–1, payload type in bits 2–5), then four transport-code
//! bytes on transport routes, a path length byte, the path (the hash of each relay so far), and the payload.

use super::wire::{text_to_nul, Reader};
use crate::util::{aes128_ecb_decrypt, hmac_sha256, sha256};

/// Payload types Farscape reads.
pub mod payload {
    /// A direct message: destination hash, source hash, then the encrypted text.
    pub const TEXT: u8 = 2;
    pub const ADVERT: u8 = 4;
    /// A channel post: channel hash, MAC, then the encrypted text.
    pub const GROUP_TEXT: u8 = 5;
}

/// Hop count and bytes per hop from a path length byte: the low six bits count the hops and the top two give the
/// hash size, less one (firmware 1.11 and later; older firmware always leaves them zero).
pub fn path_shape(len: u8) -> (usize, usize) {
    (usize::from(len & 0x3F), usize::from(len >> 6) + 1)
}

/// A packet heard over the air.
#[derive(Debug, PartialEq)]
pub struct Packet<'a> {
    pub payload_type: u8,
    /// Flooded (relayed by everyone, each adding itself to the path) rather than sent along a set route.
    pub flood: bool,
    pub hash_size: usize,
    /// For a flood, the relays so far, oldest first; for a set route, the relays still to come.
    pub path: &'a [u8],
    pub payload: &'a [u8],
}

impl<'a> Packet<'a> {
    pub fn parse(raw: &'a [u8]) -> Option<Packet<'a>> {
        let mut r = Reader::new(raw);
        let header = r.u8()?;
        let route = header & 3;
        // Transport routes (0 and 3) carry two transport codes first.
        if route == 0 || route == 3 {
            r.take(4)?;
        }
        let (hops, hash_size) = path_shape(r.u8()?);
        let path = r.take(hops * hash_size)?;
        Some(Packet { payload_type: (header >> 2) & 0x0F, flood: route <= 1, hash_size, path, payload: r.rest() })
    }

    /// The hash of the relay that sent this copy, on a flood.
    pub fn last_relay(&self) -> Option<&'a [u8]> {
        let start = self.path.len().checked_sub(self.hash_size)?;
        Some(&self.path[start..])
    }
}

/// What a contact card says about the node it introduces.
#[derive(Clone, Debug, PartialEq)]
pub struct ContactCard {
    pub pubkey: [u8; 32],
    pub kind: u8,
    pub name: String,
    pub lat: f64,
    pub lon: f64,
}

/// Read a contact card: the node's signed advert packet, as the MeshCore app's Share contact and meshcore-cli's
/// export_contact give it (in a `meshcore://` link, as hex). The advert holds the key, a timestamp, a signature, then
/// flags (the node's kind in the low four bits), an optional location, optional feature words and the name.
pub fn read_contact_card(raw: &[u8]) -> Option<ContactCard> {
    const HAS_LOCATION: u8 = 0x10;
    const HAS_FEATURE_1: u8 = 0x20;
    const HAS_FEATURE_2: u8 = 0x40;
    const HAS_NAME: u8 = 0x80;
    let packet = Packet::parse(raw)?;
    if packet.payload_type != payload::ADVERT {
        return None;
    }
    let mut r = Reader::new(packet.payload);
    let pubkey: [u8; 32] = r.array()?;
    r.take(4 + 64)?;
    let flags = r.u8()?;
    let (lat, lon) = if flags & HAS_LOCATION != 0 { (r.degrees()?, r.degrees()?) } else { (0.0, 0.0) };
    for feature in [HAS_FEATURE_1, HAS_FEATURE_2] {
        if flags & feature != 0 {
            r.take(2)?;
        }
    }
    if flags & HAS_NAME == 0 || pubkey == [0; 32] {
        return None;
    }
    let name = std::str::from_utf8(r.rest()).ok()?.trim_end_matches('\0').trim().to_owned();
    if name.is_empty() || name.len() > 31 || name.chars().any(char::is_control) {
        return None;
    }
    Some(ContactCard { pubkey, kind: flags & 0x0F, name, lat, lon })
}

/// Decrypt a channel post's payload with the channel's secret, giving the sender's timestamp and the text
/// ("name: message"). `None` if the post is for another channel or has been tampered with.
///
/// The payload is the first byte of the secret's SHA-256, two bytes of HMAC-SHA256 over the ciphertext (keyed with
/// the secret padded to 32 bytes), then the ciphertext: AES-128-ECB of the timestamp, a flags byte and the text.
pub fn decrypt_channel_post(payload: &[u8], secret: &[u8; 16]) -> Option<(u32, String)> {
    let (&channel, rest) = payload.split_first()?;
    let (mac, cipher) = rest.split_at_checked(2)?;
    if channel != sha256(secret)[0] || cipher.is_empty() || cipher.len() % 16 != 0 {
        return None;
    }
    let mut key = [0u8; 32];
    key[..16].copy_from_slice(secret);
    if hmac_sha256(&key, cipher)[..2] != *mac {
        return None;
    }
    let plain = aes128_ecb_decrypt(secret, cipher);
    let mut r = Reader::new(&plain);
    let timestamp = r.u32()?;
    r.u8()?;
    Some((timestamp, text_to_nul(r.rest())))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::radio::kind;
    use crate::util::{aes128_encrypt_block, hashtag_secret};

    /// A channel post's payload, encrypted as the firmware does it.
    pub(crate) fn channel_post(secret: &[u8; 16], timestamp: u32, text: &str) -> Vec<u8> {
        let mut plain = timestamp.to_le_bytes().to_vec();
        plain.push(0);
        plain.extend(text.as_bytes());
        plain.resize(plain.len().div_ceil(16) * 16, 0);
        let cipher: Vec<u8> = plain.chunks(16).flat_map(|b| aes128_encrypt_block(secret, b.try_into().unwrap())).collect();
        let mut key = [0u8; 32];
        key[..16].copy_from_slice(secret);
        let mac = hmac_sha256(&key, &cipher);
        [&[sha256(secret)[0], mac[0], mac[1]][..], &cipher].concat()
    }

    /// A card as a radio exports one: a flooded advert with a location and a name.
    pub(crate) fn sample_card(name: &str) -> Vec<u8> {
        let mut v = vec![(payload::ADVERT << 2) | 1, 0];
        v.extend([0xAB; 32]);
        v.extend(1_700_000_000u32.to_le_bytes());
        v.extend([7; 64]);
        v.push(0x80 | 0x10 | kind::COMPANION);
        v.extend(51_500_000i32.to_le_bytes());
        v.extend((-120_000i32).to_le_bytes());
        v.extend(name.as_bytes());
        v
    }

    #[test]
    fn heard_packets_are_split_into_path_and_payload() {
        // A channel post on a transport flood: four bytes of transport codes come before the path.
        let raw = [payload::GROUP_TEXT << 2, 1, 2, 3, 4, 0x42, 0xAA, 0xBB, 0x01, 0x02, 0x09];
        let p = Packet::parse(&raw).unwrap();
        assert_eq!((p.payload_type, p.flood, p.hash_size, p.path, p.payload), (5, true, 2, &[0xAA, 0xBB, 0x01, 0x02][..], &[0x09][..]));
        assert_eq!(p.last_relay(), Some(&[0x01, 0x02][..]));
        let direct = Packet::parse(&[(payload::TEXT << 2) | 2, 0, 0x42]).unwrap();
        assert_eq!((direct.flood, direct.path, direct.last_relay()), (false, &[][..], None));
        assert_eq!(Packet::parse(&[(payload::TEXT << 2) | 1, 3, 0x42]), None, "path cut short");
    }

    #[test]
    fn channel_posts_decrypt_only_with_their_own_key() {
        let secret = hashtag_secret("#test");
        let p = channel_post(&secret, 1234, "Desk Node: hello mesh");
        assert_eq!(decrypt_channel_post(&p, &secret), Some((1234, "Desk Node: hello mesh".to_string())));
        assert_eq!(decrypt_channel_post(&p, &hashtag_secret("#other")), None);
        let mut tampered = p.clone();
        *tampered.last_mut().unwrap() ^= 1;
        assert_eq!(decrypt_channel_post(&tampered, &secret), None);
        assert_eq!(decrypt_channel_post(&p[..3], &secret), None);
        assert_eq!(decrypt_channel_post(&[], &secret), None);
    }

    #[test]
    fn contact_cards_are_read_from_the_advert() {
        let card = read_contact_card(&sample_card("Ann 🚲")).unwrap();
        assert_eq!((card.pubkey, card.kind, card.name.as_str()), ([0xAB; 32], kind::COMPANION, "Ann 🚲"));
        assert!((card.lat - 51.5).abs() < 1e-6 && (card.lon + 0.12).abs() < 1e-6);
        // A transport route carries four bytes of codes, and a path its hops, before the advert.
        let mut routed = sample_card("Ann");
        routed[0] = payload::ADVERT << 2;
        routed.splice(1..1, [1, 2, 3, 4]);
        routed[5] = 2;
        routed.splice(6..6, [9, 9]);
        assert_eq!(read_contact_card(&routed).unwrap().name, "Ann");
        let mut not_advert = sample_card("Ann");
        not_advert[0] = (payload::TEXT << 2) | 1;
        assert!(read_contact_card(&not_advert).is_none());
        let mut nameless = sample_card("");
        nameless[2 + 32 + 4 + 64] &= !0x80;
        assert!(read_contact_card(&nameless).is_none());
        assert!(read_contact_card(&sample_card("Ann")[..60]).is_none(), "cut short");
        assert!(read_contact_card(&sample_card("Tab\tName")).is_none());
    }
}
