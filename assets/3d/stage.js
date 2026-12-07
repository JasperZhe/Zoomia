/**
 * ZOOMIA — 3D hair dryer stage.
 *
 * The dryer is rebuilt from the real product: proportions come from the
 * official SE 2 drawing (70 mm barrel diameter, 89 mm barrel length, 279 mm
 * overall height, cross-checked against the photographs at 2.814 px/mm) and
 * the surface detail is the actual product photography, unrolled onto the
 * cylinders by build_textures.py. Each colourway therefore carries its own
 * real laifen markings, buttons, mesh band, outlet and intake faces.
 *
 * Behaviour mirrors the reference site: a slow idle spin, pointer parallax,
 * and a scroll-driven camera that walks the chapters while the body rolls and
 * the colourway cross-fades.
 */

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const seg = (p, a, b) => clamp((p - a) / (b - a));

/* ------------------------------------------------------------ colourways */
/* body = the albedo the lacquer needs so that, once the studio lighting and
   the ACES tone curve have been applied, the barrel renders at the tone of
   that colourway's product photograph. tint = the same correction for the
   handle, whose material multiplies the unrolled photo texture. Both were
   solved by measuring the rendered result against the photograph: the raw
   photo tones are far too pale as an albedo, because the lighting adds a good
   deal of energy on top of it.
   The targets sit a little above the photograph's own tone, so the model
   reads as bright as the product shots do on the page rather than matching
   their measured mid-tone exactly. */
export const COLOURS = [
  { id: 'white', name: 'Pure White', hex: '#EFEDEA', body: 0xbcc0c8, tint: 0xd5d9e0 },
  { id: 'cream', name: 'Milk White', hex: '#EADFCB', body: 0xc2b7a1, tint: 0xd9d1c4 },
  { id: 'lilac', name: 'Lilac', hex: '#C9BBD6', body: 0x9a8db5, tint: 0xbcbcd3 },
  { id: 'blush', name: 'Blush Pink', hex: '#E4C4C9', body: 0xc796a1, tint: 0xd9c0c8 },
  { id: 'mist', name: 'Mist Blue', hex: '#B9C9D8', body: 0x819dbe, tint: 0xb4c5de },
];

/* --------------------------------------------------------------- chapters */
/* p = scroll position (0-1) at which the shot is centred. */
const SHOTS = [
  { p: 0.0, rot: -0.55, tilt: 0.12, dist: 7.0, look: [0, -0.95, 0], off: [-0.07, 0.0] },
  { p: 0.14, rot: 0.35, tilt: 0.05, dist: 6.6, look: [0, -0.9, 0], off: [0.15, 0.0] },
  { p: 0.3, rot: 1.45, tilt: -0.05, dist: 6.0, look: [0, -0.8, 0], off: [-0.15, 0.02] },
  { p: 0.46, rot: 2.6, tilt: 0.1, dist: 6.4, look: [0, -0.9, 0], off: [0.15, 0.0] },
  { p: 0.62, rot: 3.9, tilt: 0.0, dist: 6.6, look: [0, -0.95, 0], off: [-0.14, 0.03] },
  { p: 0.78, rot: 5.2, tilt: 0.14, dist: 6.4, look: [0, -0.9, 0], off: [0.14, 0.0] },
  { p: 1.0, rot: 6.6, tilt: 0.06, dist: 7.2, look: [0, -0.95, 0], off: [-0.07, 0.0] },
];

/* ------------------------------------------------------------ dimensions */
/* 1 unit = 100 mm. Origin at the centre of the barrel. */
const BARREL_R = 0.35;
const BARREL_L = 0.89;
const HANDLE_R_TOP = 0.2115;     // the handle is slightly conical
const HANDLE_R_BOTTOM = 0.188;
const HANDLE_X = -0.015;         // the handle sits just behind the barrel centre
const HANDLE_TOP = -0.15;        // well inside the barrel: at the handle's
                                 // sides the barrel surface is at y = -0.279,
                                 // so a shorter handle would show its open end
const HANDLE_BOTTOM = -2.245;

/* end faces, measured from the photographs */
const OUTLET_FILLET = 0.06;       // the barrel rounds in towards the outlet
const INTAKE_FILLET = 0.025;
const OUTLET_RIM = 0.272;         // metal hoop around the outlet
const OUTLET_BOSS = 0.15;        // flat centre boss
const OUTLET_DEPTH = 0.045;      // how far the bowl recedes
/* The intake face, measured on the product photograph as fractions of the
   face radius: slotted ring 0.91-0.72, dark core 0.45. */
