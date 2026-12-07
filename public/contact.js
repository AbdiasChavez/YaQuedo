(() => {
  const btn = document.getElementById('copy');
  btn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(document.getElementById('mail').textContent);
      btn.textContent = 'Copiado';
    } catch (e) {
      btn.textContent = 'Cópialo a mano';
    }
    setTimeout(() => (btn.textContent = 'Copiar correo'), 2000);
  };
})();
