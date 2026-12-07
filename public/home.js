(() => {
  const menuBtn = document.getElementById('menuBtn');
  const nav = document.getElementById('mainNav');
  const setMenu = (open) => {
    nav.classList.toggle('open', open);
    menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    menuBtn.setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú');
  };
  menuBtn.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
  nav.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });

  const steps = [...document.querySelectorAll('.step')];
  const panels = [...document.querySelectorAll('.panel')];
  let current = 0;
  let timer;

  const cases = [...document.querySelectorAll('.case')];
  const caseBtns = [...document.querySelectorAll('.cases button')];
  const caseNames = ['LIVE', 'REEL', 'PUBLICACIÓN'];
  let caseIdx = 0;
  let caseTimer;
  function showCase(k) {
    caseIdx = k;
    cases.forEach((c, j) => {
      c.hidden = j !== k;
      c.classList.remove('yq-show');
      if (j === k) { void c.offsetWidth; c.classList.add('yq-show'); c.querySelectorAll('.yq-in').forEach((e) => { e.style.animation = 'none'; void e.offsetWidth; e.style.animation = ''; }); }
    });
    caseBtns.forEach((b, j) => b.classList.toggle('on', j === k));
    if (current === 0) document.getElementById('where').textContent = 'FACEBOOK · ' + caseNames[k];
  }
  function cycleCases(on) {
    clearInterval(caseTimer);
    if (!on || !cases.length) return;
    caseTimer = setInterval(() => showCase((caseIdx + 1) % cases.length), 4500);
  }
  caseBtns.forEach((b, j) => b.addEventListener('click', () => { showCase(j); clearTimeout(timer); clearInterval(caseTimer); }));

  function showStep(i) {
    current = i;
    steps.forEach((s, k) => {
      s.classList.remove('on');
      if (k === i) {
        void s.offsetWidth;
        s.classList.add('on');
      }
      s.setAttribute('aria-pressed', k === i ? 'true' : 'false');
    });
    panels.forEach((p, k) => (p.hidden = k !== i));
    const st = steps[i];
    document.getElementById('stepNum').textContent = 'PASO ' + (i + 1) + ' DE ' + steps.length;
    document.getElementById('stepTitle').textContent = st.querySelector('.t b').textContent;
    document.getElementById('stepText').textContent = st.querySelector('.t small').textContent;
    document.getElementById('where').textContent = panels[i].dataset.where;
    if (i === 0) { showCase(0); cycleCases(inView && !document.hidden); } else cycleCases(false);
  }
  const grid = document.querySelector('.how-grid');
  let inView = false;
  function run() {
    clearTimeout(timer);
    if (!inView || document.hidden) { cycleCases(false); return; }
    if (current === 0) cycleCases(true);
    const next = () => {
      timer = setTimeout(() => {
        showStep((current + 1) % steps.length);
        next();
      }, +(steps[current].dataset.dur || 6000));
    };
    next();
  }
  function setActive(v) {
    if (v === inView) return;
    inView = v;
    grid.classList.toggle('paused', !v);
    if (v) showStep(current);
    run();
  }
  steps.forEach((s, k) => s.setAttribute('aria-label', 'Paso ' + (k + 1) + ': ' + s.querySelector('.t b').textContent));
  steps.forEach((s, k) => s.addEventListener('click', () => {
    showStep(k);
    run();
  }));
  grid.classList.add('paused');
  showStep(0);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((es) => es.forEach((e) => setActive(e.isIntersecting)), { threshold: 0.4 }).observe(grid);
  } else setActive(true);
  document.addEventListener('visibilitychange', () => {
    grid.classList.toggle('paused', document.hidden || !inView);
    if (!document.hidden && inView) showStep(current);
    run();
  });

  const dlg = document.getElementById('featDlg');
  const body = document.getElementById('featBody');
  const feats = [...document.querySelectorAll('.feat')];
  let lastFeat = null;
  feats.forEach((f) => f.addEventListener('click', () => {
    feats.forEach((x) => x.classList.toggle('on', x === f));
    body.replaceChildren(document.getElementById('feat-' + f.dataset.f).content.cloneNode(true));
    const h = body.querySelector('h3');
    if (h) h.id = 'featTitle';
    lastFeat = f;
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
  }));
  const closeDlg = () => (typeof dlg.close === 'function' ? dlg.close() : dlg.removeAttribute('open'));
  document.getElementById('featClose').addEventListener('click', closeDlg);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDlg(); });
  dlg.addEventListener('close', () => lastFeat && lastFeat.focus());

  const ans = document.getElementById('faqAns');
  const qs = [...document.querySelectorAll('.faqs details')];
  const wide = window.matchMedia('(min-width: 861px)');
  const pick = (d, anim) => {
    qs.forEach((x) => x.classList.toggle('cur', x === d));
    ans.querySelector('h3').textContent = d.querySelector('summary').textContent;
    ans.querySelector('p').textContent = d.querySelector('p').textContent;
    if (anim) { ans.classList.remove('swap'); void ans.offsetWidth; ans.classList.add('swap'); }
  };
  if (ans && qs.length) {
    qs.forEach((d) => d.querySelector('summary').addEventListener('click', (e) => {
      if (!wide.matches) return;
      e.preventDefault();
      if (!d.classList.contains('cur')) pick(d, true);
    }));
    pick(qs[0], false);
    if ('IntersectionObserver' in window) {
      const seen = new IntersectionObserver((es) => {
        if (es.some((e) => e.isIntersecting)) { seen.disconnect(); pick(qs.find((x) => x.classList.contains('cur')), true); }
      }, { threshold: 0.4 });
      seen.observe(ans);
    }
  }

  const items = document.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window)) return items.forEach((el) => el.classList.add('seen'));
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) {
      e.target.classList.add('seen');
      io.unobserve(e.target);
    }
  }), { threshold: 0.12 });
  items.forEach((el) => io.observe(el));

  const btabs = [...document.querySelectorAll('.btabs button')];
  const bpanes = [...document.querySelectorAll('.bpane')];
  btabs.forEach((b) => b.addEventListener('click', () => {
    btabs.forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-selected', on); });
    bpanes.forEach((p) => p.classList.toggle('on', p.dataset.b === b.dataset.b));
  }));
})();
