// hCaptcha for the anonymous sign-in (Supabase Auth checks the token). Only needed the first time a
// browser goes online: the session is kept afterwards. The widget is invisible; hCaptcha shows a
// puzzle only when it is unsure. Its script is loaded only at that moment, from js.hcaptcha.com.
// hCaptcha runs on Cloudflare: an exception to the project's no-Cloudflare rule, chosen 2026-12-25.
import { HCAPTCHA_SITEKEY } from './config.js';

export const captchaOn = !!HCAPTCHA_SITEKEY;
let loading = null;

function loadScript() {
  if (window.hcaptcha) return Promise.resolve(window.hcaptcha);
  if (loading) return loading;
  loading = new Promise((res, rej) => {
    const s = document.createElement('script');
    // hCaptcha calls onload when its API is ready (the script's own load event comes too early)
    window.__hkHcaptchaReady = () => res(window.hcaptcha);
    s.src = 'https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off&hl=sv&onload=__hkHcaptchaReady';
    s.async = true;
    s.onerror = () => { loading = null; rej(new Error('hcaptcha')); };
    document.head.appendChild(s);
  });
  return loading;
}

/** Returns a fresh captcha token (shows a puzzle if hCaptcha wants one). */
export async function captchaToken() {
  const hc = await loadScript();
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:100';
  document.body.appendChild(box);
  try {
    const id = hc.render(box, { sitekey: HCAPTCHA_SITEKEY, size: 'invisible' });
    const { response } = await hc.execute(id, { async: true });
    return response;
  } finally {
    setTimeout(() => box.remove(), 500);
  }
}