const INTAKE_OUTER = 0.296;      // outer edge of the slotted ring
const INTAKE_INNER = 0.234;      // inner edge of the slotted ring
const INTAKE_CORE = 0.146;       // dark motor intake
const INTAKE_DEPTH = 0.125;      // depth of the funnel

/* the handle texture spans 193 mm, from 12 mm below the mesh band to just
   under the barrel; map it onto the cylinder's own 0-1 range */
const TEX_V0 = -12.0;
const TEX_V1 = 181.0;
const HANDLE_LEN = HANDLE_TOP - HANDLE_BOTTOM;
const TEX_SPAN = (TEX_V1 - TEX_V0) / 100;
const TEX_BOTTOM = HANDLE_BOTTOM + (0 - TEX_V0) / 100;   // model y of v = 0

/* ------------------------------------------------------------------ build */
function buildDryer(THREE, mats) {
  const root = new THREE.Group();
  const spin = new THREE.Group();
  root.add(spin);

  /* --- barrel: short fat cylinder on the X axis, rims slightly rounded --- */
  const barrel = new THREE.Group();
  spin.add(barrel);

  const R = BARREL_R;
  const L = BARREL_L;
  const pts = [];
  const steps = 20;
  // The shell is open at both ends: the recessed outlet bowl and the intake
  // funnel are modelled as their own geometry behind the rims. The outlet end
  // carries a generous shoulder so the barrel visibly converges towards the
  // outlet, the way the real product does; the intake end keeps a tight rim.
  const ro = OUTLET_FILLET;
  const ri = INTAKE_FILLET;
  pts.push(new THREE.Vector2(R - ro, -L / 2));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    pts.push(new THREE.Vector2(R - ro + Math.sin(a) * ro, -L / 2 + ro - Math.cos(a) * ro));
  }
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    pts.push(new THREE.Vector2(R - ri + Math.cos(a) * ri, L / 2 - ri + Math.sin(a) * ri));
  }
  pts.push(new THREE.Vector2(R - ri, L / 2));
  const shellGeo = new THREE.LatheGeometry(pts, 96);
  shellGeo.rotateZ(Math.PI / 2); // lathe axis Y -> X
  barrel.add(new THREE.Mesh(shellGeo, mats.lacquer));

  /* --- outlet: metal hoop, a shallow bowl and a flat centre boss --- */
  const rim = new THREE.Mesh(
    new THREE.RingGeometry(OUTLET_RIM, R - ro, 96, 1),
    mats.metal
  );
  rim.rotation.y = Math.PI / 2;
  rim.position.x = L / 2 + 0.001;
  barrel.add(rim);

  const bowl = new THREE.Mesh(
    new THREE.CylinderGeometry(OUTLET_BOSS, OUTLET_RIM, OUTLET_DEPTH, 96, 1, true),
    mats.lacquer
  );
  bowl.material = mats.face;
  bowl.rotation.z = Math.PI / 2;      // top (+Y) becomes -X, i.e. the deep end
  bowl.position.x = L / 2 - OUTLET_DEPTH / 2;
  barrel.add(bowl);

  const boss = new THREE.Mesh(new THREE.CircleGeometry(OUTLET_BOSS, 64), mats.face);
  boss.rotation.y = Math.PI / 2;
  boss.position.x = L / 2 - OUTLET_DEPTH;
  barrel.add(boss);

  /* --- intake: light ring, slotted ring, funnel and the dark motor intake --- */
  const ringA = new THREE.Mesh(
    new THREE.RingGeometry(INTAKE_OUTER, R - ri, 96, 1),
    mats.face
  );
  ringA.rotation.y = -Math.PI / 2;
  ringA.position.x = -L / 2 - 0.001;
  barrel.add(ringA);

  const ringB = new THREE.Mesh(
    new THREE.RingGeometry(INTAKE_INNER, INTAKE_OUTER, 96, 1),
    mats.intakeRing
  );
  ringB.rotation.y = -Math.PI / 2;
  ringB.position.x = -L / 2 + 0.004;
  barrel.add(ringB);

  const funnel = new THREE.Mesh(
    new THREE.CylinderGeometry(INTAKE_OUTER, INTAKE_CORE, INTAKE_DEPTH, 96, 1, true),
    mats.intakeFunnel
  );
  funnel.rotation.z = Math.PI / 2;   // the wide end stays at the face
  funnel.position.x = -L / 2 + 0.004 + INTAKE_DEPTH / 2;
  barrel.add(funnel);

  const core = new THREE.Mesh(new THREE.CircleGeometry(INTAKE_CORE, 64), mats.intakeCore);
  core.rotation.y = -Math.PI / 2;
  core.position.x = -L / 2 + 0.004 + INTAKE_DEPTH;
  barrel.add(core);

  /* --- handle: slightly conical cylinder wrapped with the unrolled photo --- */
  const handle = new THREE.Group();
  handle.position.set(HANDLE_X, 0, 0);
  spin.add(handle);

  const handleGeo = new THREE.CylinderGeometry(
    HANDLE_R_TOP, HANDLE_R_BOTTOM, HANDLE_LEN, 96, 1, true
  );
  const body = new THREE.Mesh(handleGeo, mats.handle);
  body.position.y = (HANDLE_TOP + HANDLE_BOTTOM) / 2;
  // the texture's u = 0.5 faces the outlet
  body.rotation.y = -Math.PI / 2;
  handle.add(body);

  /* --- the tail: a chamfer, the strain relief and a short cord --- */
  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(HANDLE_R_BOTTOM, 0.082, 0.07, 64, 1, true),
    mats.face
  );
  collar.position.y = HANDLE_BOTTOM - 0.035;
  handle.add(collar);

  const relief = new THREE.Mesh(
    new THREE.CylinderGeometry(0.082, 0.064, 0.21, 48, 1, true),
    mats.relief
  );
  relief.position.y = HANDLE_BOTTOM - 0.07 - 0.105;
  handle.add(relief);

  const cord = new THREE.Mesh(
    new THREE.CylinderGeometry(0.034, 0.034, 0.34, 24, 1, true),
    mats.cord
  );
  cord.position.y = HANDLE_BOTTOM - 0.07 - 0.21 - 0.17;
  handle.add(cord);

  root.userData = { spin, barrel, handle };
  return root;
}

