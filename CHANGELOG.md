# Changelog

What changed in Farscape, newest first. Add new entries at the top of the newest section (or start a new dated
section) and leave older lines as they are.

Each section is headed `## YYYY-MM-DD`, with ` · <version>` added on the day a version was released. Each change is one
`- ` line.

## 2026-12-14

- A message too long for one MeshCore message shows a dot under its text box for each message it will go out as. Once sent, each dot fades away as its part goes out.
- The interface now matches Farscape on EastMesh main (eastmesh/farscape, up to 14 December), with the changes below.
- **Timeline views:** keys **1** to **9** and **0** switch between ten timeline views, each with its own hidden tracks, track order and heights, collapsed groups, focused track or group and time scale. Changes are kept in the view as you make them, and a view you open for the first time starts as a copy of the one you were on. The **View** box on the toolbar switches too, and a view key in Chat opens the timeline on that view. Chat moves to **~** (the key left of 1).
- Every button now has a keyboard shortcut, and all of them can be changed in Settings → Shortcuts, which groups the actions (Anywhere, Timeline, Selected message or track, Big bubble, Text boxes, Chat) and lists every shortcut under the same headings. New ones include **,** Settings, **D** light or dark; on the timeline **H** hide the selected track, **A** show hidden tracks, **N** / **Shift+N** write to the selected track, **B** enlarge the selected message, **M** its actions and **O** show it in Chat; in Chat **M** mute, **F** favourite, **G** channel region, **Shift+M** mark all read, **P** find a chat and **End** newest message.
- While a message is enlarged or the large text box is open, **Ctrl+S** switches between Chat and the timeline without closing it, keeping your draft, and **R** replies to the enlarged message.
- In fullscreen, **Escape** closes an open text box or enlarged message without leaving fullscreen (in Chrome, Edge and other Chromium browsers over `https://` or on `localhost`).
- Each channel can have its own region, so its messages only go to the repeaters that carry that region: set it from the track's palette button or the region button beside a channel's name in Chat. A channel can also use the radio's default region, or no region at all. This needs companion firmware that supports regions.
- Companions and rooms you write to are now favourites on the radio, so it keeps them when its contact list is full; if the radio drops one anyway, Farscape adds it back. Settings → Contacts → **Keep my conversations on the radio** turns this off.
- The timeline's **View** box shows a small screen and the view's number (it said View 1 to View 10).
- Licensing: Farscape is GPL-3.0 only, as LICENSE says, and the third-party notices now say so too and describe the site rather than the old desktop service. No code from meshcore-rust-client remains, so the README no longer calls Farscape based on it, and its old notes (UPSTREAM.md) are gone. The unused desktop fonts (Hack, emoji-icon-font, Noto Emoji) are removed; the site serves only Lora and Ubuntu Light.

## 2026-12-12

- On the timeline, R replies to the selected message (change it in Settings → Shortcuts).
- With channel labels set to Emoji and name, a track taller than one line shows its name under the emoji when there is room.
- Channel emojis are sized to fit inside their track: large emoji sizes no longer push a short track's buttons out of view, and Auto keeps a pixel spare so an emoji's edges aren't cut off.
- A sun and moon button in the header switches the colour scheme between light and dark. Settings → Appearance → Color scheme now lists each scheme once.
- Settings → Messages → Notifications can show a browser notification for direct messages and mentions, or for every new message, while Farscape is open in a tab. They need the site served over HTTPS; on Android, Chrome shows them through the site's service worker.

## 2026-12-11

- The interface now matches Farscape on EastMesh main (eastmesh/farscape, up to 11 December). Chat gains a side panel on computers and tablets (recent chats, groups, channels, DMs, rooms and repeaters, with search, a filter, mute and mark all as read), a full-screen chat list on phones, a centred column, press and hold to enlarge a message and double-tap for its actions, a button to go to the newest message, @mentions, a text size setting, and options to hide the header or the message box.
- Settings are grouped down the side on wide screens, each with an icon, and the old Display page is split into Appearance, Messages, Timeline, Clocks and Profile, with options in cards.
- Every colour setting opens Farscape's own colour picker, your own bubbles can have a colour of their own, senders get more distinct colours, and new tracks and groups start with stronger colours. The time ruler can show day and night, and newer features each have a switch in Settings.
- Repeaters are listed at the bottom of Chat's side panel. Choosing one opens a panel to log in and look after it: status, sensors, owner, clock, neighbours, access list, a setup walkthrough and its console. A repeater password can be remembered in this browser.
- You can block a companion or a channel sender from a message's actions, a DM's menu in the chat list, or Settings → Contacts. Blocking is kept in this browser, and works with no radio connected.
- Star a contact as a favourite from its chat, its menu in the chat list, or a repeater's page.
- Farscape keeps a record of every contact the radio has had. Contacts the radio drops to make room, or that you remove, are listed under Settings → Contacts → Removed from the radio, to add back with their name and type. Repeaters and sensors can be added by key, and contacts can be shared as `<public key:type:name>` codes.
- Saving a setting on the Radio or Advanced pages now says whether the radio took it: Saved., or why not. Settings → Connection has an activity log of what Farscape and the radio have done since the page was loaded.
- The radio code is the rewritten one from EastMesh main. A USB radio's boot text, or a stray marker in it, no longer swallows the radio's first replies, and an unexpected answer from the radio no longer leaves messages, logins or settings stuck.
- Not brought across, as they need a server: Settings → Updates, profiles saved on the server, the e-reader page and the lite chat page for old browsers.

