(() => {
  const caps = ['Empieza el live', 'Ana comenta QUIERO 2 #1', 'Otros siguen comentando', 'El bot le aparta y le responde por Messenger', 'Toca Pagar y el cobro llega a su banco', 'Pagó en su banco y pey lo confirmó', 'Pagó en su banco y pey lo confirmó'];
  const phone = document.querySelector('.phone');
  const dots = [...document.querySelectorAll('.dots button')];
  let step = 0;
  let demoTimer;

  function showDemo() {
    phone.querySelectorAll('[data-from]').forEach((el) => (el.hidden = step < +el.dataset.from));
    phone.querySelectorAll('[data-only]').forEach((el) => (el.hidden = step !== +el.dataset.only));
    const active = step >= 5 ? 3 : step === 4 ? 2 : step === 3 ? 1 : 0;
    dots.forEach((d, i) => d.classList.toggle('on', i === active));
    document.getElementById('caption').textContent = caps[step];
  }
  function runDemo() {
    clearInterval(demoTimer);
    demoTimer = setInterval(() => {
      step = (step + 1) % 7;
      showDemo();
    }, 1600);
  }
  dots.forEach((d) => d.addEventListener('click', () => {
    step = +d.dataset.go;
    showDemo();
    runDemo();
  }));
  showDemo();
  runDemo();

  const steps = [...document.querySelectorAll('.step')];
  const panels = [...document.querySelectorAll('.panel')];
  let current = 0;
  let stepTimer;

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
  function runSteps() {
    clearInterval(stepTimer);
    stepTimer = setInterval(() => showStep((current + 1) % steps.length), 5000);
  }
  steps.forEach((s, k) => s.addEventListener('click', () => {
    showStep(k);
    runSteps();
  }));
  showStep(0);
  runSteps();
})();
