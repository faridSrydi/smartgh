
function namai(b, teks){ b.title = teks; b.setAttribute('aria-label', teks); }
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, innerWidth/innerHeight, 1, 3000);
const renderer = new THREE.WebGLRenderer({antialias:true, alpha:true, powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xffffff, 0x777770, 0.75));
const sun = new THREE.DirectionalLight(0xffffff, 0.55);
sun.position.set(30, 70, 60);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0005;
Object.assign(sun.shadow.camera, {left:-45, right:45, top:45, bottom:-45, far:200});
scene.add(sun);
const fill = new THREE.DirectionalLight(0xffffff, 0.2);
fill.position.set(-50, 10, -40);
scene.add(fill);

// Material: cat powder coating RAL 7032
const mat = (color, rough=0.6, metal=0.1) => new THREE.MeshStandardMaterial({color, roughness:rough, metalness:metal});
const cat = mat(0xc2c3b4), catDalam = mat(0xaaab9e), pelat = mat(0x9d9f95, 0.45, 0.35);
const karet = mat(0x55574f, 0.9, 0), krom = mat(0xd8dcde, 0.25, 0.85), gelap = mat(0x22262a, 0.5, 0.4);

// Satuan: 1 unit = 1 cm. Titik (0,0,0) ada di tengah badan box.
const box = new THREE.Group();
scene.add(box);

