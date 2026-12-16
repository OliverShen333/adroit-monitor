// Tiny keyed DOM morph shared by the Orca panel and the web page: patches the live DOM to match new markup in place,
// so bars animate their width and only values that changed flash.
const st = { painted: false }
export const setPainted = (b) => { st.painted = b }
function flash(el) { if (!st.painted || !el || el.closest('[data-nf]')) return; el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash') }
function syncAttrs(from, to) {
  for (const a of [...from.attributes]) if (!to.hasAttribute(a.name) && !(from.tagName === 'DETAILS' && a.name === 'open')) from.removeAttribute(a.name)
  for (const a of [...to.attributes]) {
    if (a.name === 'class' && from.classList.contains('flash')) { const keep = from.classList.contains('flash'); from.setAttribute('class', a.value + (keep && !/\bflash\b/.test(a.value) ? ' flash' : '')); continue }
    if (from.getAttribute(a.name) !== a.value) from.setAttribute(a.name, a.value)
  }
}
function same(a, b) { return a.nodeType === b.nodeType && (a.nodeType !== 1 || (a.tagName === b.tagName && (a.dataset.k ?? '') === (b.dataset.k ?? ''))) }
function morphChildren(from, to) {
  const keyed = new Map(), loose = []
  for (const c of [...from.childNodes]) { const k = c.nodeType === 1 ? c.dataset.k : null; if (k) keyed.set(k, c); else loose.push(c) }
  let li = 0
  const result = []
  for (const n of [...to.childNodes]) {
    const k = n.nodeType === 1 ? n.dataset.k : null
    let cur = null
    if (k) { cur = keyed.get(k); if (cur) keyed.delete(k) } else {
      while (li < loose.length && !same(loose[li], n)) li++
      cur = li < loose.length ? loose[li++] : null
    }
    if (cur && same(cur, n)) { morph(cur, n); result.push(cur) } else result.push(n)
  }
  const keep = new Set(result)
  for (const c of [...from.childNodes]) if (!keep.has(c)) from.removeChild(c)
  result.forEach((n, i) => { if (from.childNodes[i] !== n) from.insertBefore(n, from.childNodes[i] ?? null) })
}
function morph(from, to) {
  if (from.nodeType === 3) { if (from.nodeValue !== to.nodeValue) { from.nodeValue = to.nodeValue; const p = from.parentElement; if (p && p.hasAttribute('data-t')) flash(p) } return }
  if (from.nodeType !== 1) return
  if (from.tagName === 'INPUT') { if (to.getAttribute('placeholder') !== from.getAttribute('placeholder')) from.setAttribute('placeholder', to.getAttribute('placeholder') ?? ''); if (from.type === 'checkbox') from.checked = to.hasAttribute('checked'); return }
  syncAttrs(from, to)
  morphChildren(from, to)
}


export function patch(root, html) {
  const t = document.createElement('template')
  t.innerHTML = html
  morphChildren(root, t.content)
}
