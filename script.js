/* =========================================================
   SATA-Río · Lógica del sistema
   ========================================================= */

/* ---------- CONFIGURACIÓN DEL SENSOR ----------
   modo: 'simulado'  -> genera una tormenta de prueba (demo)
         'http'      -> consulta cada X segundos una URL que devuelve JSON
         'websocket' -> recibe lecturas en vivo por WebSocket
   Formato esperado del sensor (JSON):
   { "nivel": 2.35, "precipitacion": 12.4, "timestamp": 1735000000000 }
   (nivel en metros, precipitación en mm/h; timestamp opcional)  */
const CONFIG = {
  modo: 'simulado',
  url: 'http://TU-SERVIDOR/api/sensor/ultimo',   // para 'http'
  ws:  'ws://TU-SERVIDOR/sensor',                // para 'websocket'
  intervaloMs: 3000,
  maxHistorial: 400,
  claveStorage: 'sata_rio_historial_v1'
};

/* ---------- UMBRALES ---------- */
const NIVELES = [
  { id:0, nombre:'Normal',        color:'#22c55e' },
  { id:1, nombre:'Vigilancia',    color:'#facc15' },
  { id:2, nombre:'Alerta',        color:'#fb923c' },
  { id:3, nombre:'Alerta crítica',color:'#ef4444' }
];
const UMBRAL_NIVEL = [2.2, 3.2, 4.0];   // metros
const UMBRAL_LLUVIA = [8, 20, 40];      // mm/h
const MAX_NIVEL = 6, MAX_LLUVIA = 80;

const MENSAJES = [
  'Condiciones estables. El río está tranquilo, ¡todo bajo control!',
  'El caudal empieza a subir. Mantente informado y revisa tu plan.',
  'Riesgo real de desborde. Prepárate para evacuar si es necesario.',
  '¡Inundación inminente! Evacúa a zona segura ahora mismo.'
];
const FRASES_MASCOTA = [
  ['¡Todo tranquilo! El río está en calma 😌','¿Sabías que 30 cm de agua en movimiento pueden arrastrar un auto?','Un plan familiar de emergencia salva vidas 💙'],
  ['Hmm… el agua está subiendo 🤔 Ojo con los datos.','Revisa tu mochila de emergencia, por si acaso.','Estoy vigilando el sensor sin parpadear 👀'],
  ['¡Cuidado! El nivel es preocupante 😰','Aléjate de las orillas y quebradas.','Ten tus documentos listos y sigue las indicaciones oficiales.'],
  ['¡¡EVACÚA YA!! 🚨 ¡No cruces zonas inundadas!','Corta la electricidad si es seguro y sube a zona alta.','Llama a emergencias. ¡Yo te aviso en cada paso!']
];

/* ---------- ACCIONES ---------- */
const ACCIONES = [
  { lv:0, icon:'✅', rango:'Probabilidad baja · 0–25 %',
    desc:'El río se mantiene dentro de su cauce normal. Es el mejor momento para prevenir.',
    items:['Conoce las rutas de evacuación y puntos de reunión de tu zona','Prepara (o revisa) tu mochila de emergencia','Limpia canaletas, drenajes y alcantarillas cercanas','Guarda los números de emergencia en tu teléfono','Comparte el plan familiar con todos en casa'],
    contacto:'Seguimiento rutinario del sistema cada pocos segundos.' },
  { lv:1, icon:'👀', rango:'Probabilidad media · 25–50 %',
    desc:'El nivel o la lluvia empiezan a aumentar. Hay que estar atentos y comenzar a prepararse.',
    items:['Sigue los reportes del sensor y fuentes oficiales','Aleja objetos de valor de zonas bajas','Carga celulares y linternas; revisa pilas','Informa a vecinos, adultos mayores y niños','Evita acercarte a la orilla del río'],
    contacto:'Mantén contacto con el comité vecinal / defensa civil.' },
  { lv:2, icon:'⚠️', rango:'Probabilidad alta · 50–80 %',
    desc:'Existe una probabilidad alta de desborde. Es momento de actuar con rapidez.',
    items:['Prepara la evacuación: documentos, medicinas y agua','Traslada a personas vulnerables a zonas altas','Desconecta aparatos y corta el gas si hay riesgo','Coloca sacos de arena o barreras en accesos','Estaciona vehículos en terreno elevado'],
    contacto:'Comunícate con Defensa Civil / Bomberos y atiende sus instrucciones.' },
  { lv:3, icon:'🚨', rango:'Probabilidad muy alta · 80–100 %',
    desc:'Inundación inminente o en curso. La prioridad absoluta es proteger la vida.',
    items:['EVACÚA inmediatamente a la zona segura designada','No cruces calles ni puentes inundados (ni a pie ni en auto)','Corta la electricidad desde el tablero si es seguro','Sube a un lugar alto si el agua te rodea y pide auxilio','Llama a emergencias y no regreses hasta que lo autoricen'],
    contacto:'📞 Emergencias: pide ayuda de inmediato (Bomberos / Defensa Civil).' }
];

