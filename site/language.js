const video=document.querySelector('video'), play=document.querySelector('#play');
play.onclick=()=>video.play();
video.onplay=()=>play.hidden=true;
video.onended=()=>play.hidden=false;
for(const button of document.querySelectorAll('[data-time]')) button.onclick=()=>{
 video.currentTime=Number(button.dataset.time); video.play();
};
const shot=document.querySelector('#shot');
for(const button of document.querySelectorAll('[data-img]')) button.onclick=()=>{
 document.querySelector('#options [aria-pressed=true]').setAttribute('aria-pressed','false');
 button.setAttribute('aria-pressed','true');
 shot.href=shot.firstChild.src='media/'+button.dataset.img+'.webp';
 updateAlt();
};
function updateAlt() {
 const name=document.querySelector('#options [aria-pressed=true]').firstChild.textContent;
 shot.firstChild.alt=name+(document.documentElement.lang==='en'?' settings (Korean)':' 설정');
}

// Only the two bundled translations are accepted. Shared links override saved preferences.
const key = 'local-meeting.language';
const url = new URL(location.href);
const buttons = document.querySelectorAll('.languages button');
const translations = [...document.querySelectorAll('[data-en]')].map(el => {
  const meta = el.tagName === 'META';
  const ko = meta ? el.content : el.innerHTML;
  return english => {
    const value = english ? el.dataset.en : ko;
    if (meta) el.content = value;
    else el.innerHTML = value;
  };
});
for (const el of document.querySelectorAll('[data-label]')) {
  const ko = el.getAttribute('aria-label');
  translations.push(english => el.setAttribute('aria-label', english ? el.dataset.label : ko));
}
const links = [...document.querySelectorAll('[data-link]')].map(el => ({el, ko: el.href}));
const koreanVideo = video.src;
let pendingSeek;
function setLanguage(lang, clicked = false) {
  const english = lang === 'en';
  if (document.documentElement.lang !== lang) {
    document.documentElement.lang = lang;
    for (const translate of translations) translate(english);
    for (const {el, ko} of links) el.href = english ? el.dataset.link : ko;
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.lang === lang));
    updateAlt();

    // Preserve the current chapter if the visitor switches mid-demo.
    const time = video.ended ? 0 : video.currentTime;
    const resume = !video.paused;
    if (pendingSeek) video.removeEventListener('loadedmetadata', pendingSeek);
    video.src = english ? 'media/demo-en.mp4' : koreanVideo;
    pendingSeek = () => {
      if (time) video.currentTime = time;
      if (resume) video.play().catch(() => { play.hidden = false; });
    };
    video.addEventListener('loadedmetadata', pendingSeek, {once: true});
  }
  if (clicked) {
    const current = new URL(location.href);
    current.searchParams.set('lang', lang);
    history.replaceState(null, '', current);
  }
  try { localStorage.setItem(key, lang); } catch { /* Storage may be disabled. */ }
}
for (const button of buttons) button.onclick = () => setLanguage(button.lang, true);
let preferred = url.searchParams.get('lang');
if (!['en','ko'].includes(preferred)) {
  try { preferred = localStorage.getItem(key); } catch { /* Default to Korean. */ }
}
setLanguage(preferred === 'en' ? 'en' : 'ko');
