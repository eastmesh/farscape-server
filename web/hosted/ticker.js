"use strict";
// Hosted mode's clock. Chrome runs a hidden tab's timers at most once a second, and after five
// minutes once a minute, which is too slow to answer the radio in time. Timers in a worker are
// not slowed down like that, so this worker posts a tick every `ms` and the page runs its
// service on each one (web/hosted/hosted.js).
let timer = null;
self.onmessage = e => {
  clearInterval(timer);
  if (e.data && e.data.ms) timer = setInterval(() => self.postMessage('tick'), e.data.ms);
};
