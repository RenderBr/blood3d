export function bindEngines(change, fail) {
  const buttons = [...document.querySelectorAll('[data-engine]')]
  function select(engine) {
    document.body.dataset.engine = engine
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.engine === engine))
      button.disabled = false
    }
  }
  select('blood')
  for (const button of buttons) button.onclick = async () => {
    const engine = button.dataset.engine
    if (document.body.dataset.engine === engine) return
    for (const item of buttons) item.disabled = true
    try {
      const three = engine === 'three' ? await import('./three-view.js') : null
      change(three)
      select(engine)
    } catch (error) {
      select(document.body.dataset.engine)
      fail(error)
    }
  }
}