let KOMP=null, KABEL=null;
function tandai(k,w){ KOMP=k; KABEL=w||null; }
function add(mesh, x, y, z, parent=box){
  mesh.position.set(x, y, z);
  mesh.userData.k = KOMP; mesh.userData.w = KABEL;
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
const balok = (w,h,d,m) => new THREE.Mesh(new THREE.BoxGeometry(w,h,d), m);
const silinder = (r,t,m) => {
  const g = new THREE.CylinderGeometry(r, r, t, 32);
  g.rotateX(Math.PI/2);
  return new THREE.Mesh(g, m);
};

// Badan: 25 x 35 x 12, berongga
add(balok(25,35,0.4,cat), 0,0,-5.8);
add(balok(0.4,35,12,cat), -12.3,0,0);
add(balok(0.4,35,12,cat),  12.3,0,0);
add(balok(24.2,0.4,12,cat), 0,17.3,0);
add(balok(24.2,0.4,12,cat), 0,-17.3,0);
// Bingkai depan, bukaan 19 x 29
add(balok(3,35,0.6,cat), -11,0,5.7);
add(balok(3,35,0.6,cat),  11,0,5.7);
add(balok(19,3,0.6,cat), 0,16,5.7);
add(balok(19,3,0.6,cat), 0,-16,5.7);
// Bibir dalam dengan seal karet
[[-9.7,0,0.4,29.8],[9.7,0,0.4,29.8],[0,14.7,19,0.4],[0,-14.7,19,0.4]].forEach(([x,y,w,h]) =>
  add(balok(w,h,1.2,karet), x,y,4.8));

// Pelat komponen dan sekrupnya
add(balok(20,30,0.3,pelat), 0,0,-4.2);
[-8.8,8.8].forEach(x => [-13.8,13.8].forEach(y => {
  add(silinder(0.55,0.4,krom), x,y,-3.9);
  add(silinder(0.6,1.6,gelap), x,y,-4.9);
}));
// PCB bolong 15 x 9 cm (mendatar), 1782 lubang = 54 kolom x 33 baris
const kanvas = document.createElement('canvas');
kanvas.width = 1500; kanvas.height = 900;
const k2 = kanvas.getContext('2d');
k2.fillStyle = '#12803f';
k2.fillRect(0, 0, 1500, 900);
function titikPcb(x, y, r, warna){
  k2.fillStyle = warna; k2.beginPath(); k2.arc(x, y, r, 0, 7); k2.fill();
}
for (let kol = 0; kol < 54; kol++) for (let bar = 0; bar < 33; bar++) {
  const x = 77 + kol*25.4, y = 43.6 + bar*25.4;
  titikPcb(x, y, 8.5, '#d9dcd2');
  titikPcb(x, y, 4, '#14251a');
}
const tekstur = new THREE.CanvasTexture(kanvas);
tekstur.anisotropy = renderer.capabilities.getMaxAnisotropy();
const tepi = mat(0x0f6b35);
const muka = new THREE.MeshStandardMaterial({map:tekstur, roughness:0.55});
tandai('pcb');
add(new THREE.Mesh(new THREE.BoxGeometry(15,9,0.16), [tepi,tepi,tepi,tepi,muka,tepi]), 0,8.5,-3.4);
[-7.2,7.2].forEach(x => [4.3,12.7].forEach(y => {
  add(silinder(0.22,0.65,krom), x,y,-3.75);   // spacer
  add(silinder(0.2,0.2,krom), x,y,-3.25);   // kepala sekrup
}));

// Stopkontak 4 lubang di paling bawah
tandai('soket');
const krem = mat(0xeeead6, 0.45, 0);
const soket = new THREE.Group();
soket.position.set(0, -12, -4.05);
box.add(soket);
add(balok(18,5,2.8,krem), 0,0,1.4, soket);
[-6.4,-2.45,1.5,5.45].forEach(x => {
  add(silinder(1.8,0.1,mat(0xc9c5b0)), x,0,2.82, soket);        // cekungan
  add(new THREE.Mesh(new THREE.TorusGeometry(1.82,0.14,8,40), krem), x,0,2.87, soket);
  [-0.75,0.75].forEach(dx => add(silinder(0.3,0.12,gelap), x+dx,0,2.88, soket));
  [-1.55,1.55].forEach(dy => add(balok(0.45,0.4,0.2,krom), x,dy,2.9, soket)); // arde
});
add(balok(0.55,1.8,0.2,mat(0xc62828)), 8.15,0,2.85, soket);      // lampu indikator

// Tutup lubang kabel di dasar
tandai(null);
add(balok(9,0.3,3.5,pelat), 0,-16.95,0);

// Atap miring: panjang 30, dalam 17, menjorok ke depan
const profil = new THREE.Shape();
profil.moveTo(-6, 17.5);   // (z, y)
profil.lineTo(11, 17.5);
profil.lineTo(11, 20.5);
profil.lineTo(-6, 22);
profil.closePath();
const atapGeo = new THREE.ExtrudeGeometry(profil, {depth:30, bevelEnabled:false});
atapGeo.rotateY(-Math.PI/2);
add(new THREE.Mesh(atapGeo, cat), 15,0,0);

// Pintu dalam: engsel di kanan, kunci di kiri
const engsel = new THREE.Group();
engsel.position.set(9.3, 0, 6);
box.add(engsel);
add(balok(18.7,28.7,0.6,cat), -9.35,0,0, engsel);
[-14,14].forEach(y => add(balok(17,0.5,0.6,catDalam), -9.35,y,-0.55, engsel));
[-17.9,-0.8].forEach(x => add(balok(0.5,28.5,0.6,catDalam), x,0,-0.55, engsel));
[-10,10].forEach(y => add(new THREE.Mesh(new THREE.CylinderGeometry(0.45,0.45,3,16), gelap), 0,y,0.2, engsel));

// Kunci camlock
add(silinder(1.3,0.5,krom), -16.4,0,0.5, engsel);
const inti = new THREE.Group();
inti.position.set(-16.4, 0, 0.8);
engsel.add(inti);
add(silinder(0.85,0.3,krom), 0,0,0, inti);
add(balok(0.25,1.1,0.1,gelap), 0,0,0.18, inti);
const lidah = new THREE.Group();
lidah.position.set(-16.4, 0, -1.2);
engsel.add(lidah);
add(balok(3.6,1.1,0.3,krom), -1.4,0,0, lidah);
add(silinder(0.7,1.2,krom), 0,0,0.4, lidah);

// 3 pompa dosing peristaltik: kepala di depan pintu, motor di belakang pintu
const bening = new THREE.MeshStandardMaterial({color:0xeef6fa, roughness:0.1, transparent:true, opacity:0.35, depthWrite:false});
const putih = mat(0xf4f4ef, 0.4, 0);
const selang = new THREE.MeshStandardMaterial({color:0xffffff, roughness:0.25, transparent:true, opacity:0.75});
const merah = mat(0xd32f2f, 0.5, 0), hitam = mat(0x151515, 0.5, 0);
const vec = p => new THREE.Vector3(...p);
function pipa(titik, r, m, induk){
  const kurva = new THREE.CatmullRomCurve3(titik.map(vec), false, 'centripetal');
  return add(new THREE.Mesh(new THREE.TubeGeometry(kurva, 48, r, 8), m), 0,0,0, induk);
}
const kabel = []; // bagian lentur: dari sisi engsel ke PCB
[-14.95,-9.35,-3.75].forEach((cx, i) => {
tandai('pompa'+(i+1));
  const cy = -7;
  // dudukan, rotor 3 roller, dan tutup bening
  add(silinder(2.3,0.5,putih), cx,cy,0.55, engsel);
  add(silinder(0.7,1.5,putih), cx,cy,1.4, engsel);
  for (let n = 0; n < 3; n++) {
    const a = n*Math.PI*2/3 + Math.PI/2;
    add(silinder(0.75,1,putih), cx+Math.cos(a), cy+Math.sin(a), 1.3, engsel);
  }
  add(silinder(2.2,1.7,bening), cx,cy,1.65, engsel).castShadow = false;
  [[-1.8,1.8],[1.8,1.8],[-1.8,-1.8]].forEach(([dx,dy]) => {
    add(silinder(0.55,0.4,bening), cx+dx,cy+dy,0.6, engsel);
    add(silinder(0.3,0.3,krom), cx+dx,cy+dy,0.9, engsel);
  });
  // dua selang turun ke bawah
  [-1,1].forEach(sisi => pipa([[cx+sisi*1.2,cy-0.8,1.6], [cx+sisi*1.1,cy-2.8,1.6],
    [cx+sisi*0.8,cy-5,1.4], [cx+sisi*0.8,cy-10,1.4]], 0.34, selang, engsel));
  // motor DC di belakang pintu
  add(silinder(1.6,0.8,gelap), cx,cy,-0.7, engsel);
  add(silinder(1.4,3.4,krom), cx,cy,-2.8, engsel);
  add(silinder(1.1,0.3,hitam), cx,cy,-4.65, engsel);
  // VCC (merah) dan GND (hitam) tiap motor
tandai(null,['pompa'+(i+1),'mosfet'+(i+1)]);
  [[-0.5,merah],[0.5,hitam]].forEach(([dx,m], j) => {
    const k = i*2 + j, y = -1.2 - k*0.35;
    add(balok(0.3,0.5,0.4,krom), cx+dx,cy,-4.95, engsel);
    siku([[cx+dx,cy,-5.1], [cx+dx,y,-5.1], [cx+dx,y,-1], [-1.2,y,-1]], 0.11, m, engsel);
    const lentur = new THREE.Group();
    box.add(lentur);
    kabel.push({grup:lentur, m, y, k, ux: 1.9 + i*2.1 + (j-0.5)*0.6});
  });
});
tandai(null);
let sudutKabel = null;
function aturKabel(){
  if (engsel.rotation.y === sudutKabel) return;
  sudutKabel = engsel.rotation.y;
  engsel.updateMatrix();
  kabel.forEach(({grup, m, y, k, ux}) => {
    const n = Math.floor(k/2)+1; tandai(null, ['pompa'+n,'mosfet'+n]);
    grup.children.slice().forEach(o => { o.geometry.dispose(); grup.remove(o); });
    const a = vec([-1.2,y,-1]).applyMatrix4(engsel.matrix);
    const x = 9.2 - k*0.22, t = 3.9 - k*0.13, z = -1.4;
    siku([a.toArray(), [x,a.y,a.z], [x,a.y,z], [x,t,z], [ux,t,z], [ux,t,-2.75], [ux,4.5,-2.75]], 0.11, m, grup);
  });
  kabelLampu.forEach(({grup, w, y, ty, k}) => {
    tandai(null, k===3 ? ['lampuM','lampuK','lampuH','driver'] : [['lampuH','lampuK','lampuM'][k],'driver']);
    grup.children.slice().forEach(o => { o.geometry.dispose(); grup.remove(o); });
    const a = vec([-1.2,y,-1]).applyMatrix4(engsel.matrix);
    const x = 9.3 - k*0.2, z = 3.9 + k*0.2;
    siku([a.toArray(), [x,a.y,a.z], [x,a.y,z], [x,ty,z], [11.2,ty,z], [11.2,ty,2.7]], 0.09, w, grup);
  });
  kabelLcd.forEach(({grup, w, y, k, nama}) => {
    grup.children.slice().forEach(o => { o.geometry.dispose(); grup.remove(o); });
    tandai(null,['lcd','esp1']);
    const a = vec([-1.2,y,-1]).applyMatrix4(engsel.matrix);
    const [px,py] = pin(1,nama), x = 8.9-k*0.16, z = -0.55-k*0.07, ty = 7.8+k*0.1;
    siku([a.toArray(), [x,a.y,a.z], [x,a.y,z], [x,ty,z], [px,ty,z], [px,py,z], [px,py,-2.4]], 0.07, w, grup);
  });
  tandai(null);
  if (wiringAktif) redupkan(wiringAktif);
}

// 3 pilot lamp 22 mm: merah, kuning, hijau
[[-14.35,0xe81c1c],[-9.35,0xffc400],[-4.35,0x14c43c]].forEach(([x,warna]) => {
tandai(['lampuM','lampuK','lampuH'][[-14.35,-9.35,-4.35].indexOf(x)]);
  const lensa = new THREE.MeshStandardMaterial({color:warna, emissive:warna, emissiveIntensity:0.35, roughness:0.25});
  add(silinder(1.45,0.7,hitam), x,9,0.65, engsel);   // cincin depan
  add(silinder(1.1,0.5,lensa), x,9,1.15, engsel);    // lensa
  const kubah = new THREE.Mesh(new THREE.SphereGeometry(1.1,32,12,0,Math.PI*2,0,Math.PI/2), lensa);
  kubah.rotation.x = Math.PI/2;
  kubah.scale.y = 0.25;
  add(kubah, x,9,1.4, engsel);
  add(silinder(1.1,3.2,hitam), x,9,-1.9, engsel);    // badan di belakang pintu
  [-0.5,0.5].forEach(dx => add(balok(0.3,0.7,0.6,krom), x+dx,9,-3.8, engsel));
});

// LCD I2C 16x2 (modul 8 x 3,6 cm) di bawah pilot lamp
tandai('lcd');
const layar = document.createElement('canvas');
layar.width = 1024; layar.height = 232;
const k3 = layar.getContext('2d');
k3.font = 'bold 70px "Courier New", monospace';
k3.textAlign = 'center'; k3.textBaseline = 'middle';
const teksturLcd = new THREE.CanvasTexture(layar);
teksturLcd.anisotropy = renderer.capabilities.getMaxAnisotropy();
// Animasi mengetik: baris 1, lalu baris 2, tahan sebentar, ulangi
const barisLcd = ['  SMART GREEN', '     HOUSE'];
const urutan = []; // [baris, kolom] yang diketik satu per satu
barisLcd.forEach((teks, b) => [...teks].forEach((h, i) => {
  if (urutan.length || h !== ' ') urutan.push([b, i]);
}));
let waktuLcd = 0, kunciLcd = '';
function animasiLcd(dt){
  if (sim.aktif && nyala) {
    const teks = [`pH:${sim.ph.toFixed(2)} TDS:${Math.round(sim.tds)}`, sim.pompa ? 'POMPA AIR: ON' : 'POMPA AIR: OFF'];
    if (kunciLcd === teks.join()) return;
    kunciLcd = teks.join();
    k3.fillStyle = '#1238d6'; k3.fillRect(0,0,1024,232); k3.fillStyle = '#f2f7ff';
    teks.forEach((t,b) => [...t.slice(0,16)].forEach((h,n) => k3.fillText(h, 62+n*60, 68+b*100)));
    teksturLcd.needsUpdate = true;
    return;
  }
  waktuLcd = (waktuLcd + dt) % (urutan.length*0.18 + 3);
  const jumlah = Math.min(urutan.length, Math.floor(waktuLcd/0.18));
  const kedip = Math.floor(waktuLcd*2.5) % 2 === 0;
  if (kunciLcd === jumlah + '-' + kedip) return; // gambar ulang hanya jika berubah
  kunciLcd = jumlah + '-' + kedip;
  k3.fillStyle = '#1238d6'; k3.fillRect(0,0,1024,232);
  const tampil = new Set(urutan.slice(0, jumlah).map(([b,i]) => b + ':' + i));
  const kursor = urutan[Math.min(jumlah, urutan.length-1)];
  barisLcd.forEach((teks, b) => {
    for (let i = 0; i < 16; i++) {
      const x = 32 + i*60, y = 22 + b*100;
      k3.fillStyle = '#2449e0'; k3.fillRect(x+3, y, 54, 88);
      k3.fillStyle = '#f2f7ff';
      if (tampil.has(b + ':' + i)) k3.fillText(teks[i], x+30, y+46);
      else if (kedip && jumlah < urutan.length && kursor[0] === b && kursor[1] === i)
        k3.fillRect(x+6, y+76, 48, 9); // kursor
    }
  });
  teksturLcd.needsUpdate = true;
}
const lcd = new THREE.Group();
lcd.position.set(-9.35, 4, 0.3);
engsel.add(lcd);
add(balok(8,3.6,0.16,mat(0x17864a)), 0,0,-0.8, lcd);       // PCB hijau di dalam pintu
add(balok(7.2,2.45,0.6,gelap), 0,-0.1,0.2, lcd);           // bingkai layar, menonjol di depan
add(new THREE.Mesh(new THREE.PlaneGeometry(6.6,1.5),
  new THREE.MeshBasicMaterial({map:teksturLcd})), 0,-0.1,0.51, lcd).castShadow = false;
[-3.7,3.7].forEach(x => [-1.5,1.5].forEach(y => add(silinder(0.2,0.2,krom), x,y,-0.95, lcd)));
for (let i = 0; i < 16; i++) add(silinder(0.08,0.2,krom), -3+i*0.254,1.5,-0.95, lcd); // pin header
add(balok(4.2,1.9,0.16,hitam), -1,0.6,-1.4, lcd);          // backpack I2C di belakang pintu

// LCD kedua (monitor listrik PZEM) di dinding kanan: layar di luar, PCB di dalam
tandai('lcd2');
const layar2 = document.createElement('canvas');
layar2.width = 1024; layar2.height = 232;
const k4 = layar2.getContext('2d');
k4.font = 'bold 70px "Courier New", monospace';
k4.textAlign = 'center'; k4.textBaseline = 'middle';
const teksturPzem = new THREE.CanvasTexture(layar2);
teksturPzem.anisotropy = renderer.capabilities.getMaxAnisotropy();
const lcd2 = new THREE.Group();
lcd2.position.set(12.2, 4, 0);
lcd2.rotation.y = Math.PI/2;
box.add(lcd2);
add(balok(8,3.6,0.16,mat(0x17864a)), 0,0,-0.6, lcd2);
add(balok(7.2,2.45,0.6,gelap), 0,-0.1,0.4, lcd2);
add(new THREE.Mesh(new THREE.PlaneGeometry(6.6,1.5),
  new THREE.MeshBasicMaterial({map:teksturPzem})), 0,-0.1,0.71, lcd2).castShadow = false;
[-3.7,3.7].forEach(x => [-1.5,1.5].forEach(y => add(silinder(0.2,0.2,krom), x,y,-0.75, lcd2)));
add(balok(4.2,1.9,0.16,hitam), -1,0.6,-1.2, lcd2);

// Angka simulasi, diperbarui tiap 1 detik
let waktuPzem = 1;
function animasiPzem(dt){
  waktuPzem += dt;
  if (waktuPzem < 1) return;
  waktuPzem = 0;
  const v = 219 + Math.random()*3, i = sim.aktif ? sim.watt/v : 0.43 + Math.random()*0.04;
  const baris = [`V:${v.toFixed(1)}V I:${i.toFixed(2)}A`, `P:${Math.round(v*i)}W E:1.25kWh`];
  k4.fillStyle = '#1238d6'; k4.fillRect(0,0,1024,232);
  baris.forEach((teks, b) => {
    for (let n = 0; n < 16; n++) {
      const x = 32 + n*60, y = 22 + b*100;
      k4.fillStyle = '#2449e0'; k4.fillRect(x+3, y, 54, 88);
      k4.fillStyle = '#f2f7ff'; k4.fillText(teks[n] || ' ', x+30, y+46);
    }
  });
  teksturPzem.needsUpdate = true;
}

// Saklar rocker ON/OFF merah di bagian paling bawah dinding kanan
tandai('saklar');
const saklar = new THREE.Group();
saklar.position.set(12.5, -13.5, 0);
saklar.rotation.y = Math.PI/2;
box.add(saklar);
add(balok(2.6,3.4,0.4,hitam), 0,0,0.2, saklar);
add(balok(2,2.8,1.8,hitam), 0,0,-1.3, saklar);             // badan di dalam box
const tuas = new THREE.Group();
tuas.position.z = 0.55;
saklar.add(tuas);
add(balok(1.8,2.6,0.6,mat(0xe01818,0.3,0)), 0,0,0, tuas);
add(balok(0.18,0.7,0.05,putih), 0,0.65,0.32, tuas);        // tanda I
add(new THREE.Mesh(new THREE.TorusGeometry(0.3,0.08,8,24), putih), 0,-0.65,0.32, tuas); // tanda O
let inspeksi = false;
let nyala = false, tunda = null, mulaiLampu = null;
const lampu = []; // urutan: merah, kuning, hijau
engsel.children.forEach(o => {
  const m = o.material;
  if (m && m.emissive && m.emissive.getHex() && !lampu.some(l => l.m === m)) {
    const cahaya = new THREE.PointLight(m.color.getHex(), 0, 9);
    cahaya.position.set(o.position.x, 9, 2.6); engsel.add(cahaya);
    lampu.push({m, cahaya, warna:m.color.clone()});
  }
});
function setLampu(i, on){
  const l = lampu[i];
  l.m.emissiveIntensity = on ? 1 : 0;
  l.m.color.copy(l.warna).multiplyScalar(on ? 1 : 0.35);
  l.cahaya.intensity = on ? 1.6 : 0;
}
const layarLcd = [];
[lcd, lcd2].forEach(g => g.traverse(o => { if (o.material && o.material.isMeshBasicMaterial) layarLcd.push(o.material); }));
function terapkanDaya(){
  tuas.rotation.x = nyala ? 0.18 : -0.18;
}
function setAlat(on){ layarLcd.forEach(m => m.color.set(on ? 0xffffff : 0x0a0d14)); }
terapkanDaya(); setAlat(false); [0,1,2].forEach(i => setLampu(i, false));
// bunyi "klik" saklar dulu, 0,35 detik kemudian alat menyala
function toggleSaklar(senyap){
  nyala = !nyala;
  terapkanDaya();
  if (senyap !== true) klikSaklar();
  clearTimeout(tunda); hentikanBunyi(); if (!nyala) hentikanDosis(); mulaiLampu = null;
  [0,1,2].forEach(i => setLampu(i, false));
  const tb = document.getElementById('daya');
  namai(tb, nyala ? 'Alat: nyala' : 'Alat: mati');
  tb.setAttribute('aria-pressed', nyala);
  if (!nyala) return setAlat(false);
  tunda = setTimeout(() => { setAlat(true); waktuLcd = 0; if (senyap !== true) bunyikanNokia(); mulaiLampu = performance.now() + 50; }, 350);
}
// lampu: tiap nada pindah merah > kuning > hijau, lalu kedip 4x, lalu mati
function animasiLampu(){
  if (mulaiLampu === null) return;
  let t = (performance.now() - mulaiLampu)/1000, aktif = [];
  if (t < 0) return;
  let i = 0;
  while (i < nada.length && t >= nada[i][1]*0.167) t -= nada[i++][1]*0.167;
  if (i < nada.length) { if (t < nada[i][1]*0.167*0.9) aktif = [i % 3]; }
  else if (t < 1.6) { if (t % 0.4 >= 0.2) aktif = [0,1,2]; }
  else mulaiLampu = null;
  [0,1,2].forEach(n => setLampu(n, aktif.includes(n)));
}

// Buzzer pasif (1 buah) tepat di atas saklar
tandai('buzzer1');
add(silinder(1.15,1,hitam), 12.9,-9.4,0).rotation.y = Math.PI/2;
add(silinder(0.28,0.06,karet), 13.42,-9.4,0).rotation.y = Math.PI/2;
[-0.4,0.4].forEach(z => add(balok(1.2,0.12,0.12,krom), 11.6,-9.4,z)); // kaki di dalam box
// Nada dering Nokia (melodi "Gran Vals"): [frekuensi Hz, panjang dalam not 1/8]
const nada = [[659,1],[587,1],[370,2],[415,2], [554,1],[494,1],[294,2],[330,2],
              [494,1],[440,1],[277,2],[330,2], [440,4]];
let audio = null, osilator = [];
function siapAudio(){
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return false;
  audio = audio || new Ctx();
  audio.resume();
  return true;
}
// derau pendek tersaring: dipakai untuk klik, kunci, dan hentakan pintu
function ketuk(tunggu, frek, lama, keras, tipe='bandpass'){
  const n = Math.ceil(audio.sampleRate*lama), buf = audio.createBuffer(1, n, audio.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random()*2-1)*Math.pow(1-i/n, 4);
  const s = audio.createBufferSource(), f = audio.createBiquadFilter(), g = audio.createGain();
  s.buffer = buf; f.type = tipe; f.frequency.value = frek; g.gain.value = keras;
  s.connect(f); f.connect(g); g.connect(audio.destination);
  s.start(audio.currentTime + tunggu);
}
function klikSaklar(){
  if (!siapAudio()) return;
  ketuk(0, 2500, 0.03, 1.2); ketuk(0.045, 900, 0.05, 0.9);
}
let bunyiEngsel = null;
function derit(tunggu, lama, naik){
  const o = audio.createOscillator(), f = audio.createBiquadFilter(), g = audio.createGain();
  const t = audio.currentTime + tunggu;
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(naik ? 55 : 120, t);
  o.frequency.linearRampToValueAtTime(naik ? 120 : 55, t + lama);
  f.type = 'bandpass'; f.frequency.value = 950; f.Q.value = 7;
  const serak = Float32Array.from({length:40}, (_, i) => i === 0 || i === 39 ? 0 : 0.08 + Math.random()*0.3);
  g.gain.value = 0; g.gain.setValueCurveAtTime(serak, t, lama);
  o.connect(f); f.connect(g); g.connect(audio.destination);
  o.start(t); o.stop(t + lama);
  bunyiEngsel = o;
}
function suaraPintu(buka){
  if (!siapAudio()) return;
  if (bunyiEngsel) { bunyiEngsel.stop(); bunyiEngsel = null; }
  if (buka) { ketuk(0.05, 3000, 0.04, 0.8); ketuk(0.25, 1600, 0.06, 0.9); derit(0.35, 0.9, true); }
  else { derit(0, 0.9, false); ketuk(0.95, 180, 0.25, 2.5, 'lowpass'); ketuk(1.15, 2200, 0.05, 0.9); }
}
function hentikanBunyi(){
  osilator.forEach(o => o.stop());
  osilator = [];
}
function bunyikanNokia(){
  if (!siapAudio()) return;
  hentikanBunyi();
  let t = audio.currentTime + 0.05;
  nada.forEach(([f, p]) => {
    const o = audio.createOscillator(), g = audio.createGain();
    const lama = p*0.167;
    o.type = 'square'; // karakter suara buzzer
    o.frequency.value = f;
    g.gain.value = 0.08;
    o.connect(g); g.connect(audio.destination);
    o.start(t); o.stop(t + lama*0.9);
    osilator.push(o);
    t += lama;
  });
  [0.2, 0.45].forEach(jeda => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'square'; o.frequency.value = 2000; g.gain.value = 0.07;
    o.connect(g); g.connect(audio.destination);
    o.start(t + jeda); o.stop(t + jeda + 0.12);
    osilator.push(o);
  });
}

