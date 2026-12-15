// Piccoli strumenti condivisi dalle schermate.
export const $ = (s) => document.querySelector(s);
export const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const CARD = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ovest', 'ovest', 'nord-ovest'];
export const cardinal = (a) => CARD[Math.round(a / 45) % 8];
export const num = (n) => Math.round(n).toLocaleString('it-IT');
export const metres = (p) => (p.ele > 0 ? `${num(p.ele)} m` : p.h > 0 ? `${num(p.h)} m` : '');

let toastT;
export function toast(msg, ms = 2800) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms);
}
export function progress(p) {
  const el = $('#progress');
  el.classList.toggle('on', p != null);
  if (p != null) el.firstElementChild.style.width = `${Math.round(p * 100)}%`;
}
