//! A conversation with a companion radio over one link: requests go out one at a time, and each reply is matched to
//! the request it answers.
//!
//! The companion protocol carries no request ids. The radio answers requests in order, one reply each (a contact list
//! is a run of replies), and reports events of its own (pushes) in between. So a request is only sent once the last
//! has been answered, and an answer that doesn't come in time leaves the conversation out of step: the session reports
//! it, and the owner closes the link rather than risk taking a late answer for the next one.
//!
//! Each request travels with a purpose of the owner's choosing, handed back with its answer (or when it goes
//! unanswered), so the owner knows what the answer is for without keeping its own record.

use super::protocol::{decode, Answer, Contact, Incoming, Push, Reply, Request};
use super::transport::{Link, LinkEvent, Notify, Target};
use std::collections::VecDeque;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Arc;
use crate::clock::Instant;
use std::time::Duration;

/// How long the radio may take to answer. Contact lists restart the clock with every contact.
pub const ANSWER_TIMEOUT: Duration = Duration::from_secs(12);

/// A contact list as it arrived.
#[derive(Debug, Default, PartialEq)]
pub struct ContactList {
    pub contacts: Vec<Contact>,
    /// The count the radio announced at the start of the list.
    pub announced: Option<u32>,
    /// Whether the start of the list arrived.
    pub started: bool,
}

impl ContactList {
    /// Whether the whole list arrived. One that didn't lost frames on the way, so a contact missing from it may still
    /// be on the radio.
    pub fn complete(&self) -> bool {
        self.started && self.announced.is_none_or(|n| self.contacts.len() as u64 >= u64::from(n))
    }
}

/// What happened, for the session's owner.
#[derive(Debug)]
pub enum Event<P> {
    /// Progress while the link connects.
    Status(String),
    /// The link is up: requests can be sent.
    Up,
    /// The link closed, with the reason if it failed. The requests that were waiting are dropped; their purposes are
    /// handed back.
    Down { error: Option<String>, abandoned: Vec<P> },
    /// The radio answered a request.
    Answer { request: Request, purpose: P, reply: Reply },
    /// The radio sent its contact list.
    Contacts(ContactList),
    /// The radio sent its own sensor readings.
    Telemetry { prefix: [u8; 6], data: Vec<u8> },
    /// The radio didn't answer in time.
    NoAnswer { request: Request, purpose: P },
    /// Something the radio reported on its own.
    Push(Push),
    /// A reply no request was waiting for, such as a late answer.
    Stray(Reply),
    /// A frame too short to read.
    Unreadable(Vec<u8>),
}

struct Waiting<P> {
    request: Request,
    purpose: P,
    since: Instant,
    list: ContactList,
}

pub struct Session<P> {
    link: Option<Link>,
    /// Counts links opened, so events from one that has been closed are told apart from the current one's.
    generation: u64,
    post: Sender<(u64, LinkEvent)>,
    events: Receiver<(u64, LinkEvent)>,
    wake: Arc<dyn Fn() + Send + Sync>,
    up: bool,
    queue: VecDeque<(Request, P)>,
    waiting: Option<Waiting<P>>,
}

impl<P> Session<P> {
    /// A session with no link yet. `wake` is called (from the link's thread) whenever there is something to poll.
    pub fn new(wake: Arc<dyn Fn() + Send + Sync>) -> Session<P> {
        let (post, events) = channel();
        Session { link: None, generation: 0, post, events, wake, up: false, queue: VecDeque::new(), waiting: None }
    }

    /// Start connecting to `target`, closing any link already open; returns the purposes of the requests that drops.
    pub fn open(&mut self, target: Target) -> Vec<P> {
        let abandoned = self.close();
        let (post, wake, generation) = (self.post.clone(), self.wake.clone(), self.generation);
        let notify: Notify = Arc::new(move |event| {
            let _ = post.send((generation, event));
            wake();
        });
        self.link = Some(Link::open(target, notify));
        abandoned
    }