// 2 ESP32 + expansion shield di PCB; jack power menghadap ke luar (bertolakan)
const cap = document.createElement('canvas');
cap.width = cap.height = 256;
const k5 = cap.getContext('2d');
k5.fillStyle = '#c9ccd0'; k5.fillRect(0,0,256,256);
k5.fillStyle = '#333'; k5.textAlign = 'center';
k5.font = 'bold 30px sans-serif'; k5.fillText('ESP-WROOM-32', 128, 120);
k5.font = '24px sans-serif'; k5.fillText('WiFi + BT', 128, 160);
const logamEsp = new THREE.MeshStandardMaterial({map:new THREE.CanvasTexture(cap), roughness:0.4, metalness:0.4});
const papan = mat(0x17191c, 0.6), kuning = mat(0xf2c218);
[-3.8, 3.8].forEach((cx, idx) => {
tandai('esp'+(idx+1));
  const u = new THREE.Group();
  u.position.set(cx, 10.2, -3.32);
  if (idx === 1) u.rotation.z = Math.PI;   // papan kanan diputar 180°
  box.add(u);
  add(balok(6.8,5.4,0.16,papan), 0,0,0.45, u);
  [-3.1,3.1].forEach(x => [-2.4,2.4].forEach(y => add(silinder(0.2,0.6,krom), x,y,0.3, u)));
  // header G-V-S di bawah shield
  for (let n = 0; n < 15; n++) [-1.6,-1.95,-2.3].forEach(y => {
    add(balok(0.24,0.24,0.25,hitam), -2+n*0.29,y,0.65, u);
    add(balok(0.07,0.07,0.55,kuning), -2+n*0.29,y,1.0, u);
  });
  // papan ESP32 DevKit di atas soket
  [-0.9,1.9].forEach(y => add(balok(4.5,0.3,0.7,hitam), 0.3,y,0.85, u));
  add(balok(5.2,2.9,0.16,papan), 0.3,0.5,1.3, u);
  for (let n = 0; n < 15; n++) [-0.75,1.75].forEach(y =>
    add(silinder(0.09,0.12,kuning), -1.7+n*0.29,y,1.42, u));
  add(balok(2.4,1.8,0.3,logamEsp), 1.6,0.5,1.53, u);
  add(balok(0.8,0.9,0.15,hitam), -0.4,0.5,1.45, u);        // chip USB
  add(balok(0.8,0.9,0.35,krom), -2.2,0.5,1.55, u);         // port USB-C
  [-0.2,1.2].forEach(y => add(balok(0.4,0.3,0.25,krom), -1.4,y,1.5, u)); // tombol
  // jack power DC di tepi luar
  add(balok(1.5,1.1,1.0,hitam), -2.85,1.95,1.03, u);
  const lubang = silinder(0.36,0.06,gelap);
  lubang.rotation.y = Math.PI/2;
  add(lubang, -3.62,1.95,1.05, u);
  const pin = silinder(0.1,0.1,krom);
  pin.rotation.y = Math.PI/2;
  add(pin, -3.66,1.95,1.05, u);
  add(balok(0.3,0.6,0.4,kuning), -2.9,0.3,0.75, u);        // jumper
});

