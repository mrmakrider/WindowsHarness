/**
 * widgetRegistry.js — Reusable <agent-widget> host registry (Phase 5 · T5.9).
 *
 * Stores embeddable widget definitions (saved prompts, live dashboards, skills)
 * so a gallery can browse/install them and the host can render by id.
 */

export function createWidgetRegistry() {
  const widgets = new Map();

  return {
    register(def) {
      if (!def || typeof def.id !== 'string' || !def.id) {
        throw new TypeError('widget requires a string id');
      }
      if (!def.name) throw new TypeError('widget requires a name');
      widgets.set(def.id, {
        version: def.version || '0.0.1',
        tags: Array.isArray(def.tags) ? def.tags : [],
        render: def.render || null,
        ...def,
      });
      return def.id;
    },
    unregister(id) {
      return widgets.delete(id);
    },
    get(id) {
      return widgets.get(id) || null;
    },
    list() {
      return Array.from(widgets.values());
    },
    search(tag) {
      if (!tag) return this.list();
      const t = String(tag).toLowerCase();
      return this.list().filter(
        w => w.tags.some(x => String(x).toLowerCase().includes(t)) || w.name.toLowerCase().includes(t),
      );
    },
    count() {
      return widgets.size;
    },
  };
}
