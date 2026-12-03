import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/**
 * Widok 3D: obrót jednym palcem, przybliżanie dwoma (pinch),
 * opcjonalnie przechył telefonu przesuwa odbicia (żyroskop).
 */
export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private bounds = new THREE.Box3();
  private key: THREE.DirectionalLight;
  private object: THREE.Object3D | null = null;
  private ro: ResizeObserver;
  private size = 3;
  private tiltOn = false;
  private tilt = { x: 0, y: 0 };
  private tiltTarget = { x: 0, y: 0 };
  private flipAnim: { from: number; to: number; t: number } | null = null;
  private onOrient = (e: DeviceOrientationEvent) => {
    // beta: przód/tył, gamma: lewo/prawo (stopnie)
    const b = ((e.beta ?? 45) - 45) / 45;
    const g = (e.gamma ?? 0) / 45;
    this.tiltTarget = { x: Math.max(-1, Math.min(1, b)), y: Math.max(-1, Math.min(1, g)) };
  };

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.NeutralToneMapping; // zachowuje barwę złota lepiej niż ACES
    this.renderer.toneMappingExposure = 1.0;
    host.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 1.0;

    this.camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
    this.camera.position.set(0, 0, 12);

    this.key = new THREE.DirectionalLight(0xffffff, 1.6);
    this.key.position.set(-3, 4, 6);
    this.scene.add(this.key);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.15));

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.zoomToCursor = true; // przybliżanie w miejsce palców / kursora
    this.controls.rotateSpeed = 0.8;
    // 1 palec: obrót; 2 palce: rozsuwanie = zoom, przesuwanie = przesuwanie widoku
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.renderer.domElement.addEventListener('dblclick', () => this.reset());

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.renderer.setAnimationLoop(() => this.tick());
  }

  private resize() {
    const w = this.host.clientWidth || 1,
      h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.frame(false);
  }

  /** Ustawienie kamery tak, by obiekt wypełniał kadr. */
  frame(resetRotation = true) {
    const fov = (this.camera.fov * Math.PI) / 180;
    const fitH = this.size / 2 / Math.tan(fov / 2);
    const fitW = fitH / Math.min(1, this.camera.aspect);
    const dist = Math.max(fitH, fitW) * 1.25;
    this.controls.minDistance = dist * 0.08; // mocne zbliżenie na detale
    this.controls.maxDistance = dist * 2.5;
    if (resetRotation) {
      this.camera.position.set(0, 0, dist);
      this.controls.target.set(0, 0, 0);
      if (this.object) this.object.rotation.set(0, 0, 0);
    } else {
      const dir = this.camera.position.clone().sub(this.controls.target).normalize();
      if (!this.object) this.camera.position.copy(dir.multiplyScalar(dist));
    }
    this.controls.update();
  }

  setObject(obj: THREE.Object3D, size: number, keepView = false) {
    const prevRot = this.object?.rotation.clone();
    if (this.object) {
      this.scene.remove(this.object);
      disposeDeep(this.object);
    }
    this.object = obj;
    this.size = size;
    this.scene.add(obj);
    if (keepView && prevRot) obj.rotation.copy(prevRot);
    else this.frame(true);
  }

  /** Animowane odwrócenie na drugą stronę. */
  flip() {
    if (!this.object) return;
    const from = this.object.rotation.y;
    const to = Math.round(from / Math.PI) * Math.PI + Math.PI;
    this.flipAnim = { from, to, t: 0 };
  }

  reset() {
    this.flipAnim = null;
    this.frame(true);
  }

  async setTilt(on: boolean): Promise<boolean> {
    if (on) {
      const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
      if (typeof DOE.requestPermission === 'function') {
        try {
          if ((await DOE.requestPermission()) !== 'granted') return false;
        } catch {
          return false;
        }
      }
      window.addEventListener('deviceorientation', this.onOrient);
    } else {
      window.removeEventListener('deviceorientation', this.onOrient);
      this.tiltTarget = { x: 0, y: 0 };
    }
    this.tiltOn = on;
    return true;
  }

  get tiltEnabled() {
    return this.tiltOn;
  }

  private tick() {
    if (this.flipAnim && this.object) {
      const a = this.flipAnim;
      a.t = Math.min(1, a.t + 1 / 40);
      const e = a.t < 0.5 ? 4 * a.t ** 3 : 1 - (-2 * a.t + 2) ** 3 / 2;
      this.object.rotation.y = a.from + (a.to - a.from) * e;
      if (a.t >= 1) this.flipAnim = null;
    }
    this.tilt.x += (this.tiltTarget.x - this.tilt.x) * 0.12;
    this.tilt.y += (this.tiltTarget.y - this.tilt.y) * 0.12;
    // przechył obraca otoczenie i światło -> "błysk" przesuwa się po monecie
    this.scene.environmentRotation.set(this.tilt.x * 0.9, this.tilt.y * 0.9, 0);
    this.key.position.set(-3 + this.tilt.y * 6, 4 - this.tilt.x * 6, 6);
    this.controls.update();
    // nie pozwól "uciec" widokiem poza obiekt
    const t = this.controls.target;
    if (this.object) this.bounds.setFromObject(this.object);
    else this.bounds.makeEmpty();
    const b = this.bounds;
    const has = !b.isEmpty();
    const cx = has ? THREE.MathUtils.clamp(t.x, b.min.x, b.max.x) - t.x : -t.x;
    const cy = has ? THREE.MathUtils.clamp(t.y, b.min.y, b.max.y) - t.y : -t.y;
    const cz = has ? THREE.MathUtils.clamp(t.z, b.min.z, b.max.z) - t.z : -t.z;
    if (cx || cy || cz) {
      t.x += cx;
      t.y += cy;
      t.z += cz;
      this.camera.position.x += cx;
      this.camera.position.y += cy;
      this.camera.position.z += cz;
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.setTilt(false);
    this.renderer.setAnimationLoop(null);
    this.ro.disconnect();
    this.controls.dispose();
    if (this.object) disposeDeep(this.object);
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

export function disposeDeep(obj: THREE.Object3D) {
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
      mat.dispose();
    }
  });
}
