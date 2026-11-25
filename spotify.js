// Spotify player for the genre window, through Spotify's iFrame API
// (https://developer.spotify.com/documentation/embeds), which lets the page start playback.
// The API script is loaded from open.spotify.com only when a player is first needed.
// Browsers allow sound to start on its own only after the user has interacted with the
// page; if a browser refuses, the player simply waits for the user to press play.

const API = 'https://open.spotify.com/embed/iframe-api/v1';
let apiPromise = null;

function loadApi() {
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Spotify did not load')), 10000);
    window.onSpotifyIframeApiReady = api => { clearTimeout(timer); resolve(api); };
    const script = Object.assign(document.createElement('script'), { src: API, async: true });
    script.onerror = () => { clearTimeout(timer); reject(new Error('Spotify could not be reached')); };
    document.head.append(script);
  }).catch(error => { apiPromise = null; throw error; });
  return apiPromise;
}

// The plain embed, used if the API cannot be loaded (it plays when the user presses play).
const plainEmbed = (kind, id) => `<iframe title="Spotify player" src="https://open.spotify.com/embed/${kind}/${encodeURIComponent(id)}?theme=0" width="100%" height="80" frameborder="0" loading="lazy" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"></iframe>`;

/** Show Spotify's player in `box` and start playing when it is ready. kind: 'artist' | 'album'. */
export async function playSpotify(box, kind, spotifyId) {
  box.hidden = false;
  const token = box.dataset.token = String(Number(box.dataset.token || 0) + 1);
  box._controller?.destroy?.(); box._controller = null;
  const target = document.createElement('div');
  box.replaceChildren(target);
  try {
    const api = await loadApi();
    if (box.dataset.token !== token || !box.isConnected) return;   // replaced or closed meanwhile
    // height 80: Spotify's compact player
    api.createController(target, { uri: `spotify:${kind}:${spotifyId}`, width: '100%', height: 80 }, controller => {
      box._controller = controller;
      controller.addListener('ready', () => { if (box.dataset.token === token) controller.play(); });
    });
  } catch {
    if (box.dataset.token === token) box.innerHTML = plainEmbed(kind, spotifyId);
  }
}

// Autoplay on arrival is on unless the user turned it off (remembered in this browser).
const KEY = 'branch.autoplay';
let choice = null;   // this page's setting, used when browser storage is unavailable
export function autoplayEnabled() {
  if (choice !== null) return choice;
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
export function setAutoplay(on) {
  choice = on;
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* storage unavailable: lasts this page only */ }
}
