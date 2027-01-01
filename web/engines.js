export function preferredEngine() {
  const query = new URLSearchParams(location.search)
  if (query.has('capture') || query.has('benchmark')) return 'blood'
  if (query.has('engine')) return query.get('engine') === 'three' ? 'three' : 'blood'
  try { return sessionStorage.getItem('blood-web3d.engine') || 'blood' }
  catch { return 'blood' }
}

export function selectEngine(engine) {
  document.body.dataset.engine = engine
  try { sessionStorage.setItem('blood-web3d.engine', engine) } catch {}
  for (const button of document.querySelectorAll('button[data-engine]')) {
    button.setAttribute('aria-pressed', String(button.dataset.engine === engine))
    button.disabled = false
  }
}

export function bindEngines(change, fail) {
  const buttons = [...document.querySelectorAll('button[data-engine]')]
  const preferred = preferredEngine()
  selectEngine('blood')
  for (const button of buttons) button.onclick = async () => {
    const engine = button.dataset.engine
    if (document.body.dataset.engine === engine) return
    for (const item of buttons) item.disabled = true
    try {
      const three = engine === 'three' ? await import('./three-view.js') : null
      change(three)
      selectEngine(engine)
    } catch (error) {
      selectEngine(document.body.dataset.engine)
      fail(error)
    }
  }
  if (preferred === 'three') buttons.find(button => button.dataset.engine === preferred).click()
}
