(() => {
  const $ = (s) => document.querySelector(s);
  let token = '';
  const getToken = () => fetch('/api/contact/token').then((r) => r.json()).then((j) => (token = j.token)).catch(() => {});
  getToken();
  $('#copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('#mail').textContent);
      $('#copy').textContent = 'Copiado';
    } catch (e) {
      $('#copy').textContent = 'Cópialo a mano';
    }
    setTimeout(() => ($('#copy').textContent = 'Copiar'), 2000);
  };
  $('#cmessage').addEventListener('input', () => ($('#count').textContent = $('#cmessage').value.length + ' / 1500'));
  const show = (ok, text) => {
    const el = $('#cres');
    el.textContent = text;
    el.className = 'cmsg ' + (ok ? 'ok' : 'err');
  };
  $('#cf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = $('#cmessage').value.trim();
    if (message.length < 10) return show(false, 'Escribe un mensaje de al menos 10 caracteres.');
    const btn = $('#send');
    btn.disabled = true;
    try {
      const r = await fetch('/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: $('#cname').value, email: $('#cemail').value, message, website: $('#website').value, token }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        show(true, '¡Gracias! Recibimos tu mensaje.');
        $('#cf').reset();
        $('#count').textContent = '0 / 1500';
        getToken();
      } else show(false, j.error || 'No se pudo enviar. Inténtalo más tarde o escríbenos por correo.');
    } catch (err) {
      show(false, 'No se pudo enviar. Revisa tu conexión o escríbenos por correo.');
    }
    btn.disabled = false;
  });
})();
