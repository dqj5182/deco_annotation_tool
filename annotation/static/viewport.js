import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export function createViewport(container, data, onCount) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x172128);
  container.append(renderer.domElement);
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', 'Interactive SMPL body mesh');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 30);
  const controls = new OrbitControls(camera, canvas);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.vertices, 3));
  geometry.setIndex(new THREE.Uint16BufferAttribute(data.faces, 1));
  geometry.center();
  geometry.computeVertexNormals();

  const positions = geometry.getAttribute('position');
  const colors = new THREE.BufferAttribute(new Float32Array(positions.count * 3), 3);
  geometry.setAttribute('color', colors);
  const body = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.8,
  }));
  scene.add(body, new THREE.HemisphereLight(0xeaf6ff, 0xa1a4b8, 2.2));
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(-2, 3, 4);
  scene.add(key);
  const back = new THREE.DirectionalLight(0xe6f7ff, 1.6);
  back.position.set(2, 2, -4);
  scene.add(back);

  let frame = null;
  function render() {
    if (frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      renderer.render(scene, camera);
    });
  }

  controls.addEventListener('change', render);
  controls.minDistance = 0.08;
  controls.maxDistance = 14;
  controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
  controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
  const raycaster = new THREE.Raycaster();
  const cursor = new THREE.Vector2();
  const vertex = new THREE.Vector3();
  const base = new THREE.Color(0x93a5b0);
  let palette = [];
  let active = 0;
  const selected = new Map();
  let mode = 'orbit';
  let brush = 2;
  let strokePointer = null;
  let enabled = false;
  let previous = null;
  let previousVertex = null;

  function stop() {
    strokePointer = null;
    previous = null;
    previousVertex = null;
    canvas.dataset.painting = 'false';
  }

  function reset() {
    stop();
    geometry.computeBoundingBox();
    const size = geometry.boundingBox.getSize(new THREE.Vector3());
    const halfHeight = Math.max(size.y, size.x / camera.aspect) / 2;
    const distance = halfHeight / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    controls.target.set(0, 0, 0);
    camera.position.set(0, 0, distance * 1.12 + size.z / 2);
    controls.update();
    render();
  }

  function resize() {
    const {clientWidth: width, clientHeight: height} = container;
    if (!width || !height) return;
    camera.aspect = width / height;
    renderer.setSize(width, height, false);
    camera.updateProjectionMatrix();
    render();
  }
  new ResizeObserver(resize).observe(container);
  resize();
  reset();

  function redraw() {
    for (let i = 0; i < positions.count; i++) {
      const tint = selected.has(i) ? palette[selected.get(i)] : base;
      colors.setXYZ(i, tint.r, tint.g, tint.b);
    }
    colors.needsUpdate = true;
    onCount(selected.size);
    render();
  }

  function pick(x, y, rect) {
    cursor.set((x - rect.left) / rect.width * 2 - 1, 1 - (y - rect.top) / rect.height * 2);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(cursor, camera);
    const hit = raycaster.intersectObject(body, false)[0];
    if (!hit) return null;
    let nearest = null;
    let distance = Infinity;
    for (const id of [hit.face.a, hit.face.b, hit.face.c]) {
      const candidate = vertex.fromBufferAttribute(positions, id).distanceToSquared(hit.point);
      if (candidate < distance) {
        nearest = id;
        distance = candidate;
      }
    }
    return nearest;
  }

  function stamp(id) {
    if (id === previousVertex) return false;
    previousVertex = id;
    if (id === null) return false;
    const start = data.offsets[id];
    const end = start + data.ends[id * data.radii.length + brush];
    let changed = false;
    for (let i = start; i < end; i++) {
      const neighbor = data.neighbors[i];
      if (mode === 'draw' && selected.get(neighbor) !== active) {
        selected.set(neighbor, active);
        const color = palette[active];
        colors.setXYZ(neighbor, color.r, color.g, color.b);
        changed = true;
      } else if (mode === 'erase' && selected.delete(neighbor)) {
        colors.setXYZ(neighbor, base.r, base.g, base.b);
        changed = true;
      }
    }
    return changed;
  }

  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('pointerdown', event => {
    if (!enabled || mode === 'orbit' || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) {
      stop();
      return;
    }
    strokePointer = event.pointerId;
    previous = {x: event.clientX, y: event.clientY};
    canvas.dataset.painting = 'true';
  });

  canvas.addEventListener('pointermove', event => {
    if (event.pointerId !== strokePointer) return;
    if (event.buttons !== 1) {
      stop();
      return;
    }
    const {clientX: x, clientY: y} = event;
    if (previous.x === x && previous.y === y) return;
    const rect = canvas.getBoundingClientRect();
    const start = previous;
    const samples = Math.min(32, Math.max(1, Math.ceil(Math.hypot(x - start.x, y - start.y) / 6)));
    let changed = false;
    for (let i = 1; i <= samples; i++) {
      const fraction = i / samples;
      const id = pick(start.x + (x - start.x) * fraction, start.y + (y - start.y) * fraction, rect);
      changed = stamp(id) || changed;
    }
    previous = {x, y};
    if (changed) {
      colors.needsUpdate = true;
      onCount(selected.size);
      render();
    }
  });
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('lostpointercapture', stop);
  window.addEventListener('blur', stop);
  canvas.addEventListener('mousedown', event => {
    if (event.button === 1) event.preventDefault();
  });
  canvas.addEventListener('pointerleave', stop);
  canvas.addEventListener('pointercancel', stop);
  canvas.addEventListener('wheel', stop, { passive: true });

  return {
    stop,
    reset,
    selected,
    setEnabled(value) {
      enabled = value;
      if (!value) stop();
    },
    setMode(value) {
      stop();
      mode = value;
      controls.mouseButtons.LEFT = value === 'orbit' ? THREE.MOUSE.ROTATE : null;
      controls.touches.ONE = value === 'orbit' ? THREE.TOUCH.ROTATE : null;
      controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
      canvas.dataset.mode = value;
    },
    setBrush(value) {
      brush = value;
      previousVertex = null;
    },
    setPalette(colors, index) {
      stop();
      palette = colors.map(color => new THREE.Color(color));
      active = index;
    },
    setSelection(ids, labels = []) {
      stop();
      selected.clear();
      for (const id of ids) selected.set(id, 0);
      labels.forEach((label, i) => {
        for (const id of label.vertices) selected.set(id, i + 1);
      });
      redraw();
    },
  };
}
