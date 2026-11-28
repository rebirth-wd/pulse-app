// Shared mockup behaviour for the three design proposals.
// Sample data is fictional. Not production code.
window.PULSE_LEADS = [
  { id: 'L-1042', name: 'Priya Raman', suburb: 'Bulimba', job: 'Kitchen', budget: '$60–90k', value: 72000, time: 'In 1–3 months', status: 'new', age: 14, source: 'Google · "kitchen renovation bulimba"', pages: 6 },
  { id: 'L-1041', name: 'Tom & Jess Hadley', suburb: 'Paddington', job: 'Kitchen + bathroom', budget: '$90k+', value: 115000, time: 'In 3–6 months', status: 'new', age: 52, source: 'Instagram ad · Queenslander kitchens', pages: 11 },
  { id: 'L-1039', name: 'Marcus Oyelaran', suburb: 'New Farm', job: 'Ensuite', budget: '$25–40k', value: 34000, time: 'ASAP', status: 'new', age: 1570, source: 'Direct · business card', pages: 3 },
  { id: 'L-1037', name: 'Helen Kwok', suburb: 'Ascot', job: 'Bathroom', budget: '$40–60k', value: 48000, time: 'In 1–3 months', status: 'contacted', age: 1900, source: 'Google Maps · reviews', pages: 8 },
  { id: 'L-1035', name: 'Daniel Ferreira', suburb: 'Bardon', job: 'Laundry + powder room', budget: '$25–40k', value: 29000, time: 'Just planning', status: 'contacted', age: 3100, source: 'Referral · Houzz', pages: 4 },
  { id: 'L-1031', name: 'Sophie Laurent', suburb: 'Hamilton', job: 'Kitchen', budget: '$60–90k', value: 81000, time: 'In 3–6 months', status: 'quoted', age: 5800, source: 'Google · "premium kitchens brisbane"', pages: 9 },
  { id: 'L-1028', name: 'Aaron & Mei Tan', suburb: 'Graceville', job: 'Bathroom ×2', budget: '$60–90k', value: 66000, time: 'In 1–3 months', status: 'won', age: 9400, source: 'Facebook · local group', pages: 7 },
];
window.PULSE_STATUS = { new: 'New', contacted: 'Contacted', quoted: 'Quoted', won: 'Won' };

window.pulseAge = (m) => (m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`);
window.pulseOverdue = (l) => l.status === 'new' && l.age >= 1440; // 24 h without contact
window.pulseMoney = (n) => '$' + n.toLocaleString('en-AU');

// Keyboard-driven lead list: J/K move, Enter open, C contacted, Q quoted, / search.
// opts: { listEl, render(lead, selected) -> html, onSelect(lead), filter(lead) -> bool, searchEl }
window.pulseList = function (opts) {
  let leads = window.PULSE_LEADS.map((l) => ({ ...l }));
  let idx = 0;
  const visible = () => leads.filter((l) => (opts.filter ? opts.filter(l) : true));
  const draw = () => {
    const v = visible();
    if (idx >= v.length) idx = Math.max(0, v.length - 1);
    opts.listEl.innerHTML = v.length
      ? v.map((l, i) => opts.render(l, i === idx)).join('')
      : (opts.empty || '<p class="empty">No leads match.</p>');
    opts.listEl.querySelectorAll('[data-id]').forEach((row, i) => {
      row.addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]');
        idx = i;
        if (act) setStatus(act.dataset.act);
        else draw();
      });
    });
    if (v[idx] && opts.onSelect) opts.onSelect(v[idx]);
  };
  const setStatus = (s) => {
    const l = visible()[idx];
    if (!l) return;
    l.status = s;
    if (opts.toast) opts.toast(`${l.name} marked ${window.PULSE_STATUS[s].toLowerCase()}`);
    draw();
  };
  const root = opts.scope || document;
  root.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    const v = visible();
    const k = e.key.toLowerCase();
    if (k === 'j' || e.key === 'ArrowDown') { idx = Math.min(v.length - 1, idx + 1); draw(); e.preventDefault(); }
    else if (k === 'k' || e.key === 'ArrowUp') { idx = Math.max(0, idx - 1); draw(); e.preventDefault(); }
    else if (k === 'c') setStatus('contacted');
    else if (k === 'q') setStatus('quoted');
    else if (k === 'w') setStatus('won');
    else if (e.key === '/' && opts.searchEl) { opts.searchEl.focus(); e.preventDefault(); }
    else if (e.key === 'Enter' && opts.onOpen && v[idx]) opts.onOpen(v[idx]);
  });
  draw();
  return { redraw: draw, all: () => leads };
};

// Tiny toast helper with an aria-live region.
window.pulseToaster = function (el) {
  let t;
  return (msg) => { el.textContent = msg; el.hidden = false; clearTimeout(t); t = setTimeout(() => (el.hidden = true), 2200); };
};
