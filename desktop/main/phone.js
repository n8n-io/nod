(() => {
  const get = (id) => document.getElementById(id);
  const api = window.nodPhone;
  const canvas = document.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let state = {};
  let active;
  let helping = false;
  let poll, countdown, frame, copied;
  let busy = false;
  let revision = 0;
  let signalStarted;
  let signalAlpha = 0;

  function show(section) {
    if (active === section) return;
    active = section;
    document.querySelector('main').dataset.section = section;
    if (section !== 'scan') setHelp(false, false);
    get('matches').checked = false;
    get('approve').disabled = true;
    for (const view of document.querySelectorAll('section')) view.hidden = view.id !== section;
    get(section).querySelector('h1').focus();
  }

  function setHelp(open, focus = true, animate = false) {
    helping = open;
    get('scan').dataset.help = String(open);
    document.querySelector('.pairing-panels').dataset.motion = String(animate);
    get('pairing-main').toggleAttribute('inert', open);
    get('pairing-main').setAttribute('aria-hidden', String(open));
    get('pairing-help').toggleAttribute('inert', !open);
    get('pairing-help').setAttribute('aria-hidden', String(!open));
    get('help-open').hidden = open;
    get('help-back').hidden = !open;
    if (focus) (open ? get('help-title') : get('help-open')).focus({ preventScroll: true });
    if (open) {
      cancelAnimationFrame(frame);
    } else if (active === 'scan' && currentCode()) play(!reduce.matches);
  }

  function currentCode() {
    return state.expiresAt > Date.now() && /^\d{6}$/.test(state.code) ? state.code : null;
  }

  function showCode() {
    const code = currentCode();
    get('digits').textContent = code ? code.replace(/(\d{3})/, '$1 ') : '';
    get('copy').disabled = !code;
  }

  function resetCopy() {
    clearTimeout(copied);
    get('copy').classList.remove('copied');
    get('copy').setAttribute('aria-label', 'Copy pairing code');
    get('copy').title = 'Copy pairing code';
    get('copy-status').textContent = '';
    get('copy-error').hidden = true;
  }

  let networkIndex = 0;
  function localAddresses() {
    return state.addresses?.filter(({ label }) => label === 'Local network') ?? [];
  }
  function updateNetwork() {
    const routes = localAddresses();
    get('network').hidden = routes.length < 2;
    get('network').textContent = routes.length
      ? 'Change network · ' + routes[networkIndex % routes.length].address
      : '';
    drawSignal();
  }

  function clearPairing() {
    clearTimeout(poll);
    clearTimeout(countdown);
    cancelAnimationFrame(frame);
    ctx.reset();
    resetCopy();
    get('digits').textContent = '';
    get('remaining').textContent = '';
    get('copy').disabled = true;
    get('comparison').textContent = '';
    get('matches').checked = false;
    get('approve').disabled = true;
  }

  function updateTime() {
    clearTimeout(countdown);
    const left = state.expiresAt - Date.now();
    if (left <= 0) {
      clearPairing();
      void request('snapshot');
      return;
    }
    const seconds = Math.ceil(left / 1000);
    get(state.pending ? 'deadline' : 'remaining').textContent =
      `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    countdown = setTimeout(updateTime, ((left - 1) % 1000) + 1);
  }

  function listAddresses(addresses) {
    const list = get('addresses');
    list.replaceChildren();
    for (const { address, label } of addresses) {
      const row = document.createElement('div');
      const ip = document.createElement('code');
      ip.textContent = address;
      row.append(label, ip);
      list.append(row);
    }
    get('manual-help').hidden = !addresses.length;
    if (!addresses.length)
      list.textContent =
        'No local address found. Connect both devices to the same network or Tailscale.';
  }

  function confirmRevoke(device) {
    if (!device) return api.close();
    const date = new Date(device.pairedAt).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    get('device').textContent = `iPhone · ${device.id.slice(0, 6).toUpperCase()} · Paired ${date}`;
    get('revoke').onclick = () => request('revoke', device.id);
    show('confirm');
  }

  function render(next, title) {
    const previous = state;
    state = next;
    const same =
      active === 'scan' &&
      currentCode() &&
      next.code === previous.code &&
      next.expiresAt === previous.expiresAt;
    if (!same) clearPairing();
    if (next.pending && next.expiresAt > Date.now()) {
      get('comparison').textContent = next.pending.comparison;
      show('compare');
      updateTime();
    } else if (currentCode()) {
      if (signalStarted === undefined) {
        signalStarted = performance.now();
        elapsed = 0;
      }
      if (!same || JSON.stringify(next.addresses) !== JSON.stringify(previous.addresses)) {
        listAddresses(next.addresses);
        updateNetwork();
      }
      if (!same) {
        show('scan');
        showCode();
        play(!reduce.matches);
        updateTime();
      }
      if (active === 'scan') poll = setTimeout(() => request('snapshot'), 750);
    } else {
      if (same) clearPairing();
      state = {};
      get('title').textContent = title || 'Pairing ended';
      get('start').hidden = next.paired;
      show('result');
    }
  }

  async function request(action, ...args) {
    if (busy) return;
    busy = action !== 'snapshot';
    if (action === 'start') {
      signalStarted = undefined;
      signalAlpha = 0;
    }
    const ticket = ++revision;
    const error = get('error');
    try {
      const next = await api[action](...args);
      if (ticket !== revision) return;
      if (next.error) {
        if (active === 'loading') render({}, 'Couldn’t start pairing');
        error.textContent = next.error;
        error.hidden = false;
        return;
      }
      error.hidden = true;
      if ('device' in next) return confirmRevoke(next.device);
      if (action === 'snapshot' && active === 'loading' && !next.code && !next.pending) {
        busy = false;
        return request('start');
      }
      let title;
      if (action === 'approve') title = next.paired ? 'iPhone paired' : 'Pairing expired';
      if (action === 'reject') title = 'Request rejected';
      if (action === 'snapshot' && active && !next.code && !next.pending) title = 'Pairing ended';
      render(next, title);
    } catch (cause) {
      if (ticket !== revision) return;
      if (active === 'loading') render({}, 'Couldn’t start pairing');
      error.textContent = `Couldn’t reach Nod. ${cause instanceof Error ? cause.message : 'Close this window and try again.'}`;
      error.hidden = false;
    } finally {
      if (ticket === revision) busy = false;
    }
  }

  function close() {
    revision++;
    busy = true;
    clearPairing();
    state = {};
    void api.close();
  }

  get('close').onclick = close;
  get('done').onclick = close;
  get('cancel').onclick = close;
  get('help-open').onclick = (event) => setHelp(true, true, event.detail !== 0);
  get('help-back').onclick = (event) => setHelp(false, true, event.detail !== 0);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (helping) setHelp(false);
      else close();
    }
    if (event.key !== 'Tab') return;
    const items = [...document.querySelectorAll('button:enabled,input')].filter(
      (item) => item.getClientRects().length && !item.closest('[inert]'),
    );
    const first = items[0],
      last = items.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    }
    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  get('start').onclick = () => request('start');
  get('network').onclick = () => {
    networkIndex++;
    updateNetwork();
  };
  get('copy').onclick = async () => {
    const code = currentCode();
    if (!code) return;
    resetCopy();
    try {
      if (!navigator.clipboard) throw new Error('Clipboard access is unavailable in this window.');
      await navigator.clipboard.writeText(code);
      if (active !== 'scan' || currentCode() !== code) return;
      get('copy').classList.add('copied');
      get('copy').setAttribute('aria-label', 'Pairing code copied');
      get('copy').title = 'Copied';
      get('copy-status').textContent = 'Copied';
      copied = setTimeout(resetCopy, 1600);
    } catch (cause) {
      if (active !== 'scan' || currentCode() !== code) return;
      get('copy-error').textContent =
        `Couldn’t copy the code. ${cause instanceof Error ? cause.message : ''} Select the code to copy it manually.`;
      get('copy-error').hidden = false;
    }
  };
  get('matches').onchange = () => {
    get('approve').disabled = !get('matches').checked;
  };
  get('approve').onclick = () => {
    if (state.pending && get('matches').checked && state.expiresAt > Date.now())
      request('approve', state.pending.id, true);
  };
  get('reject').onclick = () => request('reject', state.pending.id);
  get('keep').onclick = close;

  const markers = Array.from({ length: 68 }, (_, i) => {
    const r = Math.sqrt(145 ** 2 + i * 1510);
    return [r * Math.cos(i * 2.39996323), r * Math.sin(i * 2.39996323)];
  });
  function opticalBits(code) {
    const routes = localAddresses();
    const host = routes[networkIndex % routes.length]?.address ?? '0.0.0.0';
    const binary = (n, width) => Number(n).toString(2).padStart(width, '0');
    const data =
      host
        .split('.')
        .map((n) => binary(n, 8))
        .join('') + binary(code, 20);
    let check = 0xffff;
    for (const bit of data) {
      const feedback = (check >>> 15) ^ Number(bit);
      check = ((check << 1) & 65535) ^ (feedback ? 0x1021 : 0);
    }
    return data + binary(check, 16);
  }
  const tau = Math.PI * 2;

  function dot(c, x, y, radius) {
    c.beginPath();
    c.arc(x, y, radius, 0, tau);
    c.fill();
  }

  function makeSwarm() {
    const field = document.createElement('canvas');
    field.width = field.height = 1000;
    field.setAttribute('aria-hidden', 'true');
    const gl = field.getContext('webgl2', { alpha: false, antialias: false, depth: false });
    if (!gl) return null;
    const program = gl.createProgram();
    function attach(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    attach(
      gl.VERTEX_SHADER,
      `#version 300 es
    precision highp float;
    uniform float time;
    uniform float signal;
    uniform vec2 markers[68];
    out vec3 light;
    float hash(uint x) {
      x ^= x >> 16u;
      x *= 0x7feb352du;
      x ^= x >> 15u;
      x *= 0x846ca68bu;
      return float(x ^ (x >> 16u)) / 4294967296.;
    }
    mat2 turn(float a) {
      float c=cos(a), s=sin(a);
      return mat2(c,s,-s,c);
    }
    void main(){
      uint id=uint(gl_VertexID)*8u;
      float u=hash(id), v=hash(id+1u), w=hash(id+2u);
      float phase=6.283185*hash(id+3u);
      float scatter=hash(id+4u)+hash(id+5u)-1.;
      bool badge=gl_VertexID<4200;
      bool face=!badge && gl_VertexID<15100;
      bool halo=gl_VertexID>=26400;
      float arm=float(gl_VertexID%3)*2.094395;

      float latitude=2.*u-1.;
      float spin=badge?-1.12:(face?.56:.38);
      float a=arm+u*6.4+scatter*1.22+time*spin*(1.+.24*latitude);
      float roll=phase+time*.93+2.*a;
      float radius=badge?131.:(face?255.:387.);
      radius+=radius*(.035*sin(roll)-.08*v*v);
      if(halo) radius=400.+v*103.;
      vec3 p=radius*vec3(sqrt(1.-latitude*latitude)*vec2(cos(a),sin(a)),latitude);
      p.yz=turn(.46+.21*sin(time*.53))*p.yz;
      p.xz=turn(.34*cos(time*.48))*p.xz;
      float z=p.z/radius;
      float perspective=1600./(1600.-p.z);
      vec2 point=p.xy*perspective;
      vec2 moon=vec2(259.,-260.)+vec2(8.*cos(time*.72),7.*sin(time*.72));
      float coverage=1.;
      if(badge) point+=moon;
      else {
        if(!face) coverage=smoothstep(236.,275.,length(point));
        point.y+=29.;
        coverage*=smoothstep(138.,158.,length(point-moon));
        coverage*=1.-smoothstep(418.,490.,length(point));
      }
      coverage*=smoothstep(33.,52.,length(vec2(abs(point.x)-84.,point.y-48.)));

      float settle=smoothstep(.04+.32*v,1.42+.32*w,time);
      float angle=arm+u*5.5+scatter*.56+time*(1.95-u);
      vec2 disk=vec2(cos(angle),.52*sin(angle))*u*462.;
      disk.y+=scatter*45.;
      point=mix(turn(-.403)*disk,point,settle);
      float clearance=1000000.;
      for(int i=0;i<68;i++){
        vec2 delta=point-markers[i];
        clearance=min(clearance,dot(delta,delta));
      }
      float space=mix(1.,mix(.16,1.,smoothstep(11.,21.,sqrt(clearance))),signal);
      float shine=pow(.5+.5*sin(time*2.+phase),6.);
      float magnitude=(.78+.44*z+.32*shine)*mix(.43,coverage,settle);
      vec3 rose=mix(vec3(1.,.065,.19),vec3(1.,.45,.59),v);
      vec3 ice=mix(vec3(.24,.32,.87),vec3(.77,.65,1.),v);
      vec3 tint=badge?rose:(face?vec3(1.,.92,.77):ice);
      tint=mix(mix(rose,ice,u),tint,settle);
      light=mix(tint,vec3(1.),w*w*.42)*magnitude*(halo?.56:1.)*space;
      gl_Position=vec4(point*vec2(.002,-.002),0.,1.);
      gl_PointSize=(8.+w*w*w*9.)*perspective*(1.+.14*z+.14*shine)*(halo?.76:1.);
    }`,
    );
    attach(
      gl.FRAGMENT_SHADER,
      `#version 300 es
    precision highp float;
    in vec3 light;
    out vec4 color;
    void main(){
      vec2 uv=gl_PointCoord*2.-1.;
      float r2=dot(uv,uv);
      color=vec4(light*(exp(-29.*r2)+.115*exp(-5.*r2)),1.);
    }`,
    );
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    gl.useProgram(program);
    const time = gl.getUniformLocation(program, 'time');
    const signal = gl.getUniformLocation(program, 'signal');
    gl.uniform2fv(gl.getUniformLocation(program, 'markers[0]'), new Float32Array(markers.flat()));
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.clearColor(9 / 255, 9 / 255, 16 / 255, 1);
    canvas.before(field);
    field.addEventListener('webglcontextlost', () => {
      field.remove();
      swarm = null;
      if (active === 'scan') drawSignal();
    });
    return (t, alpha) => {
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(time, t);
      gl.uniform1f(signal, alpha);
      gl.drawArrays(gl.POINTS, 0, 29000);
    };
  }
  let swarm = makeSwarm();
  function fallbackPortrait() {
    const portrait = document.createElement('canvas');
    portrait.width = portrait.height = 1000;
    const ink = portrait.getContext('2d');
    ink.translate(500, 500);

    let seed = 0x8e5e6;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    for (let row = -58; row <= 58; row++) {
      for (let col = -50; col <= 50; col++) {
        const x = (col + (row % 2) / 2) * 9 + random() * 3 - 1.5;
        const y = row * 8 + random() * 3 - 1.5;
        const radius = Math.hypot(x, y - 28);
        const badge = Math.hypot(x - 267, y + 280);
        if (badge > 140 && (badge < 158 || radius > 405)) continue;
        if (Math.hypot(Math.abs(x) - 84, y - 48) < 44) continue;
        const gap = Math.min(...markers.map(([mx, my]) => Math.hypot(x - mx, y - my)));
        const color = badge <= 140 ? '#ff829d' : radius < 275 ? '#fff5e6' : '#97a8cd';
        const size = 1.9 + random() * 1.15;
        const alpha =
          (0.7 + random() * 0.3) *
          (gap < 11 ? 0.16 : gap < 23 ? 0.6 : radius >= 275 && badge > 140 ? 0.75 : 1);
        ink.fillStyle = color;
        ink.globalAlpha = alpha;
        dot(ink, x, y, size);
      }
    }
    return portrait;
  }
  let fallback;

  function drawSignal() {
    const code = currentCode();
    if (!code) return;
    const progress =
      signalAlpha === 1 || reduce.matches || !swarm
        ? 1
        : Math.min(1, Math.max(0, (performance.now() - signalStarted - 1500) / 350));
    signalAlpha = 1 - (1 - progress) ** 3;
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 500, 500);
    ctx.clearRect(-500, -500, 1000, 1000);
    if (!swarm) ctx.drawImage((fallback ??= fallbackPortrait()), -500, -500);
    const bits = opticalBits(Number(code));
    markers.forEach(([x, y], i) => {
      if (!signalAlpha || bits[i] !== '1') return;
      const face = Math.hypot(x, y - 29) < 275;
      ctx.fillStyle = face ? '#fff5e6' : '#d4d6ff';
      for (let star = 0; star < 23; star++) {
        const angle = star * 2.39996 + i;
        const radius = Math.sqrt(star) * 2.02;
        ctx.globalAlpha = signalAlpha * (star < 6 ? 1 : (24 - star) / 16);
        dot(ctx, x + Math.cos(angle) * radius, y + Math.sin(angle) * radius, star < 6 ? 2.2 : 1.4);
      }
      ctx.globalAlpha = 1;
    });
    ctx.fillStyle = '#fff';
    for (const x of [-84, 84]) dot(ctx, x, 48, 27);
  }

  let paused,
    last,
    elapsed = 0;
  function tick(now) {
    if (!currentCode() || !swarm || helping || document.hidden) return;
    elapsed += Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (signalAlpha < 1) drawSignal();
    swarm(elapsed, signalAlpha);
    frame = requestAnimationFrame(tick);
  }
  function play(on) {
    cancelAnimationFrame(frame);
    drawSignal();
    paused = !on;
    if (on) {
      last = performance.now();
      tick(last);
    } else if (reduce.matches || elapsed < 2) {
      elapsed = 2;
      swarm?.(2, signalAlpha);
    }
  }

  reduce.onchange = () => {
    if (currentCode()) play(!reduce.matches);
  };
  document.addEventListener('visibilitychange', () => {
    if (state.expiresAt && state.expiresAt <= Date.now()) updateTime();
    else if (active === 'scan' && !paused && !helping) {
      cancelAnimationFrame(frame);
      if (!document.hidden) play(true);
    }
  });
  show('loading');
  request('snapshot');
})();
