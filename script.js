import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import { getDatabase, ref, set, onValue, update, remove, get, child, push, onDisconnect } 
  from "https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js";

// ============ CONFIG ============
const MAPILLARY_TOKEN = "MLY|27159478976972005|71e151387bd52b5662ab4809dcc911e0";

const firebaseConfig = {
  apiKey: "AIzaSyCOI2vQAy9D7IAS_iJJeuB1A36ymQRoAoI",
  authDomain: "algeria-geoguess.firebaseapp.com",
  databaseURL: "https://algeria-geoguess-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "algeria-geoguess",
  storageBucket: "algeria-geoguess.firebasestorage.app",
  messagingSenderId: "482982039106",
  appId: "1:482982039106:web:4ebe01387bcb80646ce7db"
};

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

// Algeria bounding box (approx)
const ALGERIA_BOUNDS = { minLat: 19.0, maxLat: 37.1, minLng: -8.7, maxLng: 12.0 };

// SVG viewBox is 0 0 1000 1000 — calibrate to lat/lng
// We map the SVG so x=0 → minLng, x=1000 → maxLng, y=0 → maxLat, y=1000 → minLat
const SVG_BOUNDS = { width:1000, height:1000 };

// ============ STATE ============
let state = {
  nickname: "",
  rounds: 5,
  timeLimit: 60,
  currentRound: 0,
  score: 0,
  guessLatLng: null,
  actualLatLng: null,
  actualWilaya: "",
  viewer: null,
  timer: null,
  mode: "single", // 'single' | 'multi'
  roomCode: null,
  isHost: false,
  playerId: null,
  roundLocations: []
};

// ============ SCREEN MANAGEMENT ============
function showScreen(id) {
  document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
  document.getElementById(id).classList.add("active");
}
window.showMenu = () => showScreen("menu");
window.showMultiplayerMenu = () => showScreen("multiMenu");
window.backToMenu = () => { cleanup(); showScreen("menu"); };

function cleanup() {
  if (state.viewer) { try { state.viewer.remove(); } catch(e){} state.viewer = null; }
  if (state.timer) { clearInterval(state.timer); state.timer = null; }
  state.currentRound = 0;
  state.score = 0;
}

// ============ MAPILLARY: FIND RANDOM IMAGE IN ALGERIA ============
async function getRandomAlgeriaImage() {
  // Bias toward populated areas - pick from a list of city centers + random
  const cities = [
    {lat:36.7538, lng:3.0588},   // Algiers
    {lat:35.6969, lng:-0.6331},  // Oran
    {lat:36.3650, lng:6.6147},   // Constantine
    {lat:36.4513, lng:2.8333},   // Blida
    {lat:36.1898, lng:5.4137},   // Sétif
    {lat:35.5559, lng:6.1741},   // Batna
    {lat:34.8807, lng:5.7283},   // Biskra
    {lat:35.4006, lng:8.1162},   // Tébessa
    {lat:36.8665, lng:7.2731},   // Annaba
    {lat:35.4061, lng:0.1467},   // Mascara
    {lat:36.5950, lng:4.7556},   // Bejaia
    {lat:36.8081, lng:5.7553},   // Jijel
    {lat:34.6789, lng:3.2548},   // Laghouat
    {lat:31.6177, lng:-2.2150},  // Béchar
    {lat:27.8743, lng:-0.2891},  // Adrar
    {lat:32.4911, lng:3.6736},   // Ghardaïa
    {lat:33.7997, lng:2.8650},   // Djelfa
    {lat:35.7256, lng:-0.6469},  // Mostaganem
    {lat:35.1714, lng:1.3217},   // Tiaret
    {lat:35.8913, lng:7.4519}    // Souk Ahras
  ];

  for (let attempt = 0; attempt < 15; attempt++) {
    const useCity = Math.random() < 0.85;
    let centerLat, centerLng, radius;
    if (useCity) {
      const c = cities[Math.floor(Math.random()*cities.length)];
      centerLat = c.lat; centerLng = c.lng;
      radius = 0.15; // ~15 km
    } else {
      centerLat = ALGERIA_BOUNDS.minLat + Math.random()*(ALGERIA_BOUNDS.maxLat-ALGERIA_BOUNDS.minLat);
      centerLng = ALGERIA_BOUNDS.minLng + Math.random()*(ALGERIA_BOUNDS.maxLng-ALGERIA_BOUNDS.minLng);
      radius = 0.5;
    }
    const bbox = [
      centerLng - radius, centerLat - radius,
      centerLng + radius, centerLat + radius
    ].join(",");

    try {
      const url = `https://graph.mapillary.com/images?access_token=${MAPILLARY_TOKEN}&fields=id,computed_geometry&bbox=${bbox}&limit=50`;
      const res = await fetch(url);
      const data = await res.json();
      if (data.data && data.data.length > 0) {
        const img = data.data[Math.floor(Math.random()*data.data.length)];
        const coords = img.computed_geometry?.coordinates;
        if (coords) {
          return { id: img.id, lng: coords[0], lat: coords[1] };
        }
      }
    } catch(e){ console.warn("Mapillary fetch err", e); }
  }
  // Fallback: Algiers
  return { id: null, lat:36.7538, lng:3.0588 };
}