## 2026-12-08

- Farscape now runs entirely in the browser, as a website anyone can open: each visitor connects their own radio by USB or Bluetooth (Chrome or Edge; Chrome on Android for Bluetooth), and their messages, contacts and settings stay in their browser, with a backup and restore in Settings → Connection. The installed service, with its TCP connections, Bluetooth scanning, updater, server-side profiles, tray app and e-reader pages, has been removed from this repository; it continues in eastmesh/farscape. `scripts/install-hosted.sh` sets the site up on a Debian or Ubuntu server behind a reverse proxy.
- Browsers older than Safari/iOS 16.2, Chrome 111 and Firefox 113 are no longer supported.
- A companion, repeater, room or sensor the radio adds from its advert now appears in the contact list straight away. The radio reports a newly added node the same way as one it heard but didn't save, so every new node was listed under Heard, not added, and only moved to the contacts after a reconnect. The service now asks the radio whether it saved the node.
- The page no longer gets stuck loading, which showed as a blank page on older iPads, iPhones and Macs. When a browser opened several connections to the service at once, as it does while loading the page, the service answered only some of them until another connection closed, so a script, font or picture could wait indefinitely. Older Safari opens a new connection for each file it loads in parallel and hit this most often; every connection is now answered straight away.

## 2026-12-07

