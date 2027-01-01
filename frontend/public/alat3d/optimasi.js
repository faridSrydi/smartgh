// Meringankan model tanpa mengubah tampilan: mesh yang diam dan bermaterial sama
// digabung jadi satu, sehingga jumlah draw call jauh berkurang.

// Satukan material polos yang nilainya identik
const materialSama = new Map();
function samakanMaterial(m){
  if (Array.isArray(m) || !m.isMeshStandardMaterial || m.map || m.emissive.getHex()) return m;
  const kunci = [m.color.getHex(), m.roughness, m.metalness, m.transparent, m.opacity, m.depthWrite].join();
  if (!materialSama.has(kunci)) materialSama.set(kunci, m);
  return materialSama.get(kunci);
}

// Puluhan tekstur label pin dijadikan satu atlas
function satukanLabelPin(daftar){
  const kolom = 12, sw = 72, sh = 152;
  const atlas = document.createElement('canvas');
  atlas.width = kolom*sw; atlas.height = Math.ceil(daftar.length/kolom)*sh;
  const g = atlas.getContext('2d');
  const tekstur = new THREE.CanvasTexture(atlas);
  tekstur.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const bahan = new THREE.MeshBasicMaterial({map:tekstur});
  daftar.forEach((m, n) => {
    const x = n%kolom*sw, y = Math.floor(n/kolom)*sh, asal = m.material.map.image;
    g.drawImage(asal, x, y, sw, sh);      // tepi, supaya warna sel sebelah tidak merembes
    g.drawImage(asal, x+4, y+4);
    const uv = m.geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, (x+4 + uv.getX(i)*64)/atlas.width, 1 - (y+4 + (1-uv.getY(i))*144)/atlas.height);
    m.material.map.dispose(); m.material.dispose();
    m.material = bahan;
  });
}

// Gabungkan mesh anak langsung dari tiap grup. Bagian bergerak (pintu, kunci, tuas)
// tetap terpisah karena punya grup sendiri; userData.k (untuk label) dipertahankan.
function gabungkan(induk){
  const kelompok = new Map();
  induk.children.slice().forEach(o => {
    if (o.children.length) return gabungkan(o);
    if (!o.isMesh || Array.isArray(o.material)) return;
    o.material = samakanMaterial(o.material);
    if (o.material.transparent) return;   // dibiarkan agar urutan tembus pandang tetap benar
    const kunci = [o.material.uuid, o.userData.k, o.castShadow, o.receiveShadow].join();
    if (!kelompok.has(kunci)) kelompok.set(kunci, []);
    kelompok.get(kunci).push(o);
  });
  kelompok.forEach(daftar => {
    if (daftar.length < 2) return;
    const pos = [], nor = [], uv = [], indeks = [];
    let awal = 0;
    daftar.forEach(o => {
      o.updateMatrix();
      const g = o.geometry.clone().applyMatrix4(o.matrix), a = g.attributes;
      for (const v of a.position.array) pos.push(v);
      for (const v of a.normal.array) nor.push(v);
      for (const v of a.uv.array) uv.push(v);
      if (g.index) for (const i of g.index.array) indeks.push(i + awal);
      else for (let i = 0; i < a.position.count; i++) indeks.push(i + awal);
      awal += a.position.count;
      g.dispose(); o.geometry.dispose(); induk.remove(o);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(indeks);
    const hasil = new THREE.Mesh(g, daftar[0].material);
    hasil.userData = {...daftar[0].userData};
    hasil.castShadow = daftar[0].castShadow; hasil.receiveShadow = daftar[0].receiveShadow;
    induk.add(hasil);
  });
}