// Raspberry Pi 5 (8,5 x 5,6 cm) di bawah PCB
tandai('pi');
const capPi = document.createElement('canvas');
capPi.width = capPi.height = 256;
const k6 = capPi.getContext('2d');
k6.fillStyle = '#c9ccd0'; k6.fillRect(0,0,256,256);
k6.fillStyle = '#222'; k6.textAlign = 'center'; k6.font = 'bold 34px sans-serif';
k6.fillText('Raspberry Pi 5', 128, 138);
const socPi = new THREE.MeshStandardMaterial({map:new THREE.CanvasTexture(capPi), metalness:0.4, roughness:0.4});
const pi = new THREE.Group();
pi.position.set(-0.5, -1.5, -3.4);
box.add(pi);
add(balok(8.5,5.6,0.16,mat(0x0f7a46)), 0,0,0, pi);
[-3.9,1.9].forEach(x => [-2.45,2.45].forEach(y => add(silinder(0.22,0.7,krom), x,y,-0.3, pi)));
add(balok(1.9,1.9,0.3,socPi), -1.2,0,0.23, pi);              // prosesor
add(balok(1,1.3,0.2,hitam), 1,0.1,0.18, pi);                 // RAM
add(balok(5.1,0.5,0.4,hitam), -0.9,2.4,0.28, pi);            // header GPIO 40 pin
for (let n = 0; n < 20; n++) [2.27,2.53].forEach(y =>
  add(balok(0.07,0.07,0.45,kuning), -3.3+n*0.254,y,0.65, pi));
[1.65,0].forEach(y => add(balok(1.8,1.45,1.5,krom), 3.6,y,0.83, pi));  // USB 3.0 & 2.0
add(balok(2.1,1.6,1.35,krom), 3.45,-1.8,0.76, pi);           // Ethernet
add(balok(0.9,0.75,0.35,krom), -3.1,-2.55,0.25, pi);         // USB-C daya
[-1.6,-0.2].forEach(x => add(balok(0.65,0.75,0.3,krom), x,-2.55,0.23, pi)); // micro HDMI

// Kabel lurus dengan belokan siku
tandai(null);
function siku(titik, r, m, induk){
  const atas = new THREE.Vector3(0,1,0);
  for (let n = 1; n < titik.length; n++) {
    const a = vec(titik[n-1]), b = vec(titik[n]), d = b.clone().sub(a), p = d.length();
    if (p < 0.01) continue;
    const ruas = new THREE.Mesh(new THREE.CylinderGeometry(r,r,p,8), m);
    ruas.quaternion.setFromUnitVectors(atas, d.normalize());
    const c = a.add(b).multiplyScalar(0.5);
    add(ruas, c.x,c.y,c.z, induk);
    add(new THREE.Mesh(new THREE.SphereGeometry(r,8,6), m), ...titik[n], induk);
  }
}
const karetHitam = mat(0x0d0d0f, 0.55, 0);
function colokan(x,y,z,w,h){ add(balok(w,h,0.6,karetHitam), x,y,z); }
const biru = mat(0x1457c9, 0.45, 0), perak = mat(0xd5d9dc, 0.3, 0.8), pcbBiru = mat(0x0b3f8f, 0.55);
const hijau = mat(0x1d9a4a), coklat = mat(0x8a4b22), kKuning = mat(0xf2c218), kHijau = mat(0x22b455);
function terminal(x,y,z,w,m=biru){
  add(balok(w,0.9,0.9,m), x,y,z);
  [-0.22,0.22].forEach(dx => add(silinder(0.17,0.08,perak), x+dx,y,z+0.48));
}

// Kabel USB lewat tepi box supaya tidak menutupi komponen
tandai(null,['esp1','esp2','pi']);
colokan(-6.9,10.7,-1.77,1.1,0.7); colokan(6.9,9.7,-1.77,1.1,0.7);
colokan(4.65,0.15,-2.3,1.1,0.8); colokan(4.65,-1.5,-2.3,1.1,0.8);
tandai(null,['esp1','pi']);
siku([[-7.4,10.7,-1.77], [-9.5,10.7,-1.77], [-9.5,14.3,-1.77], [9.8,14.3,-1.77],
  [9.8,0.15,-1.77], [9.8,0.15,-2.3], [5.2,0.15,-2.3]], 0.2, karetHitam);