- On a touch screen, a vertical two-finger pinch on a track changes its height: spread the fingers apart to make it taller, or pinch them together to make it shorter. It grows a line at a time as the gap between the fingers widens, and is kept when you lift them. A closed group's bar works the same way. A sideways pinch still zooms the time scale. The way the fingers first move decides which a pinch does.
- A selected channel, DM or room track is now outlined in its colour, as a selected group is, in every colour scheme, instead of having its lane shaded. With vivid tracks on, the outline takes the track's text colour so it shows against the coloured lane. The track's name stays highlighted as before.
- The timeline redraws much faster. Tracks and their messages are kept between redraws rather than built again, so new messages arriving, hiding a track or changing a favourite no longer restyle every bubble, and zooming no longer restyles the whole timeline to move the grid lines. On a busy day view a redraw takes about a seventh of the time and a zoom step under half.
- The service answers the page's regular update checks about four times faster, as it keeps each conversation's messages ready to send until they change.
- Settings → Advanced no longer clears the output of Read diagnostics, or a private key just exported, when the radio's readings change (the battery is read every minute). An exported key that arrived while the page was being redrawn could also go missing; it now always appears.
- The service no longer stops if the radio reports a contact's route as longer than the route it stores, which could happen while matching relays heard repeating your direct messages.
- The time ruler, the playhead clock and the chat view draw times much faster, so playback, panning and Live edge use less processor time, and a long chat opens faster.
- A selected group now works like a selected track for previous and next message (J and L, the arrow keys and the toolbar buttons) whenever its bar shows its tracks' messages: collapsed with "Show messages in collapsed group bars" on, or focused. They step through the messages of all the group's tracks in time order, and the group stays selected. K plays every visible track, as before.
- With the compact track column on, a group's bar now fills its whole row. A narrow column made the group's buttons wrap onto extra lines, which made the row taller than the bar and left an empty strip under it. The group's header is now cut off at the bar's height, as a track's is.
- Group bars now behave like tracks. Tapping a group's bar, or the empty part of its header, selects the group (it gets an outline in its colour) instead of moving the cue, so a tap no longer redraws the timeline. A double tap focuses it after the same short wait a track uses, and a triple tap at once. The group's name still collapses and expands it.
- The track-height shortcuts now use the + and - keys: Alt+= / Alt+- for every track, and Alt++ / Alt+_ (Alt+Shift with the same keys) for the selected track or group. On a Mac, Option with these keys works too. Plain + and - still zoom.
- Double-clicking or double-tapping empty space in a track or group bar now works on slower devices. The first click moves the cue and redraws the timeline, and on a slow phone or tablet that redraw could delay the second click past the double-click window, so the group bar (for example a collapsed group showing its messages) didn't fill the timeline. Clicks are now timed from when they happened, not from when they were handled.
- Keyboard shortcuts change track heights a line at a time: Shift+Down / Shift+Up for every track (tracks and groups with their own height keep the difference), and Alt+Shift+Down / Alt+Shift+Up for the selected track. They can be changed in Settings → Shortcuts.
- The /eink page is now its own page, separate from /kindle, and can reply: every message has a Reply button that opens a simple form, with the message quoted and @[name] filled in for channels and rooms. If a reply can't be sent, the form says why and keeps the text. A Back to timeline link returns to the main page's timeline.
- The page opens on the timeline the first time, and after that on whichever of Chat and Timeline was used last, so a refresh keeps you where you were.
- The e-reader page has a copy at /eink, which the e-reader button now opens; /kindle still works for existing bookmarks.
- Settings → Connection shows what the service is connected to: the companion's name, how it is reached (USB port, TCP address or Bluetooth device), its public key, hardware, firmware, radio settings and battery, and how long it has been connected. When it is not connected the page says which companion it last used, why the link closed and whether it is reconnecting by itself; when the service itself stops answering, it says that. The connect form opens on the companion in use, and the saved companion can be reconnected after Disconnect even when a scan no longer lists it.
- Double-clicking or double-tapping a group bar fills the timeline with that group, showing every message from its tracks in one bar, as a focused channel does. Doing it again, tapping the group's name or Show all tracks brings the other tracks back.
- Settings → Contacts can change many contacts at once: tick them (or select every contact the filters show) to favourite, unfavourite, reset routes, delete their messages or remove them; heard nodes can be added or dismissed in bulk too. A Favourites filter joins the type filter.
- Removing a channel, room or contact offers to delete its message history as well. History kept from removed conversations is listed, under its name, in Settings → Contacts to delete later, and a track's settings can delete its messages. Deleted messages are removed from the history file on disk, not just hidden.
- Sending a long message empties the message box straight away and shows which part is going out (Sending part 2 of 3…), instead of leaving the text in the box for the several seconds the parts take; anything not sent comes back.
- Settings → Contacts manages the radio's contacts: every type is listed with its route and when it was last heard, with favourites, route reset, removal and a shortcut to the conversation's timeline track.
- Nodes the radio hears advertising but does not save (because of its auto-add settings, hop limit or a full list) are listed under Heard, not added, and can be added with the route they were heard on. Before, they were only noted by the service and never shown.
- Reloading contacts from the radio now also drops contacts the radio no longer has.
- Replying in the big bubble no longer quotes the message being replied to above the text box.
- Settings → Updates lists what changed between your version and the newest one, from this changelog.
- Compose boxes are green while there is room and turn red as the text nears the next split point of a long message; once a new part begins they are green again.
- Profiles can be saved to the server under a name, then loaded or deleted from any browser using it. Export and Import still make backup files.
- Settings → Show tooltips turns off message previews and button hints.
- Message previews take the colours, edges and text margin of the message they show; button hints take the colour scheme's accent.
- Tooltips are slightly smaller and disappear as soon as the mouse moves; resting again brings them back.
- Long messages split into parts are sent five seconds apart.
- Enlarging, or replying to, a message shown in a collapsed group bar keeps its colours.
- One setting, Swap click and hold with double click on messages, replaces the separate single-click and double-click settings, which are always on now.
- Export profile saves every setting (theme, display, clock, gestures, shortcuts, track layout, groups, emojis and sounds, custom sound files included), Import profile loads one, and Reset all settings returns everything to its default.
- An option makes a click on an empty part of a track write a message there, and a double click open the large message bubble.
- Collapsed group bars work the timeline like channel lanes: drag, wheel, pinch and taps.
- Failed outgoing messages can be retried from their actions.
- Messages longer than one packet are split between words and sent in parts instead of being refused.
- Reply mode drops its buttons and hint line, and tooltips are larger.

## 2026-12-06

