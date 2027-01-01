// Insert the shared header before the viewer modules bind the renderer controls.
{
  const header = document.querySelector('.site')
  const pages = [
    ['/blood-web3d/', 'Scene viewer'], ['/blood-web3d/street/', 'Golden Hour'], ['/blood-web3d/depth/', 'Depth test'], ['/blood-web3d/benchmarks/', 'Benchmarks']
  ]
  header.insertAdjacentHTML('afterbegin', `
    <a href="/blood-web3d/" class="brand">
      <svg width="30" height="27" viewBox="0 0 33 30" aria-hidden="true">
        <path fill="#8982ff" d="M9 4H33L21 28Z"/><path fill="#ff754d" d="M0 26L12 2L24 26Z"/>
      </svg>blood-web3d
    </a>
    <nav aria-label="Demos">${pages.map(([path,title]) =>
      `<a href="${path}"${header.dataset.page === path ? ' aria-current="page"' : ''}>${title}</a>`
    ).join('')}</nav>`)
  if (header.dataset.page !== '/blood-web3d/benchmarks/') header.insertAdjacentHTML('beforeend', `
    <div class="engines" role="group" aria-label="Renderer">
      <button data-engine="blood" aria-pressed="true" disabled>blood-web3d</button>
      <button data-engine="three" aria-pressed="false" disabled>Three.js</button>
    </div>`)
}
