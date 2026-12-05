(() => {
  let open = null;
  const close = () => {
    if (!open) return;
    open.list.hidden = true;
    open.btn.setAttribute('aria-expanded', 'false');
    open = null;
  };
  function sync(w) {
    const opt = w.sel.options[w.sel.selectedIndex];
    w.label.textContent = opt ? opt.textContent : '';
    [...w.list.children].forEach((li, i) => li.setAttribute('aria-selected', i === w.sel.selectedIndex ? 'true' : 'false'));
  }
  function choose(w, i) {
    if (w.sel.selectedIndex !== i) {
      w.sel.selectedIndex = i;
      w.sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    sync(w);
    close();
    w.btn.focus();
  }
  function enhance(sel) {
    if (sel.dataset.nice) return;
    sel.dataset.nice = '1';
    const box = document.createElement('div');
    box.className = 'nsel';
    if (sel.style.maxWidth) box.style.maxWidth = sel.style.maxWidth;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nsel-btn';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    const lbl = sel.id && document.querySelector(`label[for="${sel.id}"]`);
    const label = document.createElement('span');
    btn.append(label);
    btn.insertAdjacentHTML('beforeend', '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>');
    const list = document.createElement('ul');
    list.className = 'nsel-list';
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    const w = { sel, btn, list, label };
    [...sel.options].forEach((o, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.textContent = o.textContent;
      li.addEventListener('click', () => choose(w, i));
      list.append(li);
    });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (open && open.list === list) return close();
      close();
      list.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      open = w;
      const cur = list.children[sel.selectedIndex];
      if (cur) cur.scrollIntoView({ block: 'nearest' });
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = Math.min(sel.options.length - 1, Math.max(0, sel.selectedIndex + (e.key === 'ArrowDown' ? 1 : -1)));
        choose(w, n);
      }
    });
    if (lbl) btn.setAttribute('aria-label', lbl.textContent);
    sel.classList.add('sr');
    sel.tabIndex = -1;
    sel.setAttribute('aria-hidden', 'true');
    sel.after(box);
    box.append(btn, list);
    sel.addEventListener('change', () => sync(w));
    sync(w);
  }
  document.addEventListener('click', (e) => { if (open && !open.list.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const scan = () => document.querySelectorAll('select:not([data-nice])').forEach(enhance);
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  scan();
})();
