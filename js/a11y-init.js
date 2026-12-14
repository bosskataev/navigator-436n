// Версия для слабовидящих включается до отрисовки страницы, чтобы не было мигания.
try {
  if (window.localStorage.getItem('nav436-a11y') === '1') document.documentElement.classList.add('a11y');
} catch (e) { /* хранилище недоступно — обычная версия */ }
