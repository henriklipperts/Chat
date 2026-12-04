// Video-Links von YouTube (auch Shorts), TikTok, Instagram und Vimeo erkennen und offizielle Einbettungs-Adressen bauen.
// Reine Funktionen ohne DOM (testbar mit node tests/unit/video-links.test.mjs). Die Datenbank prüft dieselben Regeln
// (migration-25.sql, video_link_ok). Videos werden nie heruntergeladen: abgespielt wird im Player der Plattform.

export const SOURCES = {
  youtube: { name: 'YouTube', open: 'Auf YouTube öffnen' },
  tiktok: { name: 'TikTok', open: 'Auf TikTok öffnen' },
  instagram: { name: 'Instagram', open: 'Auf Instagram öffnen' },
  vimeo: { name: 'Vimeo', open: 'Auf Vimeo öffnen' },
};

const PAT = [
  // YouTube: shorts/ID, watch?v=ID, embed/ID, live/ID, youtu.be/ID
  [/(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/shorts\/([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/i, m => ({ source: 'youtube', id: m[1], url: `https://www.youtube.com/shorts/${m[1]}`, short: true })],
  [/(?:https?:\/\/)?(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?(?:[^\s#]*?&)?v=|embed\/|live\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/i, m => ({ source: 'youtube', id: m[1], url: `https://www.youtube.com/watch?v=${m[1]}` })],
  [/(?:https?:\/\/)?youtu\.be\/([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/i, m => ({ source: 'youtube', id: m[1], url: `https://www.youtube.com/watch?v=${m[1]}` })],
  // TikTok: tiktok.com/@name/video/ID
  [/(?:https?:\/\/)?(?:www\.|m\.)?tiktok\.com\/@([A-Za-z0-9._-]{1,40})\/video\/(\d{8,25})(?!\d)/i, m => ({ source: 'tiktok', id: m[2], url: `https://www.tiktok.com/@${m[1]}/video/${m[2]}` })],
  [/(?:https?:\/\/)?(?:www\.)?tiktok\.com\/(?:embed\/v2|v)\/(\d{8,25})(?!\d)/i, m => ({ source: 'tiktok', id: m[1], url: `https://www.tiktok.com/embed/v2/${m[1]}` })],
  // TikTok-Kurzlinks (vm.tiktok.com/…): Kennung erst nach dem Auflösen bekannt (über die Link-Vorschau)
  [/(?:https?:\/\/)?(?:vm|vt)\.tiktok\.com\/([A-Za-z0-9]{5,20})\/?/i, m => ({ source: 'tiktok', id: null, url: `https://vm.tiktok.com/${m[1]}/`, resolve: true })],
  [/(?:https?:\/\/)?(?:www\.)?tiktok\.com\/t\/([A-Za-z0-9]{5,20})\/?/i, m => ({ source: 'tiktok', id: null, url: `https://www.tiktok.com/t/${m[1]}/`, resolve: true })],
  // Instagram: reel/ID, reels/ID, p/ID, tv/ID
  [/(?:https?:\/\/)?(?:www\.)?instagram\.com\/(reels?|p|tv)\/([A-Za-z0-9_-]{5,40})/i, m => ({ source: 'instagram', id: m[2], url: `https://www.instagram.com/${m[1].toLowerCase() === 'p' ? 'p' : m[1].toLowerCase() === 'tv' ? 'tv' : 'reel'}/${m[2]}/` })],
  // Vimeo: vimeo.com/ID
  [/(?:https?:\/\/)?(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d{6,12})(?!\d)/i, m => ({ source: 'vimeo', id: m[1], url: `https://vimeo.com/${m[1]}` })],
];

// Erster unterstützter Video-Link im Text, sonst null
export function parseVideoLink(text) {
  const s = String(text ?? '').slice(0, 4000);
  let best = null;
  for (const [re, f] of PAT) {
    const m = re.exec(s);
    if (m && (!best || m.index < best.at)) best = { at: m.index, v: f(m) };
  }
  return best ? best.v : null;
}

// Link auf ein Video im Feed dieser App (#video=<id>)
export function ownVideoId(text) {
  const m = /#video=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(String(text ?? ''));
  return m ? m[1].toLowerCase() : null;
}

// Vorschaubild ohne Abfrage (nur YouTube hat feste Adressen)
export function thumbFor(source, id) {
  return source === 'youtube' && id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null;
}

// Kann die App den Player steuern (Pause, Ton)? Instagram nicht: dort startet man selbst im Player.
export const controllable = source => source === 'youtube' || source === 'tiktok' || source === 'vimeo';

// Offizielle Einbettung. Startet stumm (sonst blockieren Browser das automatische Abspielen).
// own: Bedienung im Player selbst (TikTok mit eigenem Abspiel-Knopf und Ton, z. B. wenn der Browser den Start verweigert)
export function embedUrl(source, id, origin = '', own = false) {
  const e = encodeURIComponent;
  switch (source) {
    case 'youtube': return `https://www.youtube-nocookie.com/embed/${e(id)}?autoplay=1&mute=1&playsinline=1&loop=1&playlist=${e(id)}&controls=0&rel=0&modestbranding=1&iv_load_policy=3&enablejsapi=1${origin ? '&origin=' + e(origin) : ''}`;
    // autoplay=1 allein startet TikTok nicht (im echten Player getestet): die App schickt nach onPlayerReady „play“.
    case 'tiktok': return own
      ? `https://www.tiktok.com/player/v1/${e(id)}?autoplay=1&loop=1&controls=1&progress_bar=1&play_button=1&volume_control=1&fullscreen_button=0&timestamp=0&music_info=0&description=0&rel=0&native_context_menu=0&closed_caption=0`
      : `https://www.tiktok.com/player/v1/${e(id)}?autoplay=1&muted=1&loop=1&controls=0&progress_bar=0&play_button=0&volume_control=0&fullscreen_button=0&timestamp=0&music_info=0&description=0&rel=0&native_context_menu=0&closed_caption=0`;
    case 'vimeo': return `https://player.vimeo.com/video/${e(id)}?autoplay=1&muted=1&loop=1&playsinline=1&controls=0&dnt=1&title=0&byline=0&portrait=0`;
    case 'instagram': return `https://www.instagram.com/reel/${e(id)}/embed/`;
    default: return null;
  }
}

// Befehl an den eingebetteten Player (postMessage-Schnittstellen der Plattformen)
export function playerMessage(source, cmd) {
  if (source === 'youtube') {
    const func = { play: 'playVideo', pause: 'pauseVideo', mute: 'mute', unmute: 'unMute' }[cmd];
    return func ? JSON.stringify({ event: 'command', func, args: [] }) : null;
  }
  if (source === 'tiktok') {
    if (cmd === 'restart') return { type: 'seekTo', value: 0, 'x-tiktok-player': true };
    const type = { play: 'play', pause: 'pause', mute: 'mute', unmute: 'unMute' }[cmd];
    return type ? { type, value: null, 'x-tiktok-player': true } : null;
  }
  if (source === 'vimeo') {
    const m = { play: ['play'], pause: ['pause'], mute: ['setVolume', 0], unmute: ['setVolume', 1] }[cmd];
    return m ? JSON.stringify({ method: m[0], value: m[1] }) : null;
  }
  return null;
}

// Nachricht vom eingebetteten TikTok-Player lesen: { type, value } oder null.
// onStateChange: -1 Start, 0 Ende, 1 spielt, 2 Pause, 3 lädt (developers.tiktok.com/docs/en/embed-player)
export function tiktokEvent(data) {
  let d = data;
  if (typeof d === 'string') { if (!d.includes('x-tiktok-player')) return null; try { d = JSON.parse(d); } catch { return null; } }
  if (!d || typeof d !== 'object' || !d['x-tiktok-player'] || typeof d.type !== 'string') return null;
  return { type: d.type, value: d.value };
}

// Fehler des TikTok-Players einordnen (onPlayerError: { errorCode, errorType }):
// 'gone' = Video gibt es nicht (mehr) oder es ist privat, 'autoplay' = Browser verweigert den Start, 'retry' = sonst
export function tiktokError(value) {
  const code = Number(value && typeof value === 'object' ? value.errorCode : value);
  if (code === 1001) return 'gone';
  if (code === 3002) return 'autoplay';
  return 'retry';
}

// Einfacher Rang für "Für dich": beliebte und neue Videos zuerst. likes, comments: Zahlen; ageH: Alter in Stunden.
export function feedScore({ likes = 0, comments = 0, ageH = 0, following = false }) {
  const pts = 1 + Number(likes) * 3 + Number(comments) * 2 + (following ? 4 : 0);
  return pts / Math.pow(Math.max(0, ageH) + 2, 1.2);
}
