import './styles.css';
import { initFx, stopFireworks } from './fx.js';
import { t } from './i18n.js';
import { IC } from './icons.js';
import { initLobby, newGame, quickPlay, refreshLobby, showLobby } from './lobby.js';
import { LocalGame } from './local.js';
import { $ } from './dom.js';
import { sfx } from './sound.js';
import { runSplash } from './splash.js';
import { offerTutorialOnce, TutorialGame } from './tutorial.js';
import { store } from './store.js';
import { applyStatic, initView, nav, openSettings, setController, showScreen, toast } from './view.js';

// The web fonts load without holding up the first paint (index.html starts them as media="print").
const fontCss = document.getElementById('fontCss') as HTMLLinkElement | null;
if (fontCss) fontCss.media = 'all';

function renderHome(): void {
  $('icOnline').innerHTML = IC.globe;
  $('icDevice').innerHTML = IC.phone;
  $('icSettings').innerHTML = IC.gear;
  $('homeContinue').hidden = !LocalGame.hasSave();
  applyStatic();
}

/** Shows the home screen. Leaving a game clears its save; opening the site keeps it for "Continue your game". */
function showHome(keepSave = false): void {
  stopFireworks();
  setController(null);
  if (!keepSave) LocalGame.clearSave();
  if (location.pathname !== '/') history.replaceState(null, '', '/');
  showScreen('home');
  renderHome();
}

nav.home = () => showHome();
nav.lobby = () => {
  stopFireworks();
  showLobby();
};
nav.tutorial = () => {
  stopFireworks();
  new TutorialGame().start();
};
nav.quickPlay = () => {
  stopFireworks();
  quickPlay();
};
nav.again = () => {
  stopFireworks();
  newGame();
};

runSplash();
initFx();
initView();
initLobby();
/** Online play (and socket.io) loads only when someone opens it, so the game itself starts faster. */
type OnlineModule = typeof import('./online.js');
let online: Promise<OnlineModule> | null = null;
function loadOnline(): Promise<OnlineModule> {
  online ??= import('./online.js').then((m) => {
    m.initOnline();
    return m;
  });
  online.catch(() => {
    online = null;
    toast(t('err').unavailable);
  });
  return online;
}

$('goOnline').addEventListener('click', () => {
  sfx('tap');
  loadOnline().then((m) => m.openOnline(), () => {});
});
$('homeContinue').addEventListener('click', () => {
  sfx('tap');
  const saved = LocalGame.resume();
  if (saved) saved.start();
  else showHome();
});
$('goDevice').addEventListener('click', () => {
  sfx('tap');
  nav.lobby();
});
$('homeRules').addEventListener('click', () => nav.rules());
$('homeTutorial').addEventListener('click', () => {
  sfx('tap');
  nav.tutorial();
});
$('homeSettings').addEventListener('click', () => {
  sfx('tap');
  openSettings();
});
nav.prefsChanged = () => {
  renderHome();
  refreshLobby();
  void online?.then((m) => m.refreshOnline());
  document.title = t('title');
};
document.title = t('title');

// A share link (/r/CODE) opens online play with that code; a reload returns to the room
// or to the single-device game in progress; otherwise start at home.
const link = /^\/r\/([A-Za-z0-9]{6})\/?$/.exec(location.pathname);
if (link) loadOnline().then((m) => m.openOnline(link[1]), () => showHome(true));
else if (store.get<string | null>('room', null)) {
  // Back to the online room: the server sends it again once connected.
  loadOnline().then((m) => m.resumeOnline(), () => showHome(true));
} else {
  // Always open on the home screen; a saved game on this device waits behind "Continue your game".
  const saved = LocalGame.hasSave();
  showHome(saved);
  if (!saved) offerTutorialOnce();
}
