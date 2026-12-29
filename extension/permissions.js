'use strict';

const allowBtn = document.getElementById('allow');
const denyBtn = document.getElementById('deny');
const originsEl = document.getElementById('origins');
let req = { origins: [], purpose: 'styles' };

chrome.storage.session.get('plHostGrant').then(({ plHostGrant }) => {
  if (!plHostGrant || !Array.isArray(plHostGrant.origins) || !plHostGrant.origins.length) {
    window.close();
    return;
  }
  req = plHostGrant;
  if (req.purpose === 'images') {
    document.getElementById('title').textContent = 'Read cross-origin images';
    document.getElementById('lead').textContent =
      'These images are hosted on another origin that blocks canvas reads. Allow PixelLens to read images from:';
  } else {
    document.getElementById('title').textContent = 'Read cross-origin stylesheets';
  }
  req.origins.forEach(origin => {
    const li = document.createElement('li');
    li.textContent = origin.replace(/^https?:\/\//, '');
    originsEl.appendChild(li);
  });
});

allowBtn.addEventListener('click', () => {
  allowBtn.disabled = true;
  denyBtn.disabled = true;
  chrome.permissions
    .request({ origins: req.origins.map(o => `${o}/*`) })
    .then(granted => {
      if (granted) {
        return chrome.runtime.sendMessage({ type: 'PL_HOSTS_GRANTED' }).catch(() => {});
      }
      return null;
    })
    .finally(() => window.close());
});

denyBtn.addEventListener('click', () => window.close());