// ============ START GAME (SINGLE) ============
window.startSinglePlayer = async function() {
  const nick = document.getElementById("nickname").value.trim();
  if (!nick) { alert("Please enter a nickname!"); return; }
  state.nickname = nick;
  state.rounds = parseInt(document.getElementById("rounds").value);
  state.timeLimit = parseInt(document.getElementById("timeLimit").value);
  state.mode = "single";
  state.score = 0;
  state.currentRound = 0;
  state.roundLocations = [];

  // Pre-fetch all locations
  showLoading("Finding locations…");
  for (let i=0; i<state.rounds; i++){
    const loc = await getRandomAlgeriaImage();
    state.roundLocations.push(loc);
  }
  hideLoading();
  startRound();
};

function showLoading(msg) {
  let el = document.getElementById("loadingOverlay");
  if (!el) {
    el = document.createElement("div");
    el.id = "loadingOverlay";
    el.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;z-index:9999;font-size:1.5em;color:#fff;";
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.display = "flex";
}
function hideLoading(){ const el=document.getElementById("loadingOverlay"); if(el) el.style.display="none"; }

// ============ ROUND ============
async function startRound() {
  state.currentRound++;
  state.guessLatLng = null;
  document.getElementById("curRound").textContent = state.currentRound;
  document.getElementById("totalRounds").textContent = state.rounds;
  document.getElementById("score").textContent = state.score;
  document.getElementById("guessBtn").disabled = true;
  document.getElementById("guessBtn").textContent = "Place pin to guess";
  showScreen("game");

  // Load location
  const loc = state.roundLocations[state.currentRound-1];
  state.actualLatLng = { lat: loc.lat, lng: loc.lng };

  // Init Mapillary viewer
  await loadMapillaryViewer(loc.id);

  // Load SVG map
  await loadAlgeriaSVG();

  // Timer
  if (state.timeLimit > 0) {
    let t = state.timeLimit;
    document.getElementById("timeLeft").textContent = t;
    document.getElementById("timer").style.display = "block";
    state.timer = setInterval(() => {
      t--;
      document.getElementById("timeLeft").textContent = t;
      if (t <= 0) {
        clearInterval(state.timer);
        submitGuess(true);
      }
    }, 1000);
  } else {
    document.getElementById("timer").style.display = "none";
  }
}

async function loadMapillaryViewer(imageId) {
  const container = document.getElementById("viewer");
  container.innerHTML = "";
  if (state.viewer) { try { state.viewer.remove(); } catch(e){} }

  if (!imageId) {
    container.innerHTML = "<div style='color:#fff;text-align:center;padding-top:40vh'>No street view available, click on map to skip</div>";
    return;
  }

  // dynamically import mapillary
  if (!window.mapillary) {
    await new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://unpkg.com/mapillary-js@4.1.2/dist/mapillary.js";
      s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  state.viewer = new mapillary.Viewer({
    accessToken: MAPILLARY_TOKEN,
    container: container,
    imageId: imageId,
    component: { cover: false }
  });
}

// ============ ALGERIA SVG ============
let svgLoaded = false;
async function loadAlgeriaSVG() {
  const mapEl = document.getElementById("map");
  if (svgLoaded) {
    // just clear pins
    mapEl.querySelectorAll(".guess-pin,.actual-pin,.line-guess").forEach(e=>e.remove());
    return;
  }
  try {
    const res = await fetch("algeria.svg");
    const txt = await res.text();
    mapEl.innerHTML = txt;
    const svg = mapEl.querySelector("svg");
    svg.setAttribute("preserveAspectRatio","xMidYMid meet");
    svg.addEventListener("click", onMapClick);
    svgLoaded = true;
  } catch(e) {
    console.error("SVG load failed", e);
    mapEl.innerHTML = "<p style='color:red;padding:20px'>Failed to load algeria.svg</p>";
  }
}

function onMapClick(e) {
  const svg = document.querySelector("#map svg");
  const pt = svg.createSVGPoint();
  pt.x = e.clientX; pt.y = e.clientY;
  const local = pt.matrixTransform(svg.getScreenCTM().inverse());

  // Convert SVG x,y to lat,lng
  const lng = ALGERIA_BOUNDS.minLng + (local.x / SVG_BOUNDS.width) * (ALGERIA_BOUNDS.maxLng - ALGERIA_BOUNDS.minLng);
  const lat = ALGERIA_BOUNDS.maxLat - (local.y / SVG_BOUNDS.height) * (ALGERIA_BOUNDS.maxLat - ALGERIA_BOUNDS.minLat);

  state.guessLatLng = { lat, lng };

  // Draw pin
  svg.querySelectorAll(".guess-pin").forEach(p=>p.remove());
  const c = document.createElementNS("http://www.w3.org/2000/svg","circle");
  c.setAttribute("cx", local.x); c.setAttribute("cy", local.y);
  c.setAttribute("r", 8); c.setAttribute("class","guess-pin");
  svg.appendChild(c);

  document.getElementById("guessBtn").disabled = false;
  document.getElementById("guessBtn").textContent = "✅ Confirm Guess";
}

function latLngToSVG(lat, lng) {
  const x = ((lng - ALGERIA_BOUNDS.minLng) / (ALGERIA_BOUNDS.maxLng - ALGERIA_BOUNDS.minLng)) * SVG_BOUNDS.width;
  const y = ((ALGERIA_BOUNDS.maxLat - lat) / (ALGERIA_BOUNDS.maxLat - ALGERIA_BOUNDS.minLat)) * SVG_BOUNDS.height;
  return { x, y };
}

// ============ DISTANCE / SCORE ============
function haversine(a, b) {
  const R = 6371;
  const dLat = (b.lat-a.lat)*Math.PI/180;
  const dLng = (b.lng-a.lng)*Math.PI/180;
  const x = Math.sin(dLat/2)**2 + Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLng/2)**2;
  return 2*R*Math.atan2(Math.sqrt(x), Math.sqrt(1-x));
}
function calcScore(km) {
  // 5000 max, decreasing exponentially. 0km=5000, 50km≈3000, 500km≈100
  return Math.max(0, Math.round(5000 * Math.exp(-km/200)));
}

// ============ SUBMIT GUESS ============
window.submitGuess = function(timeout=false) {
  if (state.timer) clearInterval(state.timer);
  if (!state.guessLatLng) {
    if (timeout) {
      // No guess, 0 points
      state.guessLatLng = { lat: ALGERIA_BOUNDS.minLat, lng: ALGERIA_BOUNDS.minLng };
    } else { return; }
  }
  const dist = haversine(state.guessLatLng, state.actualLatLng);
  const pts = calcScore(dist);
  state.score += pts;

  // Show actual pin
  const svg = document.querySelector("#map svg");
  const a = latLngToSVG(state.actualLatLng.lat, state.actualLatLng.lng);
  const pin = document.createElementNS("http://www.w3.org/2000/svg","circle");
  pin.setAttribute("cx", a.x); pin.setAttribute("cy", a.y);
  pin.setAttribute("r", 8); pin.setAttribute("class","actual-pin");
  svg.appendChild(pin);

  document.getElementById("distance").textContent = dist.toFixed(1);
  document.getElementById("roundPoints").textContent = pts;
  document.getElementById("actualWilaya").textContent = "—";
  showScreen("result");

  // multiplayer: send result
  if (state.mode === "multi") {
    update(ref(db, `rooms/${state.roomCode}/players/${state.playerId}`), {
      score: state.score,
      lastRound: state.currentRound
    });
  }
};

window.nextRound = function() {
  if (state.currentRound >= state.rounds) {
    showFinal();
  } else {
    startRound();
  }
};

function showFinal() {
  if (state.mode === "single") {
    document.getElementById("leaderboard").innerHTML =
      `<li><span>${state.nickname}</span><span>${state.score} pts</span></li>`;
    showScreen("final");
  } else {
    // multiplayer leaderboard from firebase
    onValue(ref(db, `rooms/${state.roomCode}/players`), snap => {
      const players = snap.val() || {};
      const arr = Object.values(players).sort((a,b)=>b.score-a.score);
      document.getElementById("leaderboard").innerHTML = arr.map(p =>
        `<li><span>${p.nickname}</span><span>${p.score} pts</span></li>`).join("");
    });
    showScreen("final");
  }
}

// ============ MULTIPLAYER ============
function genCode(){ return Math.random().toString(36).substr(2,6).toUpperCase(); }

window.createRoom = async function() {
  const nick = document.getElementById("nickname").value.trim();
  if (!nick) { alert("Enter nickname in main menu first!"); showMenu(); return; }
  state.nickname = nick;
  state.rounds = parseInt(document.getElementById("rounds").value);
  state.timeLimit = parseInt(document.getElementById("timeLimit").value);
  state.mode = "multi";
  state.isHost = true;
  state.roomCode = genCode();
  state.playerId = "p_"+Date.now();

  await set(ref(db, `rooms/${state.roomCode}`), {
    host: state.playerId,
    rounds: state.rounds,
    timeLimit: state.timeLimit,
    status: "lobby",
    players: {
      [state.playerId]: { nickname: state.nickname, score: 0, lastRound: 0 }
    }
  });
  onDisconnect(ref(db, `rooms/${state.roomCode}/players/${state.playerId}`)).remove();

  enterLobby();
};

window.joinRoom = async function() {
  const nick = document.getElementById("nickname").value.trim();
  if (!nick) { alert("Enter nickname in main menu first!"); showMenu(); return; }
  const code = document.getElementById("joinCode").value.trim().toUpperCase();
  if (!code) { alert("Enter room code"); return; }

  const snap = await get(ref(db, `rooms/${code}`));
  if (!snap.exists()) { alert("Room not found!"); return; }
  state.nickname = nick;
  state.mode = "multi";
  state.isHost = false;
  state.roomCode = code;
  state.playerId = "p_"+Date.now();
  state.rounds = snap.val().rounds;
  state.timeLimit = snap.val().timeLimit;

  await set(ref(db, `rooms/${code}/players/${state.playerId}`), {
    nickname: nick, score: 0, lastRound: 0
  });
  onDisconnect(ref(db, `rooms/${code}/players/${state.playerId}`)).remove();

  enterLobby();
};

function enterLobby() {
  document.getElementById("roomCode").textContent = state.roomCode;
  document.getElementById("hostControls").style.display = state.isHost ? "block" : "none";
  document.getElementById("waitingMsg").style.display = state.isHost ? "none" : "block";
  showScreen("lobby");

  // listen to players
  onValue(ref(db, `rooms/${state.roomCode}/players`), snap => {
    const players = snap.val() || {};
    document.getElementById("playerList").innerHTML =
      Object.values(players).map(p=>`<li>${p.nickname}</li>`).join("");
  });

  // listen to status
  onValue(ref(db, `rooms/${state.roomCode}/status`), snap => {
    if (snap.val() === "playing" && !state.isHost) {
      // load locations from db
      get(ref(db, `rooms/${state.roomCode}/locations`)).then(s => {
        state.roundLocations = s.val() || [];
        state.score = 0;
        state.currentRound = 0;
        startRound();
      });
    }
  });
}

window.startMultiplayerGame = async function() {
  showLoading("Preparing locations…");
  state.roundLocations = [];
  for (let i=0; i<state.rounds; i++){
    const loc = await getRandomAlgeriaImage();
    state.roundLocations.push(loc);
  }
  await update(ref(db, `rooms/${state.roomCode}`), {
    locations: state.roundLocations,
    status: "playing"
  });
  hideLoading();
  state.score = 0; state.currentRound = 0;
  startRound();
};

window.leaveRoom = async function() {
  if (state.roomCode) {
    await remove(ref(db, `rooms/${state.roomCode}/players/${state.playerId}`));
    if (state.isHost) {
      await remove(ref(db, `rooms/${state.roomCode}`));
    }
  }
  state.roomCode = null;
  showMenu();
};