tandai(null,['esp2','pi']);
siku([[7.4,9.7,-1.77], [8.6,9.7,-1.77], [8.6,9.7,-2.3], [8.6,-1.5,-2.3], [5.2,-1.5,-2.3]], 0.2, karetHitam);

// Adaptor Raspberry Pi
tandai('adaptorPi');
add(balok(3,3.6,2.8,putih), -6.4,-12,0.25);
tandai(null,['adaptorPi','pi']);
colokan(-6.4,-9.85,0.25,0.7,0.7); colokan(-3.6,-4.9,-3.15,0.8,1.1);
siku([[-6.4,-9.6,0.25], [-6.4,-5.6,0.25], [-6.4,-5.6,-3.15], [-3.6,-5.6,-3.15], [-3.6,-5.1,-3.15]], 0.18, karetHitam);

// Stepdown XL4015
tandai('adaptor12');
add(balok(3,3.6,2.8,hitam), -2.45,-12,0.25);
tandai('adaptor6');
add(balok(3,3.6,2.8,putih), 1.5,-12,0.25);   // adaptor 6 V pompa dosing
// 3 MOSFET D4184 di pelat (tidak di PCB): terminal di atas, pin sinyal di bawah
const mx = [3.4, 5.6, 7.8];
mx.forEach((x,i) => {
tandai('mosfet'+(i+1));
  add(balok(1.8,3.4,0.16,pcbBiru), x,-6.6,-3.5);
  terminal(x-0.45,-5.35,-3,0.85); terminal(x+0.45,-5.35,-3,0.85);
  [-0.45,0.45].forEach(dx => add(balok(0.65,0.65,0.25,hitam), x+dx,-6.6,-3.3));
  [-0.13,0.13].forEach(dx => add(silinder(0.08,0.45,perak), x+dx,-7.95,-3.2));
  // adaptor 6 V -> VIN
tandai(null,['adaptor6','mosfet'+(i+1)]);
  [[-0.2,merah,0],[0.2,hitam,0.3]].forEach(([d,m,t]) => {
    siku([[1.5+d,-10.2,0.25], [1.5+d,-9.3+d,0.25], [1.5+d,-9.3+d,-1.8-t], [1.5+d,-4.2-t,-1.8-t],
      [x-0.45+d,-4.2-t,-1.8-t], [x-0.45+d,-5.1,-1.8-t], [x-0.45+d,-5.1,-2.6]], 0.09, m);
  });
  // OUT -> terminal block motor di PCB
tandai(null,['mosfet'+(i+1),'pompa'+(i+1)]);
  const tx = 1.9 + i*2.1;
  [[-0.14,merah],[0.14,hitam]].forEach(([d,m]) => {
    const t = 2.1 + i*0.3 + d;
    siku([[x+0.45+d,-5.1,-2.6], [x+0.45+d,-5.1,-0.9], [x+0.45+d,t,-0.9], [tx+d,t,-0.9],
      [tx+d,t,-3], [tx+d,4.5,-3]], 0.09, m);
  });
  terminal(tx,4.95,-2.8,1.1);
  // dioda 1N4007: garis perak (katoda) di sisi OUT+
tandai('mosfet'+(i+1));
  const badan = silinder(0.22,0.75,hitam), garis = silinder(0.23,0.14,perak);
  badan.rotation.y = garis.rotation.y = Math.PI/2;
  add(badan, tx,6,-3); add(garis, tx-0.24,6,-3);
  [-1,1].forEach(k => siku([[tx+k*0.37,6,-3], [tx+k*0.45,6,-3], [tx+k*0.45,5.3,-3]], 0.05, perak));
});

// Jumper Dupont: pin J1 MOSFET -> header di lubang PCB -> ESP32 #1
mx.forEach((x,i) => [[-0.13,kKuning],[0.13,hitam]].forEach(([d,m],j) => {
tandai(null,['mosfet'+(i+1),'esp1']);
  const k = i*2+j, hx = 2 + k*0.6, lx = 9.5 - k*0.12, y0 = -8.7 - k*0.1, z = -0.3 - k*0.06;
  siku([[x+d,-8,-3], [x+d,y0,-3], [x+d,y0,z], [lx,y0,z], [lx,7.1,z], [hx,7.1,z], [hx,7.1,-2.7]], 0.08, m);
  add(silinder(0.09,0.9,perak), hx,7.1,-2.95);
  add(balok(0.25,0.25,0.7,karetHitam), hx,7.1,-2.6);
  const [px,py] = pin(1, j ? 'GND' : ['25','26','33'][i]), zz = -1.5 - k*0.08, ty = 7.25 + k*0.05;
  siku([[hx,7.1,-2.4], [hx,ty,-2.4], [hx,ty,zz], [px,ty,zz], [px,py,zz], [px,py,-2.2]], 0.08, m);
  add(balok(0.25,0.25,0.6,karetHitam), px,py,-2.15);
}));

// PZEM-004T V4.0 di sisa PCB bagian bawah
const kasus = new THREE.MeshStandardMaterial({color:0x35d6e8, roughness:0.15, transparent:true, opacity:0.3, depthWrite:false});
tandai('pzem');
add(balok(7,2.8,0.16,hijau), -3.2,5.55,-3.1);
add(balok(7.4,3,1.3,kasus), -3.2,5.55,-2.6).castShadow = false;
[-4.4,-3.4,-2.4].forEach(x => add(silinder(0.35,0.6,perak), x,4.9,-2.75));
add(balok(1.2,1.2,0.3,hitam), -2.6,6,-2.9); add(balok(0.8,0.8,0.25,hitam), -4.3,6.1,-2.9);
const tPzem = [6.6, 5.9, 5.2, 4.5]; // L, N, CT, CT
tPzem.forEach(y => { add(balok(0.8,0.65,0.8,hijau), -6.5,y,-2.6); add(silinder(0.2,0.1,perak), -6.5,y,-2.15); });
add(balok(0.6,2,0.8,putih), 0.1,5.55,-2.6);

// TTL PZEM -> ESP32 #2 lewat celah di antara kedua ESP32
tandai(null,['pzem','esp2']);
[[merah,'3V3'],[kKuning,'TX2'],[kHijau,'RX2'],[hitam,'GND']].forEach(([m,nama],k) => {
  const [px,py] = pin(2, nama);
  const y = 6.2 - k*0.4, gx = 0.36 - k*0.22, z = -2 + k*0.12;
  siku([[0.4,y,-2.5], [gx+0.25,y,-2.5], [gx+0.25,y,z], [gx,y,z], [gx,py,z], [px,py,z], [px,py,-2.2]], 0.08, m);
});

// Cincin HCT (CT) di pelat kiri, lubangnya tegak
tandai('hct');
[[-8.6,-1.9,0.6,2.2],[-6.4,-1.9,0.6,2.2],[-7.5,-3.2,1.6,0.4],[-7.5,-0.6,1.6,0.4]].forEach(([x,z,w,d]) =>
  add(balok(w,2.4,d,hitam), x,-1,z-0.0));
tandai(null,['hct','pzem']);
[[-0.15,merah],[0.15,hitam]].forEach(([d,m],n) => {
  const y = tPzem[2+n], lx = -7.6 + d;
  siku([[lx,0.2,-3.2], [lx,3+d,-3.2], [lx,3+d,-2.6], [lx,y,-2.6], [-6.8,y,-2.6]], 0.08, m);
});

// AC 220 V: kabel colokan -> saklar 2 kutub -> PZEM / stopkontak
tandai('saklar');
[[-0.5,0.7],[0.5,0.7],[-0.5,-0.7],[0.5,-0.7]].forEach(([x,y]) => add(balok(0.25,0.5,0.5,perak), x,y,-2.4, saklar));
// masuk dari colokan ke 2 pin atas saklar
tandai(null,['saklar','soket']);
siku([[-0.5,-17,-1], [-0.5,-15.2,-1], [8.6,-15.2,-1], [8.6,-12.8,-1], [8.6,-12.8,0.5], [10.1,-12.8,0.5]], 0.2, coklat);
siku([[0.5,-17,-1], [0.5,-15.6,-1], [9.2,-15.6,-1], [9.2,-12.8,-1], [9.2,-12.8,-0.5], [10.1,-12.8,-0.5]], 0.2, biru);
// keluar dari 2 pin bawah saklar; L (coklat) menembus HCT, N (biru) tidak
tandai(null,['saklar','pzem','hct','soket']);
siku([[10.1,-14.2,0.5], [7.6,-14.2,0.5], [7.6,-16,0.5], [7.6,-16,-1], [-7.5,-16,-1], [-7.5,-16,-1.9], [-7.5,2,-1.9],
  [-8.3,2,-1.9], [-8.3,tPzem[0],-1.9], [-6.8,tPzem[0],-1.9], [-6.8,tPzem[0],-2.3]], 0.2, coklat);
