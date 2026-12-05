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
    document.getElementById('where').textContent = panels[i].dataset.where;
  }
  function run() {
    clearInterval(timer);
    timer = setInterval(() => showStep((current + 1) % steps.length), 5000);
  }
  steps.forEach((s, k) => s.addEventListener('click', () => {
    showStep(k);
    run();
  }));
  showStep(0);
  run();

  const items = document.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window)) return items.forEach((el) => el.classList.add('seen'));
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) {
      e.target.classList.add('seen');
      io.unobserve(e.target);
    }
  }), { threshold: 0.12 });
  items.forEach((el) => io.observe(el));
})();
