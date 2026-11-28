// Frame meter, shown when the page is opened with ?fps in the address bar. It measures the
// time between animation frames: the live frame rate, and for each camera move or flip
// (while isMoving() is true) its average rate, slowest frame and share of slow frames.
// A frame over 25 ms (under 40 fps) is counted as slow; at 60 Hz a smooth frame is ~17 ms.
const SLOW = 25;

export function startFpsMeter(isMoving) {
  const box = document.createElement('div');
  box.className = 'fps-meter';
  box.setAttribute('aria-hidden', 'true');
  document.body.append(box);
  let last = 0, recent = [], move = null, lastMove = 'no move measured yet', shown = 0;
  const summary = frames => {
    const total = frames.reduce((a, b) => a + b, 0), slow = frames.filter(f => f > SLOW).length;
    return `${Math.round(1000 * frames.length / total)} fps · slowest ${Math.round(Math.max(...frames))} ms · slow ${Math.round(100 * slow / frames.length)}%`;
  };
  const frame = now => {
    const dt = last ? now - last : 0;
    last = now;
    if (dt && dt < 1000) {   // a longer gap is a hidden tab, not a slow frame
      recent.push([now, dt]);
      if (isMoving()) (move ??= []).push(dt);
    }
    if (move && !isMoving()) {
      if (move.length > 3) { lastMove = `${summary(move)} (${move.length} frames)`; console.info(`[fps] last move: ${lastMove}`); }
      move = null;
    }
    recent = recent.filter(([t]) => now - t < 2000);
    if (now - shown > 250 && recent.length) {
      shown = now;
      box.textContent = `now       ${summary(recent.map(([, d]) => d))}\nlast move ${lastMove}`;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
