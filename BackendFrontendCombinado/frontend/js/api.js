async function apiFetch(url, opciones = {}) {
  const res = await fetch(url, opciones);
  if (res.status === 401) {
    localStorage.removeItem('jwtToken');
    localStorage.removeItem('usuarioActivo');
    alert('Tu sesión expiró. Inicia sesión nuevamente.');
    window.location.href = 'login.html';
    throw new Error('Sesión expirada');
  }
  return res;
}