/* ---------- ESTADO ---------- */
let historial = [];
let riesgoActual = 0;
let cursor = { frac:1, hover:false, vel:0.0022 };
let series = { nivel:true, prec:true };
const $ = id => document.getElementById(id);
const fmtFecha = t => new Date(t).toLocaleString('es-PE',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
const fmtHora = t => new Date(t).toLocaleTimeString('es-PE',{hour12:false});

/* =========================================================
   1. EVALUACIÓN DEL RIESGO
   ========================================================= */
function clasificar(v, umbrales){ let i=0; while(i<umbrales.length && v>=umbrales[i]) i++; return i; }

function evaluarRiesgo(nivel, lluvia, tendencia){
  const iN = clasificar(nivel, UMBRAL_NIVEL);
  const iL = clasificar(lluvia, UMBRAL_LLUVIA);
  let idx = Math.max(iN, Math.round(iN*0.5 + iL*0.5));
  if (tendencia > 0.25 && iN >= 1 && idx < 3) idx++;   // subida rápida: se escala un nivel
  idx = Math.min(3, idx);
  const pN = Math.min(1, nivel/UMBRAL_NIVEL[2]*0.95);
  const pL = Math.min(1, lluvia/UMBRAL_LLUVIA[2]);
  const pT = Math.max(0, Math.min(1, tendencia/0.6));
  let prob = Math.round((pN*0.62 + pL*0.28 + pT*0.10)*100);
  const rangos = [[0,24],[25,49],[50,79],[80,100]];
  prob = Math.max(rangos[idx][0], Math.min(rangos[idx][1], prob));
  return { idx, prob };
}

function tendenciaActual(){
  if (historial.length < 6) return 0;
  const a = historial[historial.length-1].nivel;
  const b = historial[historial.length-6].nivel;
  return a - b;
}

/* =========================================================
   2. RECEPCIÓN Y PROCESAMIENTO DE DATOS DEL SENSOR
   ========================================================= */
function recibirLectura(raw){
  const nivel = parseFloat(raw.nivel), prec = parseFloat(raw.precipitacion);
  if (!isFinite(nivel) || !isFinite(prec)) { estadoSensor(false); return; }  // validación
  const lectura = {
    t: raw.timestamp ? Number(raw.timestamp) : Date.now(),
    nivel: Math.max(0, nivel), prec: Math.max(0, prec)
  };
  const tend = (historial.length>=5) ? lectura.nivel - historial[historial.length-5].nivel : 0;
  lectura.riesgo = evaluarRiesgo(lectura.nivel, lectura.prec, tend).idx;
  historial.push(lectura);
  if (historial.length > CONFIG.maxHistorial) historial.shift();
  guardar();
  $('trama').textContent = JSON.stringify({n:+lectura.nivel.toFixed(2), p:+lectura.prec.toFixed(1)});
  estadoSensor(true);
  actualizarUI();
}

function estadoSensor(ok){
  const e = $('sensorEstado');
  e.textContent = ok ? 'En línea' : 'Sin señal';
  e.className = ok ? 'ok' : 'bad';
  $('liveText').textContent = ok ? 'Sensor en vivo' : 'Sin señal del sensor';
}

function guardar(){ try{ localStorage.setItem(CONFIG.claveStorage, JSON.stringify(historial)); }catch(e){} }
function cargar(){ try{ const h = JSON.parse(localStorage.getItem(CONFIG.claveStorage)); if(Array.isArray(h)) historial = h.slice(-CONFIG.maxHistorial); }catch(e){} }

/* ---------- Fuentes de datos ---------- */
function iniciarFuente(){
  if (CONFIG.modo === 'http'){
    const pedir = async () => {
      try { const r = await fetch(CONFIG.url,{cache:'no-store'}); recibirLectura(await r.json()); }
      catch(e){ estadoSensor(false); }
    };
    pedir(); setInterval(pedir, CONFIG.intervaloMs);
  } else if (CONFIG.modo === 'websocket'){
    const conectar = () => {
      const ws = new WebSocket(CONFIG.ws);
      ws.onmessage = ev => { try{ recibirLectura(JSON.parse(ev.data)); }catch(e){} };
      ws.onclose = () => { estadoSensor(false); setTimeout(conectar, 3000); };
    };
    conectar();
  } else {
    iniciarSimulador();
  }
}

/* ---------- Simulador del sensor (tormenta cíclica) ---------- */
let simN = 0, simNivel = 1.2;
function muestraSim(){
  const fase = (simN % 150) / 150;
  const g = (x,c,w) => Math.exp(-Math.pow((x-c)/w,2));
  const lluvia = Math.max(0, 58*g(fase,0.5,0.17) + (Math.random()-.5)*4);
  const objetivo = 1.2 + 3.5*g(fase,0.64,0.19);
  simNivel += (objetivo - simNivel)*0.22 + (Math.random()-.5)*0.04;
  simN++;
  return { nivel:Math.max(.4,simNivel), precipitacion:lluvia };
}
function iniciarSimulador(){
  if (historial.length === 0){            // pre-carga para que el gráfico no empiece vacío
    const ahora = Date.now();
    for (let i=60;i>0;i--){
      const m = muestraSim();
      const tend = historial.length>=5 ? m.nivel - historial[historial.length-5].nivel : 0;
      historial.push({ t: ahora - i*CONFIG.intervaloMs, nivel:m.nivel, prec:m.precipitacion, riesgo:evaluarRiesgo(m.nivel,m.precipitacion,tend).idx });
    }
  } else {
    const u = historial[historial.length-1]; simNivel = u.nivel; simN = historial.length % 150;
  }
  recibirLectura(muestraSim());
  setInterval(() => recibirLectura(muestraSim()), CONFIG.intervaloMs);
}

/* =========================================================
   3. INTERFAZ
   ========================================================= */
let ultimoRiesgoNotificado = null;

function animarNumero(el, valor, dec, sufijo=''){
  const ini = parseFloat(el.dataset.v ?? valor);
  const t0 = performance.now(), dur = 700;
  const paso = now => {
    const k = Math.min(1,(now-t0)/dur), v = ini + (valor-ini)*(1-Math.pow(1-k,3));
    el.textContent = v.toFixed(dec) + sufijo;
    if (k<1) requestAnimationFrame(paso);
  };
  requestAnimationFrame(paso); el.dataset.v = valor;
}

function actualizarUI(){
  const u = historial[historial.length-1]; if(!u) return;
  const tend = tendenciaActual();
  const { idx, prob } = evaluarRiesgo(u.nivel, u.prec, tend);
  const nv = NIVELES[idx];

  document.body.className = 'risk-'+idx;
  $('mascot').setAttribute('class','mascot r'+idx);

  animarNumero($('heroNivel'), u.nivel, 2);
  animarNumero($('heroPrec'), u.prec, 1);
  $('heroRiesgo').textContent = nv.nombre;
  animarNumero($('kNivel'), u.nivel, 2, ' m');
  animarNumero($('kPrec'), u.prec, 1, ' mm/h');
  $('probNum').textContent = prob + '%';
  $('ring').style.setProperty('--p', prob);
  $('riskName').textContent = nv.nombre;
  $('riskMsg').textContent = MENSAJES[idx];
  document.querySelectorAll('#riskSteps span').forEach((s,i)=>s.classList.toggle('on', i===idx));

  const tN = $('tNivel');
  tN.textContent = tend>0.05 ? '▲ subiendo' : tend<-0.05 ? '▼ bajando' : '● estable';
  tN.className = tend>0.05 ? 'up' : tend<-0.05 ? 'down' : '';
  const dp = historial.length>2 ? u.prec - historial[historial.length-2].prec : 0;
  const tP = $('tPrec');
  tP.textContent = dp>0.8 ? '▲ intensificando' : dp<-0.8 ? '▼ disminuyendo' : '● constante';
  tP.className = dp>0.8 ? 'up' : dp<-0.8 ? 'down' : '';

  $('ultimoDato').textContent = fmtHora(u.t);
  $('totalLecturas').textContent = historial.length;
  $('histInfo').textContent = historial.length + ' puntos guardados';

  document.querySelectorAll('.act').forEach(c => c.classList.toggle('active', +c.dataset.lv === idx));

  if (ultimoRiesgoNotificado !== idx){
    if (ultimoRiesgoNotificado !== null) toast(`Nivel: ${nv.nombre}`, MENSAJES[idx]);
    ultimoRiesgoNotificado = idx;
    decir(FRASES_MASCOTA[idx][0]);
  }
  riesgoActual = idx;
}

/* ---------- Toasts ---------- */
function toast(titulo, texto){
  const t = document.createElement('div'); t.className='toast';
  t.innerHTML = `<b>${titulo}</b>${texto}`;
  $('toasts').appendChild(t);
  setTimeout(()=>{ t.classList.add('out'); setTimeout(()=>t.remove(),400); }, 5200);
}

/* ---------- Mascota ---------- */
let fraseI = 0;
function decir(txt){
  const b = $('bubble'); b.textContent = txt;
  b.style.animation='none'; void b.offsetWidth; b.style.animation='';
}
$('mascot').addEventListener('click', () => {
  const lista = FRASES_MASCOTA[riesgoActual];
  fraseI = (fraseI+1) % lista.length;
  decir(lista[fraseI]);
});
document.addEventListener('pointermove', e => {       // los ojos siguen el cursor
  const svg = $('mascot').getBoundingClientRect();
  const cx = svg.left + svg.width/2, cy = svg.top + svg.height*0.55;
  const dx = Math.max(-1,Math.min(1,(e.clientX-cx)/300)), dy = Math.max(-1,Math.min(1,(e.clientY-cy)/300));
  document.querySelectorAll('.pupil').forEach(p => p.style.transform = `translate(${dx*5}px,${dy*4}px)`);
});

/* ---------- Tarjetas de acciones ---------- */
function construirAcciones(){
  const cont = $('actions');
  cont.innerHTML = ACCIONES.map(a => `
    <article class="act" data-lv="${a.lv}">
      <span class="badge">NIVEL ACTUAL</span>
      <div class="ico">${a.icon}</div>
      <h3>${NIVELES[a.lv].nombre}</h3>
      <span class="range">${a.rango}</span>
      <p class="desc">${a.desc}</p>
      <ul>${a.items.map((t,i)=>`<li><label><input type="checkbox" data-k="${a.lv}-${i}"><span>${t}</span></label></li>`).join('')}</ul>
      <div class="prog"><i></i></div><span class="prog-t">0 de ${a.items.length} acciones completadas</span>
      <div class="contact">${a.contacto}</div>
    </article>`).join('');
  cont.querySelectorAll('.act').forEach(card => {
    const checks = card.querySelectorAll('input');
    checks.forEach(ch => ch.addEventListener('change', () => {
      const n = [...checks].filter(c=>c.checked).length;
      card.querySelector('.prog i').style.width = (n/checks.length*100)+'%';
      card.querySelector('.prog-t').textContent = `${n} de ${checks.length} acciones completadas`;
      if (n === checks.length) toast('¡Excelente! 🎉', 'Completaste todas las acciones de este nivel.');
    }));
    card.addEventListener('pointermove', e => {         // inclinación 3D
      const r = card.getBoundingClientRect();
      const x = (e.clientX-r.left)/r.width-.5, y = (e.clientY-r.top)/r.height-.5;
      card.style.transform = `translateY(-8px) perspective(800px) rotateX(${-y*5}deg) rotateY(${x*6}deg)`;
    });
    card.addEventListener('pointerleave', () => card.style.transform = '');
  });
}

/* ---------- Leyenda del gráfico ---------- */
document.querySelectorAll('.lg').forEach(b => b.addEventListener('click', () => {
  const s = b.dataset.serie;
  if (series[s] && Object.values(series).filter(Boolean).length === 1) return;
  series[s] = !series[s]; b.classList.toggle('on', series[s]);
}));

/* =========================================================
   4. GRÁFICO DE LÍNEAS (Canvas) + BARRA VERTICAL
   ========================================================= */
const cv = $('chart'), ctx = cv.getContext('2d');
let W=0, H=0, DPR=1;
const PAD = { l:52, r:52, t:22, b:62 };
const css = n => getComputedStyle(document.body).getPropertyValue(n).trim();

function ajustarCanvas(){
  DPR = window.devicePixelRatio || 1;
  W = cv.clientWidth; H = cv.clientHeight;
  cv.width = W*DPR; cv.height = H*DPR; ctx.setTransform(DPR,0,0,DPR,0,0);
}
window.addEventListener('resize', ajustarCanvas);

function roundRect(x,y,w,h,r){ ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }

function dibujar(){
  ctx.clearRect(0,0,W,H);
  const w = W-PAD.l-PAD.r, h = H-PAD.t-PAD.b, n = historial.length;
  const yN = v => PAD.t + h - (v/MAX_NIVEL)*h;
  const yP = v => PAD.t + h - (v/MAX_LLUVIA)*h;
  const xi = i => PAD.l + (n<2 ? w : i/(n-1)*w);
  const cN = '#38bdf8', cP = '#c084fc';

  // cuadrícula + ejes
  ctx.font = '11px Inter'; ctx.textBaseline='middle';
  for (let k=0;k<=6;k++){
    const y = PAD.t + h - k/6*h;
    ctx.strokeStyle='rgba(255,255,255,.07)'; ctx.beginPath(); ctx.moveTo(PAD.l,y); ctx.lineTo(PAD.l+w,y); ctx.stroke();
    ctx.fillStyle=cN; ctx.textAlign='right'; ctx.fillText((k).toFixed(0)+' m', PAD.l-8, y);
    ctx.fillStyle=cP; ctx.textAlign='left';  ctx.fillText((k/6*MAX_LLUVIA).toFixed(0), PAD.l+w+8, y);
  }
  ctx.fillStyle='#9fb3d6'; ctx.textAlign='center'; ctx.fillText('mm/h', PAD.l+w+22, PAD.t-10);

  // líneas de umbral
  UMBRAL_NIVEL.forEach((u,i)=>{
    ctx.setLineDash([6,6]); ctx.strokeStyle = NIVELES[i+1].color+'99'; ctx.beginPath();
    ctx.moveTo(PAD.l,yN(u)); ctx.lineTo(PAD.l+w,yN(u)); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle=NIVELES[i+1].color; ctx.textAlign='left'; ctx.font='10px Inter';
    ctx.fillText(NIVELES[i+1].nombre, PAD.l+6, yN(u)-8);
  });
  ctx.font='11px Inter';
  if (n < 2) return;

  const trazar = (key, yf, color, rel) => {
    ctx.beginPath();
    historial.forEach((p,i)=>{ const x=xi(i), y=yf(p[key]); i? ctx.lineTo(x,y) : ctx.moveTo(x,y); });
    if (rel){
      const g = ctx.createLinearGradient(0,PAD.t,0,PAD.t+h); g.addColorStop(0,color+'66'); g.addColorStop(1,color+'00');
      ctx.save(); ctx.lineTo(xi(n-1),PAD.t+h); ctx.lineTo(xi(0),PAD.t+h); ctx.closePath(); ctx.fillStyle=g; ctx.fill(); ctx.restore();
      ctx.beginPath(); historial.forEach((p,i)=>{ const x=xi(i), y=yf(p[key]); i? ctx.lineTo(x,y) : ctx.moveTo(x,y); });
    }
    ctx.lineWidth=2.6; ctx.lineJoin='round'; ctx.strokeStyle=color; ctx.shadowColor=color; ctx.shadowBlur=12; ctx.stroke(); ctx.shadowBlur=0;
  };
  if (series.nivel) trazar('nivel', yN, cN, true);
  if (series.prec)  trazar('prec',  yP, cP, false);

  // eje X: marcas de hora
  ctx.fillStyle='#9fb3d6'; ctx.textAlign='center';
  const marcas = Math.min(6, n);
  for (let k=0;k<marcas;k++){
    const i = Math.round(k/(marcas-1)*(n-1));
    ctx.fillText(fmtHora(historial[i].t), xi(i), PAD.t+h+16);
  }

  // punto más reciente
  const last = historial[n-1];
  if (series.nivel){ ctx.fillStyle=cN; ctx.beginPath(); ctx.arc(xi(n-1),yN(last.nivel),4.5,0,7); ctx.fill(); }

  // ---------- BARRA VERTICAL ----------
  if (!cursor.hover){                                   // modo automático: derecha → izquierda
    cursor.frac -= cursor.vel; if (cursor.frac < 0) cursor.frac = 1;
  }
  const fi = cursor.frac*(n-1);
  const i0 = Math.floor(fi), i1 = Math.min(n-1,i0+1), k = fi-i0;
  const x = PAD.l + cursor.frac*w;
  const p = {
    t:  historial[i0].t + (historial[i1].t-historial[i0].t)*k,
    nivel: historial[i0].nivel + (historial[i1].nivel-historial[i0].nivel)*k,
    prec:  historial[i0].prec  + (historial[i1].prec -historial[i0].prec )*k,
    riesgo: historial[Math.round(fi)].riesgo
  };
  const col = NIVELES[p.riesgo].color;

  const gb = ctx.createLinearGradient(0,PAD.t,0,PAD.t+h); gb.addColorStop(0,col+'00'); gb.addColorStop(.5,col); gb.addColorStop(1,col+'00');
  ctx.strokeStyle=gb; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(x,PAD.t); ctx.lineTo(x,PAD.t+h); ctx.stroke();
  ctx.fillStyle = col+'22'; ctx.fillRect(x-14,PAD.t,28,h);
  if (series.nivel){ ctx.fillStyle='#fff'; ctx.strokeStyle=cN; ctx.lineWidth=3; ctx.beginPath(); ctx.arc(x,yN(p.nivel),6,0,7); ctx.fill(); ctx.stroke(); }
  if (series.prec){  ctx.fillStyle='#fff'; ctx.strokeStyle=cP; ctx.lineWidth=3; ctx.beginPath(); ctx.arc(x,yP(p.prec),6,0,7); ctx.fill(); ctx.stroke(); }

  // etiqueta con fecha debajo de la barra
  const txt = fmtFecha(p.t);
  ctx.font='600 12px Poppins'; const tw = ctx.measureText(txt).width + 22;
  let lx = Math.max(PAD.l-20, Math.min(W-PAD.r-tw+20, x-tw/2));
  ctx.fillStyle=col; roundRect(lx, PAD.t+h+26, tw, 26, 13); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x-6,PAD.t+h+26); ctx.lineTo(x,PAD.t+h+19); ctx.lineTo(x+6,PAD.t+h+26); ctx.fill();
  ctx.fillStyle = (p.riesgo===1||p.riesgo===0)?'#07121f':'#fff'; ctx.textAlign='center'; ctx.fillText(txt, lx+tw/2, PAD.t+h+39);
  ctx.font='11px Inter';

  // panel de lectura
  $('roFecha').textContent = txt;
  $('roNivel').textContent = p.nivel.toFixed(2)+' m';
  $('roPrec').textContent  = p.prec.toFixed(1)+' mm/h';
  $('roRiesgo').textContent = NIVELES[p.riesgo].nombre;
  $('roRiesgo').style.color = col;
}

