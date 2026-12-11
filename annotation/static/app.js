import { createViewport } from './viewport.js';

const byId = id => document.getElementById(id);
const gallery = byId('gallery');
let labels = [];
let active = 0;
const brush = byId('brush');
const submit = byId('submit');
const status = byId('status');
let tasks, viewport, data;
let index = null;
let record = null;
let busy = true;
let dirty = false;

const endpoint = (i = index) => `/api/tasks/${encodeURIComponent(tasks[i].image)}`;

async function api(url, body) {
  const response = await fetch(url, body === undefined ? {cache: 'no-store'} : {
    method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || `Request failed (${response.status}).`);
  }
  return response.json();
}

function reflectControls() {
  byId('upload').disabled = busy || !viewport;
  for (const button of gallery.children) button.disabled = busy;
  for (const control of document.querySelectorAll('.labels button, .labels input')) {
    control.disabled = busy || index === null;
  }
  submit.disabled = busy || index === null;
  for (const id of ['clear', 'reset', 'draw', 'erase', 'orbit', 'brush']) {
    byId(id).disabled = busy || index === null;
  }
  viewport?.setEnabled(!busy && index !== null);
}

function setBusy(value) {
  busy = value;
  reflectControls();
}

function updateSelection(count) {
  byId('count').textContent = `${count.toLocaleString()} selected`;
  dirty = true;
  status.textContent = 'Unsaved changes';

}

function canLeave() {
  return !dirty || window.confirm('Discard the unsaved changes to this mask?');
}

function renderGallery() {
  gallery.replaceChildren(...tasks.map((task, i) => {
    const button = document.createElement('button');
    const thumbnail = document.createElement('img');
    thumbnail.src = endpoint(i) + '/image';
    thumbnail.loading = 'lazy';
    thumbnail.alt = '';
    const name = document.createElement('span');
    name.textContent = task.image;
    const state = document.createElement('small');
    state.textContent = task.complete ? 'Completed' : 'Not completed';
    button.append(thumbnail, name, state);
    button.setAttribute('aria-pressed', i === index);
    button.disabled = busy;
    button.onclick = () => { if (!busy && i !== index) openImage(i); };
    return button;
  }));
}

function renderPalette() {
  const names = ['Contact', ...labels];
  const colors = names.map((_, i) => i ? `hsl(${((i - 1) * 137 + 28) % 360},85%,61%)` : '#36dfad');
  viewport.setPalette(colors, active);
  byId('palette').replaceChildren(...names.map((name, i) => {
    const button = document.createElement('button');
    button.textContent = name;
    button.style.setProperty('--swatch', colors[i]);
    button.setAttribute('aria-pressed', active === i);
    button.onclick = () => { active = i; renderPalette(); };
    return button;
  }));
}

byId('label-form').onsubmit = event => {
  event.preventDefault();
  const input = byId('label-name');
  const name = input.value.trim();
  if (!name || busy) return;
  const existing = ['Contact', ...labels].findIndex(label => label.toLowerCase() === name.toLowerCase());
  if (existing >= 0) active = existing;
  else {
    if (labels.length >= 256) { status.textContent = 'Label limit reached.'; return; }
    active = labels.push(name);
    updateSelection(viewport.selected.size);
  }
  input.value = '';
  renderPalette();
};

async function openImage(value) {
  if (!canLeave()) return;
  setBusy(true);
  status.textContent = 'Loading image…';
  try {
    const loaded = await api(endpoint(value));
    index = value;
    record = loaded;
    labels = record.labels.map(label => label.name);
    active = 0;
    renderPalette();
    const photo = byId('photo');
    photo.src = `${endpoint()}/image`;
    byId('image-name').textContent = tasks[value].image;
    setMode('orbit');
    viewport.reset();
    viewport.setSelection(record.vertices, record.labels);
    dirty = false;
    status.textContent = record.revision ? 'Completed' : 'Not completed';
    renderGallery();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    setBusy(false);
  }
}

function setMode(mode) {
  viewport.setMode(mode);
  for (const value of ['orbit', 'draw', 'erase']) {
    byId(value).setAttribute('aria-pressed', value === mode);
  }
}

function setBrush() {
  const value = Number(brush.value);
  viewport.setBrush(value - 1);
  byId('radius').textContent = String(value);
}

submit.onclick = async () => {
  if (busy || index === null) return;
  setBusy(true);
  try {
    const semantic = labels.map(name => ({name, vertices: []}));
    for (const [id, label] of viewport.selected) {
      if (label) semantic[label - 1].vertices.push(id);
    }
    record = await api(endpoint(), {revision: record.revision, vertices: [...viewport.selected.keys()], labels: semantic});
    tasks[index].complete = true;
    dirty = false;
    renderGallery();
    status.textContent = `Saved to output/${tasks[index].image}.npz`;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    setBusy(false);
  }
};

byId('upload').onclick = () => byId('file').click();
byId('file').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || busy) return;
  setBusy(true);
  try {
    const form = new FormData();
    form.append('image', file);
    const response = await fetch('/api/images', {method: 'POST', body: form});
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || `Upload failed (${response.status}).`);
    }
    tasks.push(await response.json());
    renderGallery();
    await openImage(tasks.length - 1);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    setBusy(false);
  }
};

window.addEventListener('beforeunload', event => {
  if (dirty) {
    event.preventDefault();
    event.returnValue = '';
  }
});

async function start() {
  reflectControls();
  try {
    [data, tasks] = await Promise.all([api('/api/mesh'), api('/api/tasks')]);
    viewport = createViewport(byId('viewport'), data, updateSelection);
    for (const mode of ['orbit', 'draw', 'erase']) byId(mode).onclick = () => setMode(mode);
    brush.max = data.radii.length;
    brush.oninput = setBrush;
    setBrush();
    byId('reset').onclick = viewport.reset;
    byId('clear').onclick = () => viewport.setSelection([]);
    byId('photo').onerror = () => { status.textContent = 'Could not load the reference image.'; };
    renderGallery();
    if (!tasks.length) {
      setBusy(false);
      status.textContent = 'Upload an image to start.';
      return;
    }
    await openImage(Math.max(0, tasks.findIndex(task => task.image === 'pexels-photo-207569.webp')));
  } catch (error) {
    status.textContent = error.message;
  }
}
start();