    /// Close the link; returns the purposes of the requests that were queued or waiting for an answer.
    pub fn close(&mut self) -> Vec<P> {
        self.generation = self.generation.wrapping_add(1);
        self.link = None;
        self.up = false;
        let waiting = self.waiting.take().map(|w| w.purpose);
        waiting.into_iter().chain(self.queue.drain(..).map(|(_, purpose)| purpose)).collect()
    }

    /// Whether a link is open, though it may still be connecting.
    pub fn is_open(&self) -> bool {
        self.link.is_some()
    }

    /// Queue a request, to be sent when [`Session::next`] picks it. Nothing is queued without a link.
    pub fn enqueue(&mut self, request: Request, purpose: P) -> bool {
        if self.link.is_none() {
            return false;
        }
        self.queue.push_back((request, purpose));
        true
    }

    /// Put a request taken with [`Session::next`] back at the front of the queue, to go next after another one.
    pub fn put_back(&mut self, request: Request, purpose: P) {
        self.queue.push_front((request, purpose));
    }

    /// Send a request at once, ahead of the queue, expecting no answer: for a restart or a reset.
    pub fn send_now(&mut self, request: &Request) {
        if let Some(link) = &self.link {
            link.send(request.encode());
        }
    }

    /// Frames waiting for the page to write to the radio.
    pub fn take_outgoing(&self) -> Vec<Vec<u8>> {
        self.link.as_ref().map(Link::take_outgoing).unwrap_or_default()
    }

    /// A whole frame the page read from the radio; handled on the next [`Session::poll`].
    pub fn page_frame(&self, frame: Vec<u8>) {
        if let Some(link) = &self.link {
            link.received(frame);
        }
    }

    /// The page lost the radio, or closed it.
    pub fn page_closed(&self, error: Option<String>) {
        if let Some(link) = &self.link {
            link.closed(error);
        }
    }

    /// Whether a request is waiting for its answer.
    pub fn busy(&self) -> bool {
        self.waiting.is_some()
    }

    /// The requests waiting to be sent, in order.
    pub fn queued(&self) -> impl Iterator<Item = &(Request, P)> {
        self.queue.iter()
    }

    /// Take the first queued request `ready` accepts, if the link is up and no request is waiting for its answer. The
    /// caller sends it with [`Session::send`], or drops it.
    pub fn next(&mut self, ready: impl Fn(&Request, &P) -> bool) -> Option<(Request, P)> {
        if !self.up || self.waiting.is_some() {
            return None;
        }
        let index = self.queue.iter().position(|(request, purpose)| ready(request, purpose))?;
        self.queue.remove(index)
    }

    /// Send a request, and wait for its answer unless it has none.
    pub fn send(&mut self, request: Request, purpose: P) {
        let Some(link) = &self.link else { return };
        link.send(request.encode());
        if request.answer() != Answer::Nothing {
            self.waiting = Some(Waiting { request, purpose, since: Instant::now(), list: ContactList::default() });
        }
    }

    /// What happened since the last call: link events, answers, pushes, and an answer that is overdue.
    pub fn poll(&mut self) -> Vec<Event<P>> {
        let mut events = Vec::new();
        while let Ok((generation, event)) = self.events.try_recv() {
            if generation != self.generation {
                continue;
            }
            match event {
                LinkEvent::Status(text) => events.push(Event::Status(text)),
                LinkEvent::Connected => {
                    self.up = true;
                    events.push(Event::Up);
                }
                LinkEvent::Frame(frame) => events.extend(self.receive(&frame)),
                LinkEvent::Closed(error) => {
                    let abandoned = self.close();
                    events.push(Event::Down { error, abandoned });
                    // Anything after this belongs to the closed link.
                    break;
                }
            }
        }
        if self.waiting.as_ref().is_some_and(|w| w.since.elapsed() >= ANSWER_TIMEOUT) {
            let waiting = self.waiting.take().expect("checked above");
            events.push(Event::NoAnswer { request: waiting.request, purpose: waiting.purpose });
        }
        events
    }