function bucle(){ dibujar(); requestAnimationFrame(bucle); }

function moverBarra(e){
  const r = cv.getBoundingClientRect();
  const w = r.width-PAD.l-PAD.r;
  cursor.frac = Math.max(0, Math.min(1, (e.clientX-r.left-PAD.l)/w));
}
cv.addEventListener('pointerenter', ()=>{ cursor.hover=true; $('modoBarra').textContent='manual'; });
cv.addEventListener('pointermove', e=>{ cursor.hover=true; moverBarra(e); });
cv.addEventListener('pointerleave', ()=>{ cursor.hover=false; $('modoBarra').textContent='automática'; });
cv.addEventListener('pointerdown', e=>{ cursor.hover=true; moverBarra(e); $('modoBarra').textContent='manual'; });
cv.addEventListener('pointerup', e=>{ if(e.pointerType!=='mouse'){ setTimeout(()=>{cursor.hover=false;$('modoBarra').textContent='automática';},2500); } });

/* =========================================================
   5. ANIMACIONES DE ENTRADA + ARRANQUE
   ========================================================= */
const io = new IntersectionObserver(es => es.forEach(e => { if(e.isIntersecting){ e.target.classList.add('in'); io.unobserve(e.target); } }), {threshold:.12});
document.querySelectorAll('.reveal').forEach(el => io.observe(el));

construirAcciones();
cargar();
ajustarCanvas();
iniciarFuente();
if (historial.length) actualizarUI();
bucle();