- Track groups: draw the live edge, cue point and playhead over group bars; an open group's bar shrinks to a single line; bars have no edge lines; groups follow the height slider and can take bar styles and track-style controls.
- Moving the timeline in live mode moves the live now point with it.
- Double-click (or double-tap) a track's or a group's emoji to open its settings, timed by the page so touch and older browsers work.
- Channels, DMs and rooms can be removed from the radio in track settings, after a confirmation box.
- Timeline bubbles stay in place as earlier ones scroll off.
- Transport controls in tape-deck order: play, rewind, fast-forward, stop and skip to the end, with the playback clock to either side. Playback starts at 1x, speed labels are plain and the speed sits on the right.
- Reverse playback at speeds up to 128x.
- Hold the playhead clock to jump to a time.
- An enlarged message view: a large, swipeable bubble with optional arrow buttons and a big reply mode. It replaces the message reader; hold a message to enlarge it and double-click for its actions.
- Pinch to zoom the timeline's time scale.
- An E-reader (Kindle) view beside Chat and Timeline, updating as messages arrive.
- Sending is protected against a double Enter or tap sending a message twice.
- The service recovers from saves and key files left half-written by a power cut, keeps message history readable after a cut-short write, and no longer freezes for everyone when one browser stalls.
- MeshCore invites written in brackets or before punctuation become links.
- Overlong pastes into the composer are cut without freezing the page.
- Compatibility with iOS and iPadOS 15: missing browser features are detected and filled in, colour mixes stay right after theme changes.
- Emoji family autofill gives every track without an emoji one from a chosen family, rooms and DMs included; auto emoji sizing works in older browsers.
- Vivid selection shading and a movable cue point.
- Group headers have hide and colour buttons, and the ruler has a live-edge button.
- Export and import of the track layout, track-name emojis included.
- Collapsed group bars can show their tracks' messages, and be resized.
- The minimised channel name column is narrower, and the ruler zoom cell tighter.
- Lines between channel tracks hide with the grid lines.
- State polls and static files are revalidated instead of sent again, so the page uses less data.

## 2026-12-05

- Built-in Ping, Two-tone and Bell notification sounds; sounds fall back to an audio element when Web Audio stalls, and the saved sound is shown.
- Track groups have a colour picker.
- An Auto channel emoji size fills the track height, beside a channel emoji size option.
- A setting hides the timeline grid lines.
- The state poll retries when a request stalls.
- Live and Follow keep running when the timescale changes, playback keeps running when tracks are hidden or shown, and previous/next message jumps stay in the selected track.
- Collapsible track groups on the timeline.
- When the tracks don't fill the timeline, or the header is hidden, a small Farscape wordmark floats under the bubbles.
- An option shows the playhead clock, centred, on the ruler when the toolbar is collapsed.
- Floating message boxes close on a click elsewhere or a scroll.
- Advanced settings lays channel slots out in tidy rows, and removing a channel from the radio shows its progress.
- Message action icons are inked to stay readable on the colour behind them.
- Reply uses the normal message box.
- Builds of the Farscape service for Windows and macOS.

## 2026-12-05 · 0.9-beta

- Fullscreen: E toggles it and Escape leaves it.
- The Timeline header icon is a director's clapperboard.
- Message input is limited to the sizes MeshCore firmware accepts.
- A colour pass keeps text readable on every scheme and track colour.
- Messages without an author name drop the empty sender chip.
- The reply box takes the colour the message will have once sent, grows as you type, and the browser's long-press menu no longer opens on the timeline.
- Outgoing messages are marked only when they fail, and contacts can be added by public key.
- Pending sends are kept separately, so none are lost.
- Bug fixes for stuck states, the Host check, the favourite label and settings rebuilds.
- The message actions bubble is the same on mobile as on desktop, without a close button or padding, and the reply box likewise.
- The Updates page no longer shows the trusted-LAN notice.
- The minimised channel name column keeps room for about eight letters.
- Track heights stay fixed: bubbles stack while there is room and overlap when there is not; bubbles size to their text.
- Replying from the message actions bubble prefills @[User].
- Header controls sit to the right of the logo.
- Vivid channel names are darker and sender shading is stronger.
- An LED clock face (a 5x7 matrix of round LED lenses), a playback clock colour setting, and toolbar controls of one height.
- The connection indicator stays a circle in short landscape layouts.
- A smaller header logo, no doubled scrollbar on desktop, and timeline bubbles sized to their content without a track height cap.
- Per-conversation colours and notification sounds, with custom colours for DM and room tracks.
- A searchable conversation picker in Chat.
- Customisable channel labels and playback clock.
- Better theme contrast and appearance fallbacks.
- Timeline tracks are kept while scrolling, so scrolling is smoother.
- MeshCore links and timeline display refinements; the expanded mobile ruler lines up.

## 2026-12-04 · 0.3.4

- First Farscape release.
- Timeline gestures and message display improvements.
- A channel's colour applies and saves as soon as it is picked, and the message action popup and its reply box take the channel's colour.
- Updates work from a checkout ahead of the installed revision.
- Connection shown as a status dot, and icon-only message actions.
- The track height slider and vivid track divider are back, and the ruler controls line up.
- The mobile header fits on a single row, with an adjusted logo and controls.
- Ruler controls stay clear, and fullscreen stays reachable.
- Notes on moving from the earlier timeline repository.