    /// Read one frame from the radio.
    pub fn receive(&mut self, frame: &[u8]) -> Option<Event<P>> {
        let reply = match decode(frame) {
            None => return Some(Event::Unreadable(frame.to_vec())),
            Some(Incoming::Push(Push::Telemetry { prefix, data })) => {
                if matches!(&self.waiting, Some(w) if w.request.answer() == Answer::Telemetry) {
                    self.waiting = None;
                    return Some(Event::Telemetry { prefix, data });
                }
                return Some(Event::Push(Push::Telemetry { prefix, data }));
            }
            Some(Incoming::Push(push)) => return Some(Event::Push(push)),
            Some(Incoming::Reply(reply)) => reply,
        };
        let Some(waiting) = self.waiting.as_mut().filter(|w| w.request.accepts(&reply)) else { return Some(Event::Stray(reply)) };
        if waiting.request.answer() == Answer::ContactList {
            match reply {
                Reply::ContactsStart(count) => {
                    waiting.list = ContactList { contacts: Vec::new(), announced: count, started: true };
                    waiting.since = Instant::now();
                    return None;
                }
                Reply::Contact(contact) => {
                    waiting.list.contacts.push(contact);
                    waiting.since = Instant::now();
                    return None;
                }
                Reply::ContactsEnd => {
                    let waiting = self.waiting.take().expect("checked above");
                    return Some(Event::Contacts(waiting.list));
                }
                _ => {}
            }
        }
        let waiting = self.waiting.take().expect("checked above");
        Some(Event::Answer { request: waiting.request, purpose: waiting.purpose, reply })
    }
}

#[cfg(test)]
impl<P> Session<P> {
    pub fn is_up(&self) -> bool {
        self.up
    }

    /// The request waiting for its answer.
    pub fn waiting(&self) -> Option<(&Request, &P)> {
        self.waiting.as_ref().map(|w| (&w.request, &w.purpose))
    }

    /// Bring up a link that goes nowhere; returns what is sent on it.
    pub fn fake_link(&mut self) -> Receiver<Vec<u8>> {
        let (link, sent) = Link::fake();
        self.close();
        self.link = Some(link);
        self.up = true;
        sent
    }

    /// Have `request` wait for its answer, as if it had been sent `ago`.
    pub fn sent(&mut self, request: Request, purpose: P, ago: Duration) {
        let since = Instant::now().checked_sub(ago).expect("a time in the past");
        self.waiting = Some(Waiting { request, purpose, since, list: ContactList::default() });
    }