/* ------------------------------------------------------------------ init */
export async function initStage({ canvas, stage, onColour, onProgress }) {
  const THREE = await import('./three.module.js');

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.94;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 60);

  /* lighting: soft key, cool rim, warm fill — product-shot feel */
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8cfc0, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 2.1);
  key.position.set(3.2, 4.2, 4.6);
  scene.add(key);
  const fillLight = new THREE.DirectionalLight(0xfff1e0, 0.7);
  fillLight.position.set(-4.2, 1.4, 2.8);
  scene.add(fillLight);
  const rim = new THREE.DirectionalLight(0xdfe9ff, 1.25);
  rim.position.set(-2.4, 2.6, -4.8);
  scene.add(rim);

  /* environment reflections */
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0xf2ece2);
    const soft = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
    );
    soft.position.set(0, 5, 0);
    soft.rotation.x = Math.PI / 2;
    envScene.add(soft);
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 9),
      new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
    );
    strip.position.set(5, 0, 2);
    strip.rotation.y = -Math.PI / 2;
    envScene.add(strip);
    scene.environment = pmrem.fromScene(envScene, 0.04).texture;
    scene.environmentIntensity = 0.85;
  } catch (e) {
    /* reflections are a nicety, not a requirement */
  }

  /* ------------------------------------------------------------ textures */
  const loader = new THREE.TextureLoader();
  const loadTex = (url) =>
    new Promise((resolve, reject) => {
      loader.load(
        url,
        (t) => {
          t.colorSpace = THREE.SRGBColorSpace;
          t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
          resolve(t);
        },
        undefined,
        () => reject(new Error('texture failed: ' + url))
      );
    });

  const tex = {};
  await Promise.all(
    COLOURS.map(async (c) => {
      const handle = await loadTex(`./assets/tex/handle-${c.id}.png`);
      // the handle map covers a little more than the cylinder, and its u
      // direction has to be reversed so the print reads the right way round
      handle.wrapS = THREE.RepeatWrapping;
      handle.repeat.x = -1;
      // v_tex = v_cyl * HANDLE_LEN / TEX_SPAN: the texture's v = 0 row already
      // sits at the model's handle bottom, so there is no vertical offset
      handle.repeat.y = HANDLE_LEN / TEX_SPAN;
      handle.offset.y = 0;
      tex[c.id] = { handle };
    })
  );

  /* a material that can cross-fade between two maps */
  function mixMaterial(params) {
    const mat = new THREE.MeshPhysicalMaterial(params);
    mat.userData.mapB = { value: params.map };
    mat.userData.mix = { value: 0 };
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.mapB = mat.userData.mapB;
      shader.uniforms.mixFactor = mat.userData.mix;
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <map_pars_fragment>',
          '#include <map_pars_fragment>\nuniform sampler2D mapB;\nuniform float mixFactor;'
        )
        .replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
            vec4 sampledA = texture2D( map, vMapUv );
            vec4 sampledB = texture2D( mapB, vMapUv );
            diffuseColor *= mix( sampledA, sampledB, mixFactor );
          #endif`
        );
    };
    return mat;
  }

  /* the slotted ring of the intake: eight dark arcs on a grey ring */
  const slotTex = (() => {
    const n = 512;
    const c = document.createElement('canvas');
    c.width = n;
    c.height = n;
    const g = c.getContext('2d');
    g.fillStyle = '#787878';
    g.fillRect(0, 0, n, n);
    // the ring's outer edge maps to the edge of the canvas
    const r = (INTAKE_OUTER - INTAKE_INNER) / 2;
    const mid = (INTAKE_OUTER + INTAKE_INNER) / 2;
    const px = (v) => (v / INTAKE_OUTER) * (n / 2);
    g.strokeStyle = '#0d0c10';
    g.lineWidth = px(r) * 0.9;
    g.lineCap = 'round';
    for (let i = 0; i < 8; i++) {
      const a0 = ((i * 45 + 9) * Math.PI) / 180;
      const a1 = ((i * 45 + 36) * Math.PI) / 180;
      g.beginPath();
      g.arc(n / 2, n / 2, px(mid), a0, a1);
      g.stroke();
    }

    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return t;
  })();

  const mats = {
    /* the lacquered shell: a satin base under a hard clear lacquer, which is
       what gives the real product its soft sheen with a crisp highlight on top */
    lacquer: new THREE.MeshPhysicalMaterial({
      color: COLOURS[0].body,
      roughness: 0.3,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.14,
      sheen: 0.0,
      specularIntensity: 1.0,
    }),
    /* body-coloured parts that are not lacquered: the outlet bowl and boss,
       the outer intake ring and the chamfer under the mesh */
    face: new THREE.MeshPhysicalMaterial({
      color: COLOURS[0].body,
      roughness: 0.5,
      metalness: 0.0,
      clearcoat: 0.35,
      clearcoatRoughness: 0.4,
      side: THREE.DoubleSide,
    }),
    metal: new THREE.MeshStandardMaterial({ color: 0xc9c6c0, roughness: 0.2, metalness: 0.92 }),
    intakeRing: new THREE.MeshStandardMaterial({ map: slotTex, roughness: 0.6, metalness: 0.1 }),
    intakeFunnel: new THREE.MeshStandardMaterial({
      color: 0x787878, roughness: 0.62, metalness: 0.05, side: THREE.DoubleSide,
    }),
    intakeCore: new THREE.MeshStandardMaterial({ color: 0x2d2d2d, roughness: 0.85, metalness: 0.0 }),
    /* the handle carries the real product photography, so its colour is the
       texture times tint: the correction that brings the lit result back down
       to the tone of the photograph it was taken from */
    handle: mixMaterial({
      map: tex[COLOURS[0].id].handle,
      color: COLOURS[0].tint,
      roughness: 0.3,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.16,
    }),
    /* the strain relief and the cord are matte rubber, not metal */
    relief: new THREE.MeshStandardMaterial({ color: 0xcacaca, roughness: 0.86, metalness: 0.0 }),
    cord: new THREE.MeshStandardMaterial({ color: 0xb9b9b9, roughness: 0.8, metalness: 0.0 }),
  };

  const dryer = buildDryer(THREE, mats);
  scene.add(dryer);

  /* ------------------------------------------------------- colour change */
  let colourIndex = 0;
  let blend = 1;
  const tmpColor = new THREE.Color();
  let fromBody = new THREE.Color(COLOURS[0].body);
  let toBody = new THREE.Color(COLOURS[0].body);
  let fromTint = new THREE.Color(COLOURS[0].tint);
  let toTint = new THREE.Color(COLOURS[0].tint);
  const mixMats = [mats.handle];
  const texKeys = ['handle'];
  const bodyMats = [mats.lacquer, mats.face];

  function setColour(i, instant) {
    i = ((i % COLOURS.length) + COLOURS.length) % COLOURS.length;
    if (i === colourIndex && !instant) return;
    colourIndex = i;
    const next = tex[COLOURS[i].id];
    fromBody.copy(mats.lacquer.color);
    toBody.set(COLOURS[i].body);
    fromTint.copy(mats.handle.color);
    toTint.set(COLOURS[i].tint);
    bodyMats.forEach((m) => m.color.copy(mats.lacquer.color));
    blend = instant ? 1 : 0;

    // cross-fade the photographs
    mixMats.forEach((m, k) => {
      m.userData.mapB.value = next[texKeys[k]];
    });
    if (instant) {
      mixMats.forEach((m, k) => {
        m.map = next[texKeys[k]];
        m.userData.mix.value = 0;
        m.needsUpdate = true;
      });
      bodyMats.forEach((m) => m.color.copy(toBody));
      mats.handle.color.copy(toTint);
    }
    if (onColour) onColour(COLOURS[i], i);
  }

  /* ------------------------------------------------------------- sizing */
  let vw = 1;
  let vh = 1;
  function layout() {
    vw = stage.clientWidth || 1;
    vh = stage.clientHeight || 1;
    // supersample on 1x displays so the print and the mesh stay crisp
    const dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(Math.min(2.5, Math.max(1.5, dpr)));
    renderer.setSize(vw, vh, false);
    cam.aspect = vw / vh;
    cam.updateProjectionMatrix();
  }

  /* ------------------------------------------------------------- scroll */
  let target = 0;
  let raw = 0;
  function readScroll() {
    const film = stage.parentElement;
    if (!film) return;
    const r = film.getBoundingClientRect();
    const span = Math.max(1, film.offsetHeight - stage.offsetHeight);
    raw = clamp(-r.top / span);
    target = raw;
  }

  /* -------------------------------------------------------------- input */
  let mx = 0;
  let my = 0;
  let mxS = 0;
  let myS = 0;
  function onMove(e) {
    const p = e.touches ? e.touches[0] : e;
    mx = (p.clientX / window.innerWidth) * 2 - 1;
    my = (p.clientY / window.innerHeight) * 2 - 1;
  }
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('scroll', readScroll, { passive: true });
  window.addEventListener('resize', layout);

  /* ---------------------------------------------------------------- drag */
  /* Dragging the stage turns the dryer by hand. The release velocity becomes
     the new spin: flick it and it keeps turning that way, faster or slower,
     then eases back to the idle pace. Dragging up or down tilts it a little
     and it settles back when let go. */
  const IDLE_SPIN = 0.147;            // rad/s, the pace it turns on its own
  const DRAG_GAIN = 0.0085;           // rad per pixel
  const TILT_GAIN = 0.0045;
  const TILT_MAX = 0.42;
  let userRot = 0;                    // radians added by hand
  let userTilt = 0;
  let spinVel = IDLE_SPIN;
  let dragging = false;
  let dragId = null;
  let lastX = 0;
  let lastY = 0;
  let lastT = 0;
  let releaseVel = 0;

  function onDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    dragging = true;
    dragId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    lastT = performance.now();
    releaseVel = 0;
    try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* not capturable */ }
    canvas.classList.add('is-dragging');
  }
  function onDrag(e) {
    if (!dragging || e.pointerId !== dragId) return;
    const now = performance.now();
    const dt = Math.max(0.004, (now - lastT) / 1000);
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    lastT = now;
    userRot += dx * DRAG_GAIN;
    userTilt = clamp(userTilt + dy * TILT_GAIN, -TILT_MAX, TILT_MAX);
    // a smoothed velocity, so one jittery sample cannot fling the model
    releaseVel = lerp(releaseVel, (dx * DRAG_GAIN) / dt, 0.35);
  }
  function onUp(e) {
    if (!dragging || (e && e.pointerId !== undefined && e.pointerId !== dragId)) return;
    dragging = false;
    dragId = null;
    canvas.classList.remove('is-dragging');
    // a held still at the end of the drag means "stop here"
    if (performance.now() - lastT > 120) releaseVel = 0;
    spinVel = clamp(releaseVel, -9, 9);
  }
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onDrag);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('lostpointercapture', onUp);

  /* --------------------------------------------------------------- loop */
  const A = { rot: 0, tilt: 0, dist: 5, lx: 0, ly: 0, lz: 0, ox: 0, oy: 0 };
  const B = { rot: 0, tilt: 0, dist: 5, lx: 0, ly: 0, lz: 0, ox: 0, oy: 0 };
  const poseOf = (s, o) => {
    o.rot = s.rot;
    o.tilt = s.tilt;
    o.dist = s.dist;
    o.lx = s.look[0];
    o.ly = s.look[1];
    o.lz = s.look[2];
    o.ox = s.off[0];
    o.oy = s.off[1];
  };

  let cur = 0;
  let last = performance.now();
  let frames = 0;
  let raf = 0;

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    frames++;

    cur += (target - cur) * Math.min(1, dt * 7.5);
    mxS += (mx - mxS) * Math.min(1, dt * 4);
    myS += (my - myS) * Math.min(1, dt * 4);

    // locate the surrounding shots
    let i = 1;
    while (i < SHOTS.length - 1 && cur > SHOTS[i].p) i++;
    const ka = SHOTS[i - 1];
    const kb = SHOTS[i];
    const t = ease(seg(cur, ka.p, kb.p));
    poseOf(ka, A);
    poseOf(kb, B);

    // the spin: the user's flick wins, then it eases back to the idle pace
    if (!dragging) {
      spinVel += (IDLE_SPIN - spinVel) * Math.min(1, dt * 0.9);
      userRot += spinVel * dt;
      userTilt += (0 - userTilt) * Math.min(1, dt * 2.2);
    }
    // scroll adds the big sweeps on top of whatever the hand has done
    const rot = lerp(A.rot, B.rot, t) + userRot;
    dryer.userData.spin.rotation.y = rot;
    dryer.userData.spin.rotation.z = lerp(A.tilt, B.tilt, t) + userTilt;

    // colour cross-fade
    if (blend < 1) {
      blend = Math.min(1, blend + dt * 2.6);
      const k = ease(blend);
      const c = tmpColor.copy(fromBody).lerp(toBody, k);
      bodyMats.forEach((m) => m.color.copy(c));
      mats.handle.color.copy(fromTint).lerp(toTint, k);
      mixMats.forEach((m) => {
        m.userData.mix.value = k;
      });
      if (blend >= 1) {
        // the incoming map becomes the base map, ready for the next change
        mixMats.forEach((m) => {
          m.map = m.userData.mapB.value;
          m.userData.mix.value = 0;
          m.needsUpdate = true;
        });
      }
    }

    // camera
    const dist = lerp(A.dist, B.dist, t);
    const narrow = vw / vh < 0.9;
    // On portrait screens the chapter copy fills the lower half of the stage,
    // so the dryer is pulled back until it fits above the text and lifted
    // clear of it.
    const d = narrow ? dist * 1.85 : dist;
    // the camera rides level with the look target so the product is not
    // seen from above; pointer parallax nudges it a little
    const ly = lerp(A.ly, B.ly, t);
    cam.position.set(mxS * 0.42, ly + 0.28 - myS * 0.22, d);
    cam.lookAt(lerp(A.lx, B.lx, t), ly, lerp(A.lz, B.lz, t));
    const ox = narrow ? 0 : lerp(A.ox, B.ox, t);
    const oy = narrow ? 0.11 : lerp(A.oy, B.oy, t);
    cam.setViewOffset(vw, vh, ox * vw, oy * vh, vw, vh);

    renderer.render(scene, cam);
    if (onProgress) onProgress(cur, frames);
  }

  layout();
  readScroll();
  raf = requestAnimationFrame(frame);

  return {
    setColour,
    getColour: () => colourIndex,
    colours: COLOURS,
    frames: () => frames,
    progress: () => cur,
    resize: layout,
    dispose() {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('scroll', readScroll);
      window.removeEventListener('resize', layout);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onDrag);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('lostpointercapture', onUp);
      renderer.dispose();
    },
    /* exposed so the page can show the hand-off between drag and idle */
    get spin() {
      return { velocity: spinVel, dragging, rot: userRot, tilt: userTilt };
    },
  };
}
