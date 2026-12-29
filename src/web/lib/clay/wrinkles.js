import { clouds, seeded } from './mesh.js';

export function wrinkles(gl) {
  const S = 512;
  const rand = seeded('wrinkles');
  const at = (x, y) => ((y + S) % S) * S + ((x + S) % S);
  const bow = new Float32Array(S * S), crease = new Float32Array(S * S), crumple = new Float32Array(S * S);
  const slow = clouds(rand, 2), mid = clouds(rand, 5), tight = clouds(rand, 21), tighter = clouds(rand, 46);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      bow[y * S + x] = slow(u, v) / 2 + mid(u, v) / 9;
      crumple[y * S + x] = (1 - Math.abs(2 * tight(u, v) - 1)) / 21 + (1 - Math.abs(2 * tighter(u, v) - 1)) / 80;
    }
  }
  for (let k = 0; k < 46; k++) {
    const cx = Math.floor(rand() * S), cy = Math.floor(rand() * S);
    const a = rand() * Math.PI, half = 0.07 + rand() * 0.2, wide = 0.025 + rand() * 0.06, up = (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.5);
    const dx = Math.cos(a), dy = Math.sin(a);
    const reach = Math.ceil((half + wide) * S);
    for (let j = -reach; j <= reach; j++) {
      for (let i = -reach; i <= reach; i++) {
        const across = Math.abs((-i * dy + j * dx) / S) / wide;
        const along = Math.abs((i * dx + j * dy) / S) / half;
        if (across >= 1 || along >= 1) continue;
        crease[at(cx + i, cy + j)] += up * wide * (1 - across) ** 2 * (1 - along * along) ** 2;
      }
    }
  }
  const slopes = (h) => {
    const gx = new Float32Array(S * S), gy = new Float32Array(S * S);
    let sum = 0;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        gx[i] = h[at(x + 1, y)] - h[at(x - 1, y)];
        gy[i] = h[at(x, y + 1)] - h[at(x, y - 1)];
        sum += gx[i] * gx[i] + gy[i] * gy[i];
      }
    }
    const even = 1 / Math.sqrt(sum / (S * S) || 1);
    return [gx.map((g) => g * even), gy.map((g) => g * even)];
  };
  const [bx, by] = slopes(bow), [kx, ky] = slopes(crease), [fx, fy] = slopes(crumple);
  const byte = (g) => Math.round(Math.max(0, Math.min(1, 0.5 + g / 8)) * 255);
  const px = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    px[i * 4] = byte(bx[i] * 0.45 + kx[i] * 0.9);
    px[i * 4 + 1] = byte(by[i] * 0.45 + ky[i] * 0.9);
    px[i * 4 + 2] = byte(fx[i]);
    px[i * 4 + 3] = byte(fy[i]);
  }
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.activeTexture(gl.TEXTURE0);
}
