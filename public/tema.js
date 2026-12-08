// Aplica el tema guardado antes de pintar para evitar un destello.
// (Archivo aparte, y no dentro de index.html, para que la política de seguridad no tenga que permitir scripts en línea.)
try {
  var t = localStorage.getItem('lector-pdf:theme');
  if (!t) t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
} catch (e) {}