    pub fn queue_mut(&mut self) -> &mut VecDeque<(Request, P)> {
        &mut self.queue
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::radio::protocol::{kind, tests::contact_frame};

    fn session() -> (Session<&'static str>, Receiver<Vec<u8>>) {
        let mut session = Session::new(Arc::new(|| {}));
        let sent = session.fake_link();
        (session, sent)
    }

    #[test]
    fn one_request_at_a_time_and_each_answer_goes_with_its_request() {
        let (mut s, sent) = session();
        s.enqueue(Request::GetBattery, "battery");
        s.enqueue(Request::GetDeviceTime, "clock");
        let (request, purpose) = s.next(|_, _| true).unwrap();
        s.send(request, purpose);
        assert_eq!(sent.try_recv().unwrap(), Request::GetBattery.encode());
        assert!(s.next(|_, _| true).is_none(), "nothing more goes until the battery is answered");
        // A push in between is not the answer.
        assert!(matches!(s.receive(&[0x83]), Some(Event::Push(Push::MessagesWaiting))));
        match s.receive(&[12, 0x68, 0x10, 1, 0, 0, 0, 2, 0, 0, 0]) {
            Some(Event::Answer { request: Request::GetBattery, purpose: "battery", reply: Reply::Battery { millivolts: 4200, .. } }) => {}
            other => panic!("{other:?}"),
        }
        assert_eq!(s.next(|_, _| true).map(|(r, _)| r), Some(Request::GetDeviceTime));
    }

    #[test]
    fn a_reply_with_nothing_waiting_is_stray() {
        let (mut s, _sent) = session();
        assert!(matches!(s.receive(&[0]), Some(Event::Stray(Reply::Ok))));
    }

    #[test]
    fn a_late_channel_answer_does_not_answer_another_slot() {
        let (mut s, _sent) = session();
        s.sent(Request::GetChannel(1), "slot 1", Duration::ZERO);
        let mut late = vec![18, 0];
        late.extend([0; 48]);
        assert!(matches!(s.receive(&late), Some(Event::Stray(Reply::Channel { index: 0, .. }))));
        assert!(s.busy(), "slot 1 is still waited for");
        late[1] = 1;
        assert!(matches!(s.receive(&late), Some(Event::Answer { purpose: "slot 1", .. })));
    }

    #[test]
    fn a_contact_list_is_gathered_until_its_end() {
        let (mut s, _sent) = session();
        s.sent(Request::GetContacts, "contacts", Duration::ZERO);
        assert!(s.receive(&[2, 2, 0, 0, 0]).is_none());
        assert!(s.receive(&contact_frame(3, [1; 32], kind::COMPANION, "Ann", &[])).is_none());
        assert!(s.receive(&contact_frame(3, [2; 32], kind::ROOM, "Hut", &[7])).is_none());
        match s.receive(&[4]) {
            Some(Event::Contacts(list)) => {
                assert!(list.complete());
                assert_eq!(list.contacts.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["Ann", "Hut"]);
            }
            other => panic!("{other:?}"),
        }
        assert!(!s.busy());
    }

    #[test]
    fn a_contact_list_missing_frames_is_incomplete() {
        let short = ContactList { contacts: vec![], announced: Some(1), started: true };
        assert!(!short.complete());
        let headless = ContactList { contacts: vec![], announced: None, started: false };
        assert!(!headless.complete());
        assert!(ContactList { contacts: vec![], announced: None, started: true }.complete());
    }

    #[test]
    fn an_error_answers_a_contact_list_request() {
        let (mut s, _sent) = session();
        s.sent(Request::GetContacts, "contacts", Duration::ZERO);
        assert!(matches!(s.receive(&[1, 6]), Some(Event::Answer { reply: Reply::Error(6), .. })));
    }

    #[test]
    fn the_radios_own_readings_answer_a_telemetry_request() {
        let (mut s, _sent) = session();
        let readings = [0x8B, 0, 1, 2, 3, 4, 5, 6, 1, 0x74, 0x01, 0x9A];
        assert!(matches!(s.receive(&readings), Some(Event::Push(Push::Telemetry { .. }))), "unasked: a push");
        s.sent(Request::SelfTelemetry, "sensors", Duration::ZERO);
        assert!(matches!(s.receive(&readings), Some(Event::Telemetry { prefix: [1, 2, 3, 4, 5, 6], .. })));
        assert!(!s.busy());
    }

    #[test]
    fn an_overdue_answer_is_reported_once() {
        let (mut s, _sent) = session();
        s.sent(Request::GetBattery, "battery", ANSWER_TIMEOUT);
        let events = s.poll();
        assert!(matches!(events[..], [Event::NoAnswer { request: Request::GetBattery, purpose: "battery" }]));
        assert!(s.poll().is_empty());
    }

    #[test]
    fn closing_hands_back_what_was_waiting_and_queued() {
        let (mut s, _sent) = session();
        s.sent(Request::GetBattery, "battery", Duration::ZERO);
        s.enqueue(Request::GetDeviceTime, "clock");
        assert_eq!(s.close(), ["battery", "clock"]);
        assert!(!s.enqueue(Request::GetDeviceTime, "clock"), "nothing is queued without a link");
    }

    #[test]
    fn requests_that_restart_the_radio_wait_for_nothing() {
        let (mut s, sent) = session();
        s.send(Request::Reboot, "reboot");
        assert_eq!(sent.try_recv().unwrap(), b"\x13reboot");
        assert!(!s.busy());
    }
}
