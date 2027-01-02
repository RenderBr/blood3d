// The script lives at the site root on both localhost and project Pages.
{
  const root = new URL('.', document.currentScript.src).pathname
  const path = name => root + name + (name && root.length > 1 ? '/' : '')
  window.bloodSite = { path }
  const header = document.querySelector('.site')
  const page = header.dataset.page.replace(/^\//,'')
  const compare = new URLSearchParams(location.search).has('compare')
  const selected = page === 'benchmarks' ? 1 : compare ? 2 : 0
  const links = [[root,'Demos'],[path('benchmarks'),'Benchmarks'],[root+'?compare=gltf','Comparisons']]
  header.insertAdjacentHTML('afterbegin', `
    <a href="${root}" class="brand">
      <svg width="31" height="28" viewBox="0 0 33 30" aria-hidden="true">
        <path fill="#9185ff" d="M9 4H33L21 28Z"/><path fill="#ff754d" d="M0 26L12 2L24 26Z"/>
      </svg>blood3d
    </a>
    <nav aria-label="Main">${links.map(([href,title],i) =>
      `<a href="${href}"${i === selected ? ' aria-current="page"' : ''}>${title}</a>`
    ).join('')}</nav>`)
  if (page === 'benchmarks' || page === 'demos') {
    header.insertAdjacentHTML('beforeend', `<a class="github" href="https://github.com/RenderBr/blood3d">
      <svg width="18" height="18" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1A11 11 0 0 0 8.5 22.45c.55.1.75-.24.75-.53v-2.05c-3.06.67-3.7-1.3-3.7-1.3-.5-1.27-1.22-1.61-1.22-1.61-1-.68.08-.67.08-.67 1.1.08 1.69 1.14 1.69 1.14.98 1.68 2.57 1.2 3.2.92.1-.71.39-1.19.7-1.47-2.45-.28-5.02-1.22-5.02-5.44 0-1.2.43-2.19 1.13-2.96-.11-.28-.49-1.4.11-2.92 0 0 .93-.3 3.03 1.13a10.46 10.46 0 0 1 5.5 0c2.1-1.43 3.03-1.13 3.03-1.13.6 1.52.22 2.64.11 2.92.7.77 1.13 1.76 1.13 2.96 0 4.23-2.58 5.16-5.03 5.43.4.35.75 1.01.75 2.04v3.01c0 .29.2.64.76.53A11 11 0 0 0 12 1Z"/></svg>GitHub ↗</a>`)
  } else header.insertAdjacentHTML('beforeend', `
    <div class="engines" role="group" aria-label="Renderer">
      <button data-engine="blood" aria-pressed="true" disabled>blood-web3d</button>
      <button data-engine="three" aria-pressed="false" disabled>Three.js</button>
    </div>`)
}
