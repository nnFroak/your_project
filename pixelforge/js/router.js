/**
 * router.js — минимальный маршрутизатор SPA на основе location.hash.
 *
 * Страница не перезагружается: при смене адреса (#/editor, #/gallery, #/admin, #/help, #/about)
 * просто показывается нужный раздел <section data-view="...">, остальные
 * скрываются. Состояние редактора (слои, история) при этом сохраняется.
 */
const ROUTES = ['editor', 'gallery', 'admin', 'help', 'about'];

/** onRoute(route) может вернуть другой маршрут — тогда выполнится переход (например, для закрытых разделов). */
export function initRouter(onRoute) {
  const views = document.querySelectorAll('[data-view]');
  const links = document.querySelectorAll('[data-route]');

  function apply() {
    const name = location.hash.replace(/^#\//, '');
    const route = ROUTES.includes(name) ? name : 'editor';
    views.forEach((v) => {
      v.hidden = v.dataset.view !== route;
    });
    links.forEach((a) => {
      if (a.dataset.route === route) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    document.title = {
      editor: 'PixelForge — редактор',
      gallery: 'PixelForge — работы',
      admin: 'PixelForge — администрирование',
      help: 'PixelForge — справка',
      about: 'PixelForge — о проекте',
    }[route];
    const redirect = onRoute ? onRoute(route) : null;
    if (redirect && redirect !== route) location.hash = `#/${redirect}`;
  }

  window.addEventListener('hashchange', apply);
  apply();
}
