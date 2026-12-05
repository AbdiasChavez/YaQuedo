(() => {
  const ARROW = (d) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  function setup(bar) {
    if (bar.dataset.scrollReady) return;
    bar.dataset.scrollReady = '1';
    const box = document.createElement('div');
    box.className = 'tscroll';
    bar.parentNode.insertBefore(box, bar);
    box.append(bar);
    const mk = (dir) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tscroll-btn ' + dir;
      b.setAttribute('aria-label', dir === 'left' ? 'Ver pestañas anteriores' : 'Ver más pestañas');
      b.innerHTML = ARROW(dir === 'left' ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6');
      b.addEventListener('click', () => bar.scrollBy({ left: (dir === 'left' ? -1 : 1) * bar.clientWidth * 0.7, behavior: 'smooth' }));
      box.append(b);
      return b;
    };
    const left = mk('left');
    const right = mk('right');
    const update = () => {
      const max = bar.scrollWidth - bar.clientWidth;
      box.classList.toggle('can-left', bar.scrollLeft > 4);
      box.classList.toggle('can-right', bar.scrollLeft < max - 4);
      left.tabIndex = bar.scrollLeft > 4 ? 0 : -1;
      right.tabIndex = bar.scrollLeft < max - 4 ? 0 : -1;
    };
    bar.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    bar.addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (t) t.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    });
    if ('ResizeObserver' in window) new ResizeObserver(update).observe(bar);
    update();
    setTimeout(update, 300);
  }
  const scan = () => document.querySelectorAll('[data-scrolltabs]').forEach(setup);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan);
  else scan();
})();