siku([[10.1,-14.2,-0.5], [8,-14.2,-0.5], [8,-16.4,-0.5], [8,-16.4,-1], [-9.7,-16.4,-1], [-9.7,tPzem[1],-1], [-6.6,tPzem[1],-1], [-6.6,tPzem[1],-2.3]], 0.2, biru);
// cabang ke stopkontak (beban)
siku([[-8.3,2,-1.9], [-8.9,2,-1.9], [-8.9,-9.4,-1.9], [-8.9,-9.4,-2.6]], 0.2, coklat);
siku([[-9.7,-9,-1], [-9.3,-9,-1], [-9.3,-9,-2.6], [-9.3,-9.6,-2.6]], 0.2, biru);

// 2 modul TDS + 1 modul pH di dinding dalam kiri, 3 kabel gland sejajar di dasar
const pcbHitam = mat(0x14161a, 0.6), kOranye = mat(0xf57c00);
const probeBiru = new THREE.MeshStandardMaterial({color:0x1597e5, roughness:0.15, transparent:true, opacity:0.7});
const tegak = (r,t,m,x,y,z) => add(new THREE.Mesh(new THREE.CylinderGeometry(r,r,t,16), m), x,y,z);
[
  {gx:-8, y:-1,    ph:false, sinyal:kKuning},  // TDS #1 -> GPIO35
  {gx:-5, y:-5.5,  ph:false, sinyal:kHijau},   // TDS #2 -> GPIO32
  {gx:-2, y:-10.5, ph:true,  sinyal:kOranye}   // pH PO  -> GPIO34
].forEach(({gx,y,ph,sinyal}, i) => {
  // modul menempel di dinding (lebar ke arah depan-belakang)
tandai(['tds1','tds2','ph'][i]);
  add(balok(0.16,3.2,4.2,ph ? hijau : pcbHitam), -11.7,y,0.5);
  [-0.6,0.8].forEach(z => add(balok(0.25,1.1,0.55,hitam), -11.5,y,z));
  if (ph) {
    add(silinder(0.55,1.4,krom), -11.15,y,2.6);                    // soket BNC
    [-0.7,0.3].forEach(z => add(balok(0.5,0.6,0.6,biru), -11.35,y+1,z)); // trimpot
  } else add(balok(0.55,0.8,0.7,putih), -11.35,y,2.3);             // konektor 2 pin

  // kabel gland
  tegak(0.85,0.8,hitam, gx,-17.9,2.5); tegak(0.6,0.7,gelap, gx,-18.6,2.5);
  tegak(0.75,0.4,gelap, gx,-16.9,2.5);

  // kabel probe: gland -> modul
  const m = ph ? karetHitam : putih, lz = 3.6 + i*0.5, t = -15.8 + i*0.4;
  siku([[gx,-22,2.5], [gx,t,2.5], [gx,t,lz], [-11.2,t,lz], [-11.2,y,lz], [-11.2,y,ph ? 3.3 : 2.6]], 0.18, m);
  if (ph) {
    add(silinder(0.6,0.8,krom), -11.2,y,3.45);                     // colokan BNC
    tegak(0.6,1.4,hitam, gx,-22.6,2.5); tegak(0.55,5,probeBiru, gx,-25.8,2.5);
    tegak(0.8,1.4,bening, gx,-29,2.5); tegak(0.25,1,gelap, gx,-28.8,2.5);
  } else {
    tegak(0.6,3,putih, gx,-23.4,2.5); tegak(0.35,1.2,putih, gx,-25.4,2.5);
    [-0.14,0.14].forEach(d => tegak(0.06,0.9,krom, gx+d,-26.4,2.5));
  }

  // VCC, GND, sinyal -> ESP32 #1
tandai(null,[['tds1','tds2','ph'][i],'esp1']);
  [merah,hitam,sinyal].forEach((w,j) => {
    const n = i*3 + j, x = -11.3 + n*0.1, yy = y + (j-1)*0.4;
    const [px,py] = pin(1, [ph ? 'VIN' : '3V3', 'GND', ['35','32','34'][i]][j]), atas = 8.55 + n*0.05, z = -2.2 + n*0.05;
    siku([[-11.6,yy,-1.6], [x,yy,-1.6], [x,yy,-3.9], [x,atas,-3.9], [x,atas,z],
      [px,atas,z], [px,py,z], [px,py,-2.4]], 0.07, w);
    add(balok(0.22,0.22,0.5,karetHitam), px,py,-2.3);
  });
});

// Sensor udara AM2301 (DHT21) di luar dinding kiri
tandai('am2301');
add(balok(1.5,6,3,hitam), -13.25,5.6,0);
add(balok(1.5,0.9,1.2,hitam), -13.25,8.95,0);                 // telinga baut
for (let a = 0; a < 5; a++) [-0.8,0,0.8].forEach(z =>
  add(balok(0.06,0.4,0.4,karet), -14.02,3.6+a*0.95,z));       // lubang udara
siku([[-13.25,2.6,0], [-13.25,1.8,0], [-12.3,1.8,0]], 0.3, karetHitam);
tegak(0.5,0.4,gelap, -12.6,1.8,0).rotation.z = Math.PI/2;     // gland dinding

// Flow sensor YF-S201 di bawah box
tandai('flow');
tegak(0.85,0.8,hitam, 4,-17.9,2.5); tegak(0.6,0.7,gelap, 4,-18.6,2.5); tegak(0.75,0.4,gelap, 4,-16.9,2.5);
const yf = new THREE.Group();
yf.position.set(7,-24,2.5);
box.add(yf);
add(silinder(2,2.6,hitam), 0,0,0, yf);
add(silinder(1.3,0.08,putih), 0,0,1.34, yf);                  // label
add(balok(1.4,0.22,0.05,hitam), -0.1,0,1.4, yf);              // panah arah aliran
[-0.25,0.25].forEach(k => add(balok(0.55,0.18,0.05,hitam), 0.45,k*0.7,1.4, yf).rotation.z = -Math.sign(k)*0.7);
[[-1.4,-1.4],[1.4,-1.4],[-1.4,1.4],[1.4,1.4]].forEach(([x,y]) => {
  add(silinder(0.45,2.4,hitam), x,y,0, yf); add(silinder(0.25,0.15,krom), x,y,1.25, yf);
});
[-1,1].forEach(k => {
  const ulir = (r,p,x) => add(new THREE.Mesh(new THREE.CylinderGeometry(r,r,p,24), hitam), x,0,0, yf).rotation.z = Math.PI/2;
  ulir(0.9,2,k*2.8);
  for (let n = 0; n < 4; n++) ulir(1.05,0.18,k*(2.8+n*0.3));
});
siku([[4,-18.9,2.5], [4,-21,2.5], [6,-21,2.5], [6,-22.1,2.5]], 0.22, karetHitam);

// Kabel AM2301 (GPIO27) dan YF-S201 (GPIO14) -> ESP32 #1
function keEsp(n, warna, awal){
  const x = -10.45 + (n-9)*0.1, atas = 8.55 + n*0.05, z = -2.2 + n*0.05, [px,py] = pin(1, ['3V3','GND','27','VIN','GND','14'][n-9]);
  const [ux,uy,uz] = awal[awal.length-1];
  siku([...awal, [x,uy,uz], [x,uy,-4], [x,atas,-4], [x,atas,z], [px,atas,z], [px,py,z], [px,py,-2.4]], 0.07, warna);
  add(balok(0.2,0.22,0.5,karetHitam), px,py,-2.3);
}
[merah,hitam,kKuning].forEach((w,j) => {
  const d = (j-1)*0.25;
tandai(null,['am2301','esp1']);
  keEsp(9+j, w, [[-12.1,1.8+d,0], [-11,1.8+d,0]]);                         // AM2301
tandai(null,['flow','esp1']);
  keEsp(12+j, w, [[4,-16.8,2.5+d], [4,-16.2+d,2.5+d], [4,-16.2+d,1+d]]);   // YF-S201
});

