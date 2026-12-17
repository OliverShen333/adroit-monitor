// The Reef tab's markup: a host element for the canvas (reef.js owns what is inside it, morph.js leaves it alone via data-keep), a caption,
// and my jobs as buttons so the keyboard can reach every koi and egg.
import { reefModel, captionOf } from './reef-model.js'
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

export function reefView(v, ui, now) {
  const m = reefModel(v, now), cap = captionOf(m)
  const chip = (id, name, kind, extra) => `<button type="button" class="rchip ${kind}" data-reef-pick="${esc(id)}" title="${esc(`${kind === 'egg' ? 'Waiting' : 'Running'}: ${name}`)}"><i aria-hidden="true"></i><span translate="no">${esc(name || id)}</span>${extra ? `<small>${esc(extra)}</small>` : ''}</button>`
  const mine = [...m.koi.map((k) => chip(k.id, k.name, 'koi', `${k.cores}c${k.gpus ? ` ${k.gpus}g` : ''}`)), ...m.eggs.map((e) => chip(e.id, e.name, 'egg', `${e.cores}c${e.gpus ? ` ${e.gpus}g` : ''}`))]
  return `<div class="reefv" data-k="reefv"><div class="reef ${ui.web ? 'web' : ''}" data-k="reefhost" data-reef data-keep role="group" aria-label="${esc('Cluster as a fish tank. ' + cap)}"></div>
<p class="note reef-cap" data-k="reefcap">${esc(cap)}</p>
${mine.length ? `<div class="reef-jobs" data-k="reefjobs" role="group" aria-label="Your jobs in the tank, press one to find it">${mine.join('')}</div>` : ''}</div>`
}