// Papan driver pilot lamp: PCB 5 x 7 cm di dinding dalam kanan
tandai('driver');
const drv = new THREE.Group();
drv.position.set(11.8, -3, 0.5);
drv.rotation.y = -Math.PI/2;   // x lokal = arah depan, z lokal = ke dalam box
box.add(drv);
add(balok(5,7,0.16,hijau), 0,0,0, drv);
function resistor(x,y,pita,tegakLurus){
  const r = new THREE.Group();
  r.position.set(x,y,0.35);
  if (tegakLurus) r.rotation.z = Math.PI/2;
  drv.add(r);
  const silX = (rad,p,m,px) => add(new THREE.Mesh(new THREE.CylinderGeometry(rad,rad,p,12), m), px,0,0, r).rotation.z = Math.PI/2;
  silX(0.16,0.65,mat(0xd9b98a),0);
  pita.forEach((w,n) => silX(0.17,0.07,mat(w),-0.18+n*0.14));
  siku([[-0.55,0,0], [0.55,0,0]], 0.035, perak, r);
}
const warnaLampu = [kHijau, kKuning, merah];          // #1 GPIO23, #2 GPIO19, #3 GPIO13
[2.2, 0.1, -2].forEach((y,i) => {
  add(balok(1,1,0.45,hitam), 0.3,y+0.35,0.35, drv);   // IRLZ44N (G D S)
  add(balok(1,0.45,0.18,perak), 0.3,y+1.05,0.2, drv);
  [0,0.3,0.6].forEach(x => siku([[x,y-0.15,0.3], [x,y-0.6,0.3]], 0.05, perak, drv));
  resistor(-0.75,y-0.6,[0xc62828,0xc62828,0x6d4c41]);           // 220 ohm: GPIO -> gate
  resistor(-1.65,y-0.05,[0x6d4c41,0x111111,0xc62828],true);     // 1k: GPIO -> GND
  siku([[-2.3,y-0.6,0.3], [-1.3,y-0.6,0.3]], 0.05, warnaLampu[i], drv);
  siku([[-0.2,y-0.6,0.3], [0,y-0.6,0.3]], 0.05, warnaLampu[i], drv);
  siku([[0.3,y-0.6,0.3], [0.3,y-0.85,0.3], [1.5,y-0.85,0.3]], 0.06, warnaLampu[i], drv); // drain
  siku([[0.6,y-0.6,0.3], [0.9,y-0.6,0.15], [0.9,-3,0.15]], 0.05, hitam, drv);            // source
});
siku([[-2.1,2.7,0.15], [-2.1,-3,0.15], [0.9,-3,0.15]], 0.06, hitam, drv);  // jalur GND
// terminal block: D1, D2, D3, +12V (lampu) dan 12V masuk
const titikTb = [1.35, -0.75, -2.85, 3.05];
titikTb.forEach(ty => {
  add(balok(0.9,0.8,0.9,biru), 1.9,ty,0.55, drv);
  add(silinder(0.18,0.08,perak), 1.9,ty,1.03, drv);
});
[-0.3,0.3].forEach(x => { add(balok(0.55,0.8,0.8,biru), x,-3.1,0.5, drv); add(silinder(0.15,0.08,perak), x,-3.1,0.93, drv); });

// GPIO23/19/13 + GND ESP32 #1 -> papan driver
[[kHijau,'23',1.5],[kKuning,'19',-0.6],[merah,'13',-2.7],[hitam,'GND',2.7]].forEach(([w,nama,ly],k) => {
tandai(null,['driver','esp1']);
  const [px,py] = pin(1, nama);
  const z = -0.75 - k*0.08, t = 7.55 - k*0.12, x = 10.3 + k*0.12, yy = -3 + ly - (k === 3 ? 0 : 0.1);
  siku([[px,py,-2.4], [px,py,z], [px,t,z], [x,t,z], [x,yy,z], [x,yy,-1.8], [11.5,yy,-1.8]], 0.07, w);
  add(balok(0.2,0.22,0.5,karetHitam), px,py,-2.3);
});
// 12 V dari adaptor -> papan driver
tandai(null,['driver','adaptor12']);
[[merah,-0.22],[hitam,0.22]].forEach(([w,d]) =>
  siku([[-2.45+d,-10.2,0.25], [-2.45+d,-8.8+d,0.25], [-2.45+d,-8.8+d,-0.6], [11.4,-8.8+d,-0.6],
    [11.4,-8.8+d,0.5+d*1.4], [11.4,-6.5,0.5+d*1.4]], 0.09, w));
tandai('driver');
siku([[1.9,3.05,1], [1.9,3.4,0.7], [0.3,3.4,0.2], [-0.3,-3.1,0.2]], 0.04, merah, drv);

// Kabel pilot lamp di pintu: (+) bersama 12 V, (-) ke drain masing-masing
const kabelLampu = [];
[[-4.35,kHijau,1.35],[-9.35,kKuning,-0.75],[-14.35,merah,-2.85],[null,merah,3.05]].forEach(([x,w,ty],k) => {
tandai(null,[['lampuH','lampuK','lampuM'][k]||'lampuH','driver'].concat(k===3?['lampuK','lampuM']:[]));
  const y = 11 + k*0.28;
  if (x !== null) {
    siku([[x-0.5,9,-4.1], [x-0.5,y,-4.1], [x-0.5,y,-1], [-1.2,y,-1]], 0.09, w, engsel);
    siku([[x+0.5,9,-4.1], [x+0.5,11.84,-4.1], [x+0.5,11.84,-1]], 0.09, merah, engsel);
  } else siku([[-13.85,11.84,-1], [-1.2,11.84,-1]], 0.09, w, engsel);
  const grup = new THREE.Group();
  box.add(grup);
  kabelLampu.push({grup, w, y, ty:-3+ty, k});
});

// Nomor pin ESP32 DevKit 30 pin, dan header baris kedua
function pin(papan, nama){
  const A = ['VIN','GND','13','12','14','27','26','25','33','32','35','34','VN','VP','EN'];
  const B = ['3V3','GND','15','2','4','RX2','TX2','5','18','19','21','RX0','TX0','22','23'];
  let n = A.indexOf(nama), y = -1.95;
  if (n < 0) { n = B.indexOf(nama); y = 2.4; }
  const x = -2 + n*0.29;
  return papan === 1 ? [-3.8+x, 10.2+y] : [3.8-x, 10.2-y];
}
const labelPin = [];
const dipakai = {1:['18','21','22','VIN','3V3','GND','13','14','27','26','25','33','32','35','34','19','23'], 2:['VIN','3V3','GND','RX2','TX2','21','22']};
[1,2].forEach(papanKe => ['VIN','GND','13','12','14','27','26','25','33','32','35','34','VN','VP','EN',
  '3V3','GND ','15','2','4','RX2','TX2','5','18','19','21','RX0','TX0','22','23'].forEach((teks,n) => {
tandai('esp'+papanKe);
  const nama = teks.trim();
  let [x,y] = pin(papanKe, nama);
  if (teks === 'GND ') { x = pin(papanKe,'3V3')[0] + (papanKe === 1 ? 0.29 : -0.29); y = pin(papanKe,'3V3')[1]; }
  if (n >= 15) add(balok(0.14,0.14,0.55,kuning), x,y,-2.5);
  const c = document.createElement('canvas');
  c.width = 64; c.height = 144;
  const g = c.getContext('2d');
  g.fillStyle = dipakai[papanKe].includes(nama) ? '#ffd400' : '#ffffff';
  g.fillRect(0,0,64,144);
  g.translate(32,72); g.rotate(-Math.PI/2);
  g.fillStyle = '#000'; g.font = 'bold 44px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(nama, 0, 2);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.27,0.62),
    new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(c), transparent:true}));
  m.position.set(x, y-0.52, -1.9);
  box.add(m);
  labelPin.push(m);
}));

// Garis dan label ukuran
// Buzzer (1 buah di atas saklar): (+) ke 5 V, (-) ke kolektor NPN, GPIO18 ESP32 #1 -> 1k -> basis, emitor ke GND
[[1,0]].forEach(([n,bz]) => {
  const id = 'buzzer'+n;
  tandai(id);
  add(balok(0.5,0.9,0.9,hitam), 11.75,-7.6,bz);                 // NPN
  add(balok(0.3,0.9,0.3,mat(0xd9b98a)), 11.75,-6.6,bz);         // resistor 1k
  siku([[11.75,-8.05,bz], [11.75,-9.4,bz-0.4]], 0.07, biru);
  tandai(null,[id,'esp'+n]);
  [['18',kOranye,-6.15,bz],['GND',hitam,-7.6,bz-0.45],['VIN',merah,-9.4,bz+0.4]].forEach(([nama,w,y,z],j) => {
    const [px,py] = pin(n,nama), k = (n-1)*3+j;
    const zz = -1.1+k*0.06, ty = 13.7+k*0.16, x = 9.7+k*0.14;
    siku([[px,py,-2.4], [px,py,zz], [px,ty,zz], [x,ty,zz], [x,y,zz], [x,y,z], [11.6,y,z]], 0.07, w);
    add(balok(0.2,0.22,0.5,karetHitam), px,py,-2.3);
  });
});
// LCD: VCC 5 V, GND, SDA GPIO21, SCL GPIO22
const pinLcd = [['VIN',merah],['GND',hitam],['21',hijau],['22',kKuning]];
pinLcd.forEach(([nama,w],k) => {                                 // LCD ESP32 #2, dinding kanan
  tandai(null,['lcd2','esp2']);
  const [px,py] = pin(2,nama), y = 4.95-k*0.25, z = -0.2-k*0.09, x = 10.5-k*0.14, ty = 12.3+k*0.16;
  siku([[11,y,1+k*0.2], [x,y,1+k*0.2], [x,y,z], [x,ty,z], [px,ty,z], [px,py,z], [px,py,-2.4]], 0.07, w);
  add(balok(0.2,0.22,0.5,karetHitam), px,py,-2.3);
});
const kabelLcd = pinLcd.map(([nama,w],k) => {                    // LCD ESP32 #1, di pintu
  const x0 = -10.9+k*0.35, y = 3.2-k*0.25;
  tandai(null,['lcd','esp1']);
  siku([[x0,4.6,-1.2], [x0,y,-1.2], [-1.2,y,-1]], 0.07, w, engsel);
  const grup = new THREE.Group(); box.add(grup);
  return {grup, w, y, k, nama};
});
tandai(null);
const dim = new THREE.Group();
scene.add(dim);
const garisMat = new THREE.LineBasicMaterial({color:0xd08a00});
function label(teks, x,y,z){
  const c = document.createElement('canvas');
  c.width = 192; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0,0,192,64);
  g.fillStyle = '#111'; g.font = 'bold 36px sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(teks, 96, 34);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(c)}));
  s.scale.set(6, 2, 1);
  s.position.set(x,y,z);
  dim.add(s);
}
function ukur(a, b, tick, teks){
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), t = new THREE.Vector3(...tick);
  const titik = [A, B, A.clone().sub(t), A.clone().add(t), B.clone().sub(t), B.clone().add(t)];
  dim.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(titik), garisMat));
  const m = A.add(B).multiplyScalar(0.5);
  label(teks, m.x, m.y, m.z);
}
ukur([-12.5,-20,6], [12.5,-20,6], [0,1,0], '25 cm');
ukur([-16,-17.5,6], [-16,17.5,6], [1,0,0], '35 cm');
ukur([-15.5,-20,-6], [-15.5,-20,6], [0,1,0], '12 cm');
ukur([-15,25,11], [15,25,11], [0,1,0], '30 cm');
ukur([18,23.5,-6], [18,23.5,11], [0,1,0], '17 cm');

// Kontrol kamera orbit
const target = new THREE.Vector3(0, -8, 2);
let theta = 0.5, phi = 1.4, jarak = 142, tujuan = null;
const pointers = new Map();
let gerak = 0, cubit = 0;
const el = renderer.domElement;
const zoom = f => { fokusTarget = null; jarak = Math.min(sim.aktif ? 900 : 320, Math.max(8, jarak*f)); };
const jarakJari = () => { const [a,b] = [...pointers.values()]; return Math.hypot(a.x-b.x, a.y-b.y); };

// Geser pandangan: klik kanan + seret (di HP: geser dengan dua jari)
function geser(dx,dy){
  const skala = 2*Math.tan(camera.fov*Math.PI/360)*jarak/innerHeight;
  camera.updateMatrix();
  target.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrix,0), -dx*skala);
  target.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrix,1), dy*skala);
}
el.addEventListener('contextmenu', e => e.preventDefault());
el.addEventListener('pointerdown', e => {
  el.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, {x:e.clientX, y:e.clientY});
  if (pointers.size === 1) gerak = 0;
  if (pointers.size === 2) { cubit = jarakJari(); gerak = 99; }
  tujuan = null; fokusTarget = null;
});
el.addEventListener('pointermove', e => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (pointers.size === 2) {
    const d = jarakJari();
    if (d > 0) zoom(cubit/d);
    cubit = d;
    geser(dx/2, dy/2);
  } else if (e.buttons & 2) {
    gerak = 99;
    geser(dx, dy);
  } else {
    gerak += Math.abs(dx) + Math.abs(dy);
    theta -= dx*0.008;
    phi = Math.min(3.09, Math.max(0.05, phi - dy*0.008));
  }
});
el.addEventListener('pointerup', e => {
  pointers.delete(e.pointerId);
  if (e.button !== 0 || gerak > 6 || pointers.size) return;
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(e.clientX/innerWidth*2-1, -e.clientY/innerHeight*2+1), camera);
  const kena = ray.intersectObject(box, true).find(h => {
    for (let o = h.object; o; o = o.parent) if (!o.visible) return false;
    const m = h.object.material;
    return !(m === hantu || (m.transparent && m.opacity < 0.2));
  });
  if (!kena) return tutupKartu();
  const id = kena.object.userData.k;
  if (id === 'saklar') toggleSaklar();
  if (inspeksi && INFO[id]) return bukaKartu(id);
  tutupKartu();
  for (let o = kena.object; o; o = o.parent) if (o === engsel) { togglePintu(); break; }
});
el.addEventListener('pointercancel', e => pointers.delete(e.pointerId));
el.addEventListener('wheel', e => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.08 : 0.92); }, {passive:false});

// Tombol
let buka = false, proses = 0, auto = false;
const btnPintu = document.getElementById('pintu');
function togglePintu(){
  buka = !buka;
  btnPintu.setAttribute('aria-pressed', buka);
  suaraPintu(buka);
  namai(btnPintu, buka ? 'Tutup pintu' : 'Buka pintu');
}
btnPintu.onclick = togglePintu;
const btnPutar = document.getElementById('putar');
const pilih = document.getElementById('tampilan');
function setPutar(v){
  auto = v;
  namai(btnPutar, v ? 'Berhenti' : 'Putar');
}
pilih.onchange = () => {
  const [t, p] = pilih.value.split(',').map(Number);
  if (!detail) fokusTarget = {pos: new THREE.Vector3(0,-8,2), d: jarak};
  // putar lewat jalur terpendek
  tujuan = {t: theta + Math.atan2(Math.sin(t-theta), Math.cos(t-theta)), p};
  setPutar(false);
};
btnPutar.onclick = () => { tujuan = null; setPutar(!auto); };
document.getElementById('ukuran').onclick = function(){
  dim.visible = !dim.visible;
  namai(this, dim.visible ? 'Sembunyikan ukuran' : 'Tampilkan ukuran');
};
document.getElementById('menu').onclick = function(){
  const panel = document.getElementById('lainnya');
  panel.hidden = !panel.hidden;
  namai(this, panel.hidden ? 'Lainnya' : 'Tutup');
  this.setAttribute('aria-expanded', !panel.hidden);
};

let detail = false, fokusTarget = null;
const pilihFokus = document.getElementById('fokus');
function arahkan(){
  const [x,y,z,d,t,p] = pilihFokus.value.split(',').map(Number);
  fokusTarget = {pos: new THREE.Vector3(x,y,z), d};
  tujuan = {t: theta + Math.atan2(Math.sin(t-theta), Math.cos(t-theta)), p};
  setPutar(false);
}
pilihFokus.onchange = arahkan;
document.getElementById('daya').onclick = toggleSaklar;
document.getElementById('dalam').onclick = function(){
  tutupKartu();
  detail = !detail;
  namai(this, detail ? 'Tampilan luar' : 'Lihat dalam');
  this.setAttribute('aria-pressed', detail);
  pilihFokus.hidden = !detail;
  document.body.classList.toggle('detail', detail);
  // pintu disembunyikan, dinding dibuat tembus pandang, label pin selalu di depan
  engsel.visible = !detail;
  [...kabel, ...kabelLampu, ...kabelLcd].forEach(k => k.grup.visible = !detail);
  cat.transparent = detail; cat.opacity = detail ? 0.12 : 1; cat.depthWrite = !detail; cat.needsUpdate = true;
  labelPin.forEach(m => { m.material.depthTest = !detail; m.renderOrder = detail ? 10 : 0; });
  dim.visible = !detail;
  namai(document.getElementById('ukuran'), detail ? 'Tampilkan ukuran' : 'Sembunyikan ukuran');
  if (detail) { pilihFokus.selectedIndex = 0; pilihFokus.value = pilihFokus.options[0].value; arahkan(); }
  else {
    fokusTarget = {pos: new THREE.Vector3(0,-8,2), d: 142};
    tujuan = {t: theta + Math.atan2(Math.sin(0.5-theta), Math.cos(0.5-theta)), p: 1.4};
  }
};

function resize(){
  camera.aspect = innerWidth/innerHeight;
  // layar sempit (HP): perlebar sudut pandang agar box tidak terpotong
  camera.fov = camera.aspect < 0.8 ? 2*Math.atan(Math.tan(17.5*Math.PI/180)*0.8/camera.aspect)*180/Math.PI : 35;
  // saat simulasi di HP, geser gambar ke atas supaya tidak tertutup dashboard
  if (document.body.classList.contains('simulasi') && innerWidth <= 900 && document.querySelector('#dasbor section.buka')) camera.setViewOffset(innerWidth, innerHeight, 0, (document.querySelector('#dasbor section.buka').offsetHeight + 30)/2, innerWidth, innerHeight);
  else camera.clearViewOffset();
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', resize);
resize();


