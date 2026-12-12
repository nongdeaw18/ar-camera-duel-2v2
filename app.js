/* ============================================================================
   AR Camera Duel 2v2 - ไฟล์ควบคุมระบบเกมหลัก (app.js)
   โหมด First-Person AR กล้องหลังเต็มจอ (Landscape) + MediaPipe Face Detection
   + Firebase Realtime Database + PeerJS (สำหรับโหมดคนดู Spectator)
   ============================================================================ */

// ============================================================================
// 1. ตั้งค่า Firebase Realtime Database (เชื่อมต่อกับโปรเจกต์ ar-camera-duel แล้ว)
// ============================================================================
const firebaseConfig = {
  apiKey: "AIzaSyB9RJ-ng9__Ra3z6dL_j23L4uxR88FLq8o",
  authDomain: "ar-camera-duel.firebaseapp.com",
  databaseURL: "https://ar-camera-duel-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "ar-camera-duel",
  storageBucket: "ar-camera-duel.firebasestorage.app",
  messagingSenderId: "666448085628",
  appId: "1:666448085628:web:77a2490d22d92686e8bff9"
};

const isFirebaseConfigured =
  firebaseConfig.apiKey &&
  !firebaseConfig.apiKey.includes("YOUR_") &&
  firebaseConfig.databaseURL &&
  !firebaseConfig.databaseURL.includes("YOUR_");

let db = null;
if (isFirebaseConfigured) {
  firebase.initializeApp(firebaseConfig);
  db = firebase.database();
}

// ============================================================================
// 2. ตั้งค่า PeerJS (WebRTC) สำหรับส่งภาพกล้องหลังไปให้คนดู (Spectator)
// ============================================================================
const PEER_CONFIG = {
  debug: 1,
  config: {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:stun2.l.google.com:19302" }
      // ช่องสำหรับใส่ TURN Server (กรณีเล่นข้ามเครือข่าย 4G/5G กับ Wi-Fi)
      /*
      ,{
        urls: "turn:a.relay.metered.ca:80",
        username: "YOUR_TURN_USERNAME",
        credential: "YOUR_TURN_PASSWORD"
      }
      */
    ]
  }
};

// ============================================================================
// 3. ค่าคงที่กติกาเกม คะแนน Score และสกิล
// ============================================================================
const CHARGE_THRESHOLD_MS = 1200; // กดแช่เกิน 1.2 วินาทีเพื่อยิงชาร์จพลัง
const NORMAL_DAMAGE = 15;         // ดาเมจยิงปกติ
const CHARGED_DAMAGE = 45;        // ดาเมจยิงชาร์จพลัง
const HEADSHOT_MULTIPLIER = 2.5;  // ตัวคูณดาเมจ Headshot (เมื่อปิด One-Shot)
const CHARGE_RING_CIRCUMFERENCE = 2 * Math.PI * 36;

const SCORE_POINTS = {
  bodyNormal: 10,   // ยิงโดนลำตัวปกติ +10 คะแนน
  bodyCharged: 25,  // ยิงโดนลำตัวแบบชาร์จ +25 คะแนน
  headshot: 50,     // ยิงโดนหัว (Headshot) +50 คะแนน
  winRound: 100     // ชนะรอบ +100 คะแนน
};

const SKILL_COOLDOWNS = {
  poison: 12000,
  stun: 15000,
  stealth: 14000
};

// ============================================================================
// 4. ตัวแปรสถานะของเกม (Game State)
// ============================================================================
const state = {
  selectedMode: "1v1",
  roomCode: null,
  roomMode: "1v1",
  role: "player",           // 'player' หรือ 'spectator'
  playerId: null,
  nickname: "",
  team: null,               // 'blue' หรือ 'red'

  settings: {
    startingHp: 100,
    oneShotHeadshot: true
  },

  roomData: null,
  matchEnded: false,
  lastRoundId: 1,
  opponentReadyNotified: false,
  selectedEnemyId: null,    // เป้าหมายศัตรูที่ล็อกอยู่ (ใช้ในโหมด 2v2)
  myHeadshotsInMatch: 0,
  myScoreInMatch: 0,

  // WebRTC & กล้องหลัง
  peer: null,
  localStream: null,
  activeCalls: {},
  remoteStreams: {},

  // MediaPipe Face Detection บนกล้องหลังของเราเอง
  faceDetection: null,
  aiRunning: false,
  aiBusy: false,
  detectedTargets: [],      // รายการกรอบ { head, body } ที่ตรวจจับได้จากกล้องหลัง

  // กลไกยิงและชาร์จพลัง
  isCharging: false,
  chargeStartTime: 0,
  chargeRafId: null,

  // สกิลและสถานะผิดปกติ
  armedSkill: null,
  skillReadyAt: { poison: 0, stun: 0, stealth: 0 },
  cooldownInterval: null,
  isStunned: false,
  poisonTimerId: null,
  lastProcessedPoisonTs: 0,
  lastProcessedStunTs: 0,
  lastProcessedEventId: null,
  lastKnownHp: null,

  medkitActive: false,
  flipTimeoutId: null,

  roomRef: null,
  chatRef: null,
  eventRef: null
};

// ============================================================================
// 5. อ้างอิง DOM Elements
// ============================================================================
const dom = {
  lobbyScreen: document.getElementById("lobby-screen"),
  gameScreen: document.getElementById("game-screen"),
  configWarning: document.getElementById("config-warning"),
  nicknameInput: document.getElementById("nickname-input"),
  roomCodeInput: document.getElementById("room-code-input"),
  lobbyError: document.getElementById("lobby-error"),
  leaderboardBody: document.getElementById("leaderboard-body"),
  modeBtns: document.querySelectorAll(".mode-btn"),
  btnCreateRoom: document.getElementById("btn-create-room"),
  btnJoinRoom: document.getElementById("btn-join-room"),
  btnSpectateRoom: document.getElementById("btn-spectate-room"),

  btnIgnorePortrait: document.getElementById("btn-ignore-portrait"),
  arCameraStage: document.getElementById("ar-camera-stage"),
  arVideo: document.getElementById("ar-video"),
  arHitboxCanvas: document.getElementById("ar-hitbox-canvas"),
  spectatorVideoGrid: document.getElementById("spectator-video-grid"),

  roomBadge: document.getElementById("room-badge"),
  myScoreVal: document.getElementById("my-score-val"),
  blueScoreLabel: document.getElementById("blue-score-label"),
  redScoreLabel: document.getElementById("red-score-label"),
  bluePlayersHp: document.getElementById("blue-players-hp"),
  redPlayersHp: document.getElementById("red-players-hp"),
  btnFullscreen: document.getElementById("btn-fullscreen"),
  btnLeaveRoom: document.getElementById("btn-leave-room"),

  targetSelectorBar: document.getElementById("target-selector-bar"),
  waitingOpponentPill: document.getElementById("waiting-opponent-pill"),
  waitingCode: document.getElementById("waiting-code"),
  eventBanner: document.getElementById("event-banner"),

  crosshairContainer: document.getElementById("crosshair-container"),
  chargeRingProgress: document.getElementById("charge-ring-progress"),
  hitFeedback: document.getElementById("hit-feedback"),
  medkitTarget: document.getElementById("medkit-target"),

  playerChatOverlay: document.getElementById("player-chat-overlay"),
  skillBar: document.getElementById("skill-bar"),
  skillPoison: document.getElementById("skill-poison"),
  skillStun: document.getElementById("skill-stun"),
  skillStealth: document.getElementById("skill-stealth"),
  fireBtn: document.getElementById("fire-btn"),

  spectatorChatBar: document.getElementById("spectator-chat-bar"),
  spectatorChatInput: document.getElementById("spectator-chat-input"),
  spectatorChatSend: document.getElementById("spectator-chat-send"),

  poisonOverlay: document.getElementById("poison-overlay"),
  damageFlash: document.getElementById("damage-flash"),
  stunOverlay: document.getElementById("stun-overlay"),
  stunTimer: document.getElementById("stun-timer"),

  gameoverModal: document.getElementById("gameover-modal"),
  gameoverTitle: document.getElementById("gameover-title"),
  gameoverDesc: document.getElementById("gameover-desc"),
  btnRematch: document.getElementById("btn-rematch"),
  btnBackLobby: document.getElementById("btn-back-lobby")
};

// ============================================================================
// 6. เริ่มต้นแอปพลิเคชัน
// ============================================================================
function initApp() {
  if (!isFirebaseConfigured) {
    dom.configWarning.classList.remove("hidden");
  } else {
    listenSettings();
    listenLeaderboard();
  }

  const savedName = localStorage.getItem("ar_duel_nickname");
  if (savedName) dom.nicknameInput.value = savedName;

  dom.modeBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      dom.modeBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.selectedMode = btn.dataset.mode;
    });
  });

  dom.btnCreateRoom.addEventListener("click", handleCreateRoom);
  dom.btnJoinRoom.addEventListener("click", handleJoinRoom);
  dom.btnSpectateRoom.addEventListener("click", handleSpectateRoom);

  dom.btnIgnorePortrait.addEventListener("click", () => {
    dom.gameScreen.classList.add("ignore-portrait");
  });

  dom.btnFullscreen.addEventListener("click", requestLandscapeFullscreen);
  dom.btnLeaveRoom.addEventListener("click", () => leaveRoom(false));
  dom.btnBackLobby.addEventListener("click", () => leaveRoom(false));
  dom.btnRematch.addEventListener("click", handleRematch);

  dom.skillPoison.addEventListener("click", () => activateSkill("poison"));
  dom.skillStun.addEventListener("click", () => activateSkill("stun"));
  dom.skillStealth.addEventListener("click", () => activateSkill("stealth"));

  setupFireButtonEvents();

  dom.spectatorChatSend.addEventListener("click", sendSpectatorChat);
  dom.spectatorChatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") sendSpectatorChat();
  });

  window.addEventListener("beforeunload", () => {
    if (state.roomCode && state.playerId && db) {
      const path = state.role === "player" ? "players" : "spectators";
      db.ref(`rooms/${state.roomCode}/${path}/${state.playerId}`).remove();
    }
  });
}

// ขอเข้าโหมดเต็มจอและล็อกแนวนอน (Landscape) บน Android Chrome / เบราว์เซอร์ที่รองรับ
async function requestLandscapeFullscreen() {
  try {
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) {
      await el.requestFullscreen();
    }
    if (screen.orientation && screen.orientation.lock) {
      await screen.orientation.lock("landscape");
    }
  } catch (_) {
    // iOS Safari ไม่อนุญาตให้ล็อกจอผ่านโค้ด แต่จะมี rotate-overlay ช่วยแนะนำให้หมุนจอแทน
  }
}

// ============================================================================
// 7. ซิงก์ค่ากติกาและ Leaderboard (เรียงตาม Score / ชนะ / Headshot)
// ============================================================================
function listenSettings() {
  db.ref("settings").on("value", (snap) => {
    const val = snap.val();
    if (val) {
      state.settings.startingHp = Number(val.startingHp) || 100;
      state.settings.oneShotHeadshot = val.oneShotHeadshot !== false;
    }
  });
}

function listenLeaderboard() {
  db.ref("leaderboard").on("value", (snap) => {
    const data = snap.val() || {};
    const list = Object.values(data)
      .sort((a, b) => {
        if ((b.score || 0) !== (a.score || 0)) return (b.score || 0) - (a.score || 0);
        if ((b.wins || 0) !== (a.wins || 0)) return (b.wins || 0) - (a.wins || 0);
        return (b.headshots || 0) - (a.headshots || 0);
      })
      .slice(0, 10);

    if (list.length === 0) {
      dom.leaderboardBody.innerHTML = `
        <tr><td colspan="5" style="text-align:center; color:#94a3b8; padding:12px;">ยังไม่มีสถิติการแข่งขัน</td></tr>
      `;
      return;
    }

    dom.leaderboardBody.innerHTML = list
      .map((item, idx) => {
        const rankClass = idx === 0 ? "rank-1" : idx === 1 ? "rank-2" : idx === 2 ? "rank-3" : "";
        return `
          <tr>
            <td class="${rankClass}">${idx + 1}</td>
            <td>${escapeHtml(item.name || "ผู้เล่น")}</td>
            <td class="num" style="color:#fbbf24; font-weight:700;">${item.score || 0}</td>
            <td class="num">${item.wins || 0}</td>
            <td class="num">${item.headshots || 0}</td>
          </tr>
        `;
      })
      .join("");
  });
}

// ============================================================================
// 8. สร้างห้อง / เข้าร่วมสู้ / เข้าชม
// ============================================================================
function validateNickname() {
  const name = dom.nicknameInput.value.trim();
  if (!name) {
    showLobbyError("กรุณากรอกชื่อเล่นก่อนเริ่มเกม!");
    dom.nicknameInput.focus();
    return null;
  }
  localStorage.setItem("ar_duel_nickname", name);
  showLobbyError("");
  return name;
}

function showLobbyError(msg) {
  dom.lobbyError.textContent = msg;
}

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

function generatePeerId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

async function handleCreateRoom() {
  if (!isFirebaseConfigured) return showLobbyError("กรุณาใส่ค่า firebaseConfig ใน app.js ก่อน");
  const name = validateNickname();
  if (!name) return;

  const code = generateRoomCode();
  const mode = state.selectedMode;
  const maxPlayers = mode === "2v2" ? 4 : 2;

  try {
    await db.ref(`rooms/${code}`).set({
      code,
      mode,
      maxPlayers,
      roundId: 1,
      status: "playing",
      createdAt: Date.now(),
      startingHp: state.settings.startingHp
    });

    await enterGameArena({
      roomCode: code,
      roomMode: mode,
      role: "player",
      team: "blue",
      nickname: name,
      startingHp: state.settings.startingHp
    });
  } catch (err) {
    showLobbyError("สร้างห้องไม่สำเร็จ: " + err.message);
  }
}

async function handleJoinRoom() {
  if (!isFirebaseConfigured) return showLobbyError("กรุณาใส่ค่า firebaseConfig ใน app.js ก่อน");
  const name = validateNickname();
  if (!name) return;

  const code = dom.roomCodeInput.value.trim().toUpperCase();
  if (code.length !== 4) return showLobbyError("กรุณากรอกรหัสห้อง 4 ตัวอักษร");

  try {
    const snap = await db.ref(`rooms/${code}`).once("value");
    const room = snap.val();
    if (!room) return showLobbyError("ไม่พบห้องรหัสนี้ กรุณาตรวจสอบอีกครั้ง");

    const players = Object.values(room.players || {});
    const maxPlayers = room.mode === "2v2" ? 4 : 2;
    if (players.length >= maxPlayers) {
      return showLobbyError("ห้องเต็มแล้ว! สามารถกดปุ่ม 'เข้าชม (คนดู)' ได้");
    }

    const blueCount = players.filter((p) => p.team === "blue").length;
    const redCount = players.filter((p) => p.team === "red").length;
    const team = blueCount <= redCount ? "blue" : "red";

    await enterGameArena({
      roomCode: code,
      roomMode: room.mode || "1v1",
      role: "player",
      team,
      nickname: name,
      startingHp: room.startingHp || state.settings.startingHp
    });
  } catch (err) {
    showLobbyError("เข้าร่วมห้องไม่สำเร็จ: " + err.message);
  }
}

async function handleSpectateRoom() {
  if (!isFirebaseConfigured) return showLobbyError("กรุณาใส่ค่า firebaseConfig ใน app.js ก่อน");
  const name = validateNickname();
  if (!name) return;

  const code = dom.roomCodeInput.value.trim().toUpperCase();
  if (code.length !== 4) return showLobbyError("กรุณากรอกรหัสห้อง 4 ตัวอักษรเพื่อเข้าชม");

  try {
    const snap = await db.ref(`rooms/${code}`).once("value");
    const room = snap.val();
    if (!room) return showLobbyError("ไม่พบห้องรหัสนี้");

    await enterGameArena({
      roomCode: code,
      roomMode: room.mode || "1v1",
      role: "spectator",
      team: null,
      nickname: name,
      startingHp: room.startingHp || state.settings.startingHp
    });
  } catch (err) {
    showLobbyError("เข้าชมไม่สำเร็จ: " + err.message);
  }
}

// ============================================================================
// 9. เข้าสู่หน้าจอเกมแนวนอน (เปิดกล้องหลังเต็มจอทันที ไม่ใช้กล้องหน้า)
// ============================================================================
async function enterGameArena({ roomCode, roomMode, role, team, nickname, startingHp }) {
  state.roomCode = roomCode;
  state.roomMode = roomMode;
  state.role = role;
  state.team = team;
  state.nickname = nickname;
  state.playerId = generatePeerId(role === "player" ? "p" : "s");
  state.matchEnded = false;
  state.opponentReadyNotified = false;
  state.selectedEnemyId = null;
  state.myHeadshotsInMatch = 0;
  state.myScoreInMatch = 0;
  state.lastKnownHp = startingHp;
  state.armedSkill = null;
  state.skillReadyAt = { poison: 0, stun: 0, stealth: 0 };
  state.detectedTargets = [];
  state.activeCalls = {};
  state.remoteStreams = {};

  // ผู้เล่น: เปิดกล้องหลัง (environment) เต็มจอทันที
  if (role === "player") {
    try {
      await startRearCamera();
    } catch (err) {
      showLobbyError("ไม่สามารถเปิดกล้องหลังได้ (กรุณาเปิดผ่าน HTTPS และอนุญาตสิทธิ์กล้อง)");
      return;
    }
  }

  // พยายามล็อกแนวนอน + เต็มจอ (ทำงานทันทีบน Android Chrome)
  requestLandscapeFullscreen();

  dom.lobbyScreen.classList.add("hidden");
  dom.gameScreen.classList.remove("hidden");
  dom.gameScreen.classList.remove("ignore-portrait");
  dom.gameoverModal.classList.add("hidden");
  dom.playerChatOverlay.innerHTML = "";
  dom.spectatorVideoGrid.innerHTML = "";

  dom.roomBadge.textContent = `ห้อง: ${roomCode}`;
  dom.waitingCode.textContent = roomCode;
  dom.myScoreVal.textContent = "0";

  if (role === "spectator") {
    dom.arCameraStage.classList.add("hidden");
    dom.spectatorVideoGrid.classList.remove("hidden");
    dom.crosshairContainer.classList.add("hidden");
    dom.skillBar.classList.add("hidden");
    dom.fireBtn.classList.add("hidden");
    dom.playerChatOverlay.classList.add("hidden");
    dom.targetSelectorBar.classList.add("hidden");
    dom.waitingOpponentPill.classList.add("hidden");
    dom.spectatorChatBar.classList.remove("hidden");
    dom.btnRematch.classList.add("hidden");
  } else {
    dom.arCameraStage.classList.remove("hidden");
    dom.spectatorVideoGrid.classList.add("hidden");
    dom.crosshairContainer.classList.remove("hidden");
    dom.skillBar.classList.remove("hidden");
    dom.fireBtn.classList.remove("hidden");
    dom.playerChatOverlay.classList.remove("hidden");
    dom.spectatorChatBar.classList.add("hidden");
    dom.btnRematch.classList.remove("hidden");
  }

  // เตรียม PeerJS เฉพาะสำหรับส่งภาพกล้องหลังไปให้คนดู (Spectator)
  initPeerForSpectators();

  const myNodeRef = db.ref(`rooms/${roomCode}/${role === "player" ? "players" : "spectators"}/${state.playerId}`);
  myNodeRef.onDisconnect().remove();

  if (role === "player") {
    await myNodeRef.set({
      id: state.playerId,
      name: nickname,
      team,
      hp: startingHp,
      maxHp: startingHp,
      score: 0,
      headshots: 0,
      stealthUntil: 0,
      poisonedAt: 0,
      stunnedAt: 0,
      joinedAt: Date.now()
    });
  } else {
    await myNodeRef.set({
      id: state.playerId,
      name: nickname,
      joinedAt: Date.now()
    });
  }

  listenRoomState(roomCode);
  listenSpectatorChat(roomCode);
  listenAdminLiveEvents();

  if (role === "player") {
    initFaceDetection();
    startCooldownLoop();
  }
}

// ============================================================================
// 10. เปิดกล้องหลังเต็มจอ (บังคับ environment ก่อน แล้ว fallback ถ้าเป็นคอมพิวเตอร์)
// ============================================================================
async function startRearCamera() {
  if (state.localStream) {
    state.localStream.getTracks().forEach((t) => t.stop());
  }

  let stream = null;
  try {
    // บังคับใช้กล้องหลัง (environment) สำหรับมือถือ iOS / Android ในแนวนอน
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { exact: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 }
      },
      audio: false
    });
  } catch (_) {
    // fallback กรณีทดสอบบนโน้ตบุ๊กหรืออุปกรณ์ที่มีกล้องเดียว
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });
  }

  state.localStream = stream;
  dom.arVideo.srcObject = stream;
  dom.arVideo.muted = true;
  try {
    await dom.arVideo.play();
  } catch (_) {}

  return stream;
}

// ============================================================================
// 11. PeerJS WebRTC สำหรับส่งภาพมุมมองกล้องหลังให้โหมดคนดู (Spectator)
// ============================================================================
function initPeerForSpectators() {
  state.peer = new Peer(state.playerId, PEER_CONFIG);

  state.peer.on("open", () => {
    syncSpectatorStreams();
  });

  state.peer.on("call", (call) => {
    // คนดูรับวิดีโออย่างเดียว ไม่ต้องเปิดกล้อง
    if (state.role === "spectator") {
      call.answer();
      state.activeCalls[call.peer] = call;
      call.on("stream", (remoteStream) => {
        state.remoteStreams[call.peer] = remoteStream;
        attachStreamToSpectatorSlot(call.peer, remoteStream);
      });
    }
  });

  state.peer.on("error", (err) => {
    console.warn("PeerJS Warning:", err.type);
  });
}

function syncSpectatorStreams() {
  if (state.role !== "player" || !state.peer || !state.peer.open || !state.localStream || !state.roomData) {
    return;
  }
  const spectators = state.roomData.spectators || {};
  Object.keys(spectators).forEach((specId) => {
    if (state.activeCalls[specId]) return;
    const call = state.peer.call(specId, state.localStream);
    if (call) state.activeCalls[specId] = call;
  });
}

// ============================================================================
// 12. ฟังสถานะห้องแบบเรียลไทม์ (HP, Score, ศัตรูเข้าห้อง, Rematch, จบเกม)
// ============================================================================
function listenRoomState(roomCode) {
  state.roomRef = db.ref(`rooms/${roomCode}`);
  state.roomRef.on("value", (snap) => {
    const room = snap.val();
    if (!room) {
      alert("ห้องนี้ถูกปิดโดยผู้ดูแลระบบ (Admin)");
      leaveRoom(true);
      return;
    }

    // ตรวจจับการกด Rematch (เริ่มรอบใหม่ในห้องเดิม)
    if (room.roundId && room.roundId !== state.lastRoundId) {
      state.lastRoundId = room.roundId;
      state.matchEnded = false;
      dom.gameoverModal.classList.add("hidden");
      showEventBanner(`🔥 รอบที่ ${room.roundId} เริ่มแล้ว! ยิงได้เลย!`, 2500);
    }

    state.roomData = room;
    syncSpectatorStreams();
    renderHpAndScores(room.players || {});

    if (state.role === "spectator") {
      renderSpectatorGrid(room);
    } else {
      updateEnemyTargetingUI(room.players || {});
      if (room.players && room.players[state.playerId]) {
        handleMyPlayerUpdates(room.players[state.playerId]);
      }
    }

    checkMatchWinner(room.players || {});
  });
}

function renderHpAndScores(playersMap) {
  const players = Object.values(playersMap);
  const bluePlayers = players.filter((p) => p.team === "blue");
  const redPlayers = players.filter((p) => p.team === "red");

  const blueTotalScore = bluePlayers.reduce((sum, p) => sum + (p.score || 0), 0);
  const redTotalScore = redPlayers.reduce((sum, p) => sum + (p.score || 0), 0);
  dom.blueScoreLabel.textContent = `${blueTotalScore} pts`;
  dom.redScoreLabel.textContent = `${redTotalScore} pts`;

  if (state.role === "player" && playersMap[state.playerId]) {
    dom.myScoreVal.textContent = playersMap[state.playerId].score || 0;
  }

  const renderTeamList = (list, colorClass) => {
    if (list.length === 0) {
      return `<div class="player-hp-meta" style="color:#94a3b8;">รอผู้เล่น...</div>`;
    }
    return list
      .map((p) => {
        const hp = Math.max(0, Math.round(p.hp || 0));
        const maxHp = Math.max(1, Math.round(p.maxHp || 100));
        const pct = Math.min(100, (hp / maxHp) * 100);
        const meTag = p.id === state.playerId ? " (คุณ)" : "";
        const deadTag = hp <= 0 ? " 💀" : "";
        return `
          <div class="player-hp-item">
            <div class="player-hp-meta">
              <span>${escapeHtml(p.name)}${meTag}${deadTag}</span>
              <span>${hp}/${maxHp}</span>
            </div>
            <div class="hp-bar-track">
              <div class="hp-bar-fill ${colorClass}" style="width:${pct}%"></div>
            </div>
          </div>
        `;
      })
      .join("");
  };

  dom.bluePlayersHp.innerHTML = renderTeamList(bluePlayers, "blue");
  dom.redPlayersHp.innerHTML = renderTeamList(redPlayers, "red");
}

// จัดการสถานะศัตรูฝั่งตรงข้าม (แจ้งเตือนเมื่อคู่ต่อสู้เข้าห้อง + ปุ่มสลับเป้าใน 2v2)
function updateEnemyTargetingUI(playersMap) {
  const enemies = Object.values(playersMap).filter((p) => p.team !== state.team);
  const aliveEnemies = enemies.filter((p) => (p.hp || 0) > 0);

  if (enemies.length === 0) {
    dom.waitingOpponentPill.classList.remove("hidden");
    dom.targetSelectorBar.classList.add("hidden");
    state.selectedEnemyId = null;
    state.opponentReadyNotified = false;
    return;
  }

  // ทันทีที่คู่ต่อสู้เข้าห้อง ซ่อนป้ายรอและแจ้งให้ยิงได้เลย!
  dom.waitingOpponentPill.classList.add("hidden");
  if (!state.opponentReadyNotified) {
    state.opponentReadyNotified = true;
    showEventBanner("⚔️ คู่ต่อสู้เข้าห้องแล้ว! ส่องกล้องหลังแล้วยิงได้เลย!", 3000);
  }

  // ล็อกเป้าศัตรูที่ยังมีชีวิตอยู่ให้อัตโนมัติ
  if (!state.selectedEnemyId || !aliveEnemies.some((e) => e.id === state.selectedEnemyId)) {
    state.selectedEnemyId = aliveEnemies.length > 0 ? aliveEnemies[0].id : enemies[0].id;
  }

  // ถ้าโหมด 2v2 มีศัตรูมากกว่า 1 คน แสดงแถบสลับเป้าเล็กๆ ด้านบน
  if (aliveEnemies.length > 1) {
    dom.targetSelectorBar.classList.remove("hidden");
    dom.targetSelectorBar.innerHTML = aliveEnemies
      .map(
        (e) => `
          <button class="target-chip ${e.id === state.selectedEnemyId ? "active" : ""}" data-eid="${e.id}">
            🎯 ${escapeHtml(e.name)} (${Math.round(e.hp)})
          </button>
        `
      )
      .join("");
    dom.targetSelectorBar.querySelectorAll(".target-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedEnemyId = btn.dataset.eid;
        updateEnemyTargetingUI(state.roomData?.players || {});
      });
    });
  } else {
    dom.targetSelectorBar.classList.add("hidden");
  }
}

// แสดงวิดีโอในโหมดคนดู (Spectator)
function renderSpectatorGrid(room) {
  const players = Object.values(room.players || {});
  dom.spectatorVideoGrid.className = room.mode === "2v2" ? "grid-2x2" : "";

  const activeIds = new Set(players.map((p) => p.id));
  Array.from(dom.spectatorVideoGrid.children).forEach((el) => {
    if (!activeIds.has(el.dataset.playerId)) el.remove();
  });

  players.forEach((p) => {
    let slot = dom.spectatorVideoGrid.querySelector(`.spec-slot[data-player-id="${p.id}"]`);
    if (!slot) {
      slot = document.createElement("div");
      slot.className = "spec-slot";
      slot.dataset.playerId = p.id;
      slot.innerHTML = `
        <video autoplay playsinline webkit-playsinline muted></video>
        <div class="spec-label">${p.team === "blue" ? "🔵" : "🔴"} ${escapeHtml(p.name)}</div>
      `;
      dom.spectatorVideoGrid.appendChild(slot);
      if (state.remoteStreams[p.id]) {
        attachStreamToSpectatorSlot(p.id, state.remoteStreams[p.id]);
      }
    }
    const label = slot.querySelector(".spec-label");
    if (label) {
      label.textContent = `${p.team === "blue" ? "🔵" : "🔴"} ${p.name} • ${Math.round(p.hp || 0)} HP • ⭐${p.score || 0}`;
    }
  });
}

function attachStreamToSpectatorSlot(playerId, stream) {
  const slot = dom.spectatorVideoGrid.querySelector(`.spec-slot[data-player-id="${playerId}"]`);
  if (!slot) return;
  const video = slot.querySelector("video");
  if (video && video.srcObject !== stream) {
    video.srcObject = stream;
    video.play().catch(() => {});
  }
}

// ============================================================================
// 13. จัดการสถานะตัวเอง (โดนยิง, พิษ, สตั๊น)
// ============================================================================
function handleMyPlayerUpdates(me) {
  if (state.lastKnownHp !== null && me.hp < state.lastKnownHp) {
    dom.damageFlash.classList.add("show");
    setTimeout(() => dom.damageFlash.classList.remove("show"), 180);
  }
  state.lastKnownHp = me.hp;

  if (me.poisonedAt && me.poisonedAt > state.lastProcessedPoisonTs) {
    state.lastProcessedPoisonTs = me.poisonedAt;
    applyPoisonToSelf();
  }

  if (me.stunnedAt && me.stunnedAt > state.lastProcessedStunTs) {
    state.lastProcessedStunTs = me.stunnedAt;
    applyStunToSelf();
  }
}

function applyPoisonToSelf() {
  if (state.poisonTimerId) clearInterval(state.poisonTimerId);
  dom.poisonOverlay.classList.remove("hidden");
  showEventBanner("☠️ คุณติดพิษ! (-4 HP/วินาที นาน 5 วิ)", 2500);

  let ticks = 0;
  state.poisonTimerId = setInterval(() => {
    ticks++;
    if (state.matchEnded || !state.roomCode || ticks > 5) {
      clearInterval(state.poisonTimerId);
      state.poisonTimerId = null;
      dom.poisonOverlay.classList.add("hidden");
      return;
    }

    const myHpRef = db.ref(`rooms/${state.roomCode}/players/${state.playerId}/hp`);
    myHpRef.transaction((currentHp) => {
      if (currentHp === null || currentHp <= 0) return currentHp;
      return Math.max(0, currentHp - 4);
    });
  }, 1000);
}

function applyStunToSelf() {
  state.isStunned = true;
  cancelCharge();
  dom.stunOverlay.classList.remove("hidden");

  let remaining = 2.5;
  dom.stunTimer.textContent = `${remaining.toFixed(1)}s`;

  const interval = setInterval(() => {
    remaining -= 0.1;
    if (remaining <= 0) {
      clearInterval(interval);
      state.isStunned = false;
      dom.stunOverlay.classList.add("hidden");
    } else {
      dom.stunTimer.textContent = `${remaining.toFixed(1)}s`;
    }
  }, 100);
}

// ============================================================================
// 14. MediaPipe Face Detection บนกล้องหลังของเราเอง (จับหัว + ลำตัวศัตรูตรงหน้า)
// ============================================================================
function initFaceDetection() {
  if (typeof FaceDetection === "undefined") {
    console.warn("ไม่พบไลบรารี MediaPipe FaceDetection");
    return;
  }

  state.faceDetection = new FaceDetection({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/face_detection/${file}`
  });

  state.faceDetection.setOptions({
    model: "short",
    minDetectionConfidence: 0.45
  });

  state.faceDetection.onResults(onFaceDetectionResults);
  state.aiRunning = true;
  requestAnimationFrame(aiDetectionLoop);
}

async function aiDetectionLoop() {
  if (!state.aiRunning) return;

  if (!state.aiBusy && state.faceDetection && dom.arVideo.readyState >= 2 && dom.arVideo.videoWidth > 0) {
    state.aiBusy = true;
    try {
      await state.faceDetection.send({ image: dom.arVideo });
    } catch (_) {
    } finally {
      state.aiBusy = false;
    }
  }

  requestAnimationFrame(aiDetectionLoop);
}

function onFaceDetectionResults(results) {
  const canvas = dom.arHitboxCanvas;
  const rect = dom.arCameraStage.getBoundingClientRect();

  if (canvas.width !== Math.round(rect.width) || canvas.height !== Math.round(rect.height)) {
    canvas.width = Math.round(rect.width);
    canvas.height = Math.round(rect.height);
  }

  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // เช็กว่าศัตรูเป้าหมายกำลังใช้สกิลหายตัว (Stealth) อยู่หรือไม่
  const enemy = getActiveTargetEnemy();
  const isEnemyStealthed = enemy && (enemy.stealthUntil || 0) > Date.now();
  if (isEnemyStealthed) {
    state.detectedTargets = [];
    // แจ้งเตือนเล็กๆ บน Canvas ว่าศัตรูหายตัว
    ctx.fillStyle = "rgba(168, 85, 247, 0.85)";
    ctx.font = "bold 14px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("👻 ศัตรูกำลังหายตัว (ซ่อน Hitbox)", canvas.width / 2, canvas.height - 96);
    return;
  }

  const detections = results.detections || [];
  if (detections.length === 0) {
    state.detectedTargets = [];
    return;
  }

  const targets = [];

  detections.forEach((det) => {
    const mappedHead = mapNormalizedBoxToCoveredRect(det.boundingBox, dom.arVideo, rect);

    // คำนวณกรอบลำตัว (Body) ใต้ศีรษะ
    const bodyW = mappedHead.w * 2.0;
    const bodyH = mappedHead.h * 2.5;
    const bodyX = mappedHead.x + mappedHead.w / 2 - bodyW / 2;
    const bodyY = mappedHead.y + mappedHead.h * 1.05;

    targets.push({
      head: { x: mappedHead.x, y: mappedHead.y, w: mappedHead.w, h: mappedHead.h },
      body: { x: bodyX, y: bodyY, w: bodyW, h: bodyH }
    });

    // วาดกรอบลำตัว (สีฟ้า)
    ctx.strokeStyle = "rgba(56, 189, 248, 0.9)";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(bodyX, bodyY, bodyW, bodyH);

    // วาดกรอบหัว Headshot (สีแดง)
    ctx.strokeStyle = "rgba(239, 68, 68, 0.95)";
    ctx.lineWidth = 3;
    ctx.strokeRect(mappedHead.x, mappedHead.y, mappedHead.w, mappedHead.h);

    // ป้าย HEAD
    ctx.fillStyle = "rgba(239, 68, 68, 0.9)";
    ctx.fillRect(mappedHead.x, Math.max(0, mappedHead.y - 18), 46, 18);
    ctx.fillStyle = "#fff";
    ctx.font = "bold 11px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("HEAD", mappedHead.x + 6, Math.max(13, mappedHead.y - 5));
  });

  state.detectedTargets = targets;
}

function mapNormalizedBoxToCoveredRect(box, video, containerRect) {
  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const cw = containerRect.width;
  const ch = containerRect.height;

  const videoRatio = vw / vh;
  const containerRatio = cw / ch;

  let drawW, drawH, offsetX, offsetY;
  if (containerRatio > videoRatio) {
    drawW = cw;
    drawH = cw / videoRatio;
    offsetX = 0;
    offsetY = (ch - drawH) / 2;
  } else {
    drawH = ch;
    drawW = ch * videoRatio;
    offsetX = (cw - drawW) / 2;
    offsetY = 0;
  }

  const w = box.width * drawW;
  const h = box.height * drawH;
  const x = offsetX + (box.xCenter - box.width / 2) * drawW;
  const y = offsetY + (box.yCenter - box.height / 2) * drawH;

  return { x, y, w, h };
}

function getActiveTargetEnemy() {
  const players = state.roomData?.players || {};
  if (state.selectedEnemyId && players[state.selectedEnemyId] && players[state.selectedEnemyId].hp > 0) {
    return players[state.selectedEnemyId];
  }
  return Object.values(players).find((p) => p.team !== state.team && (p.hp || 0) > 0) || null;
}

// ============================================================================
// 15. กลไกการยิง (FIRE) + ชาร์จพลัง + คำนวณดาเมจและเก็บคะแนน Score
// ============================================================================
function setupFireButtonEvents() {
  const startCharge = (e) => {
    e.preventDefault();
    if (state.role !== "player" || state.isStunned || state.matchEnded) return;
    const me = state.roomData?.players?.[state.playerId];
    if (!me || me.hp <= 0) return;

    state.isCharging = true;
    state.chargeStartTime = performance.now();
    dom.fireBtn.classList.add("charging");
    updateChargeRing();
  };

  const releaseFire = (e) => {
    e.preventDefault();
    if (!state.isCharging) return;

    const heldMs = performance.now() - state.chargeStartTime;
    const isChargedShot = heldMs >= CHARGE_THRESHOLD_MS;
    cancelCharge();
    executeShot(isChargedShot);
  };

  dom.fireBtn.addEventListener("touchstart", startCharge, { passive: false });
  dom.fireBtn.addEventListener("touchend", releaseFire, { passive: false });
  dom.fireBtn.addEventListener("touchcancel", () => cancelCharge());

  dom.fireBtn.addEventListener("mousedown", startCharge);
  window.addEventListener("mouseup", releaseFire);
}

function updateChargeRing() {
  if (!state.isCharging) return;
  const elapsed = performance.now() - state.chargeStartTime;
  const progress = Math.min(1, elapsed / CHARGE_THRESHOLD_MS);
  dom.chargeRingProgress.style.strokeDashoffset = CHARGE_RING_CIRCUMFERENCE * (1 - progress);
  dom.chargeRingProgress.classList.toggle("charged", progress >= 1);
  state.chargeRafId = requestAnimationFrame(updateChargeRing);
}

function cancelCharge() {
  state.isCharging = false;
  if (state.chargeRafId) cancelAnimationFrame(state.chargeRafId);
  dom.fireBtn.classList.remove("charging");
  dom.chargeRingProgress.style.strokeDashoffset = CHARGE_RING_CIRCUMFERENCE;
  dom.chargeRingProgress.classList.remove("charged");
}

function executeShot(isChargedShot) {
  if (state.isStunned || state.matchEnded) return;

  // ถ้ากำลังหายตัว (Stealth) อยู่ เมื่อกดยิงจะหลุดทันที
  const me = state.roomData?.players?.[state.playerId];
  if (me && (me.stealthUntil || 0) > Date.now()) {
    db.ref(`rooms/${state.roomCode}/players/${state.playerId}/stealthUntil`).set(0);
  }

  // พิกัดเป้าเล็งตรงกลางจอ
  const rect = dom.arCameraStage.getBoundingClientRect();
  const cx = rect.width / 2;
  const cy = rect.height / 2;

  // 1) ตรวจกล่องพยาบาลจาก Admin Event
  if (state.medkitActive && !dom.medkitTarget.classList.contains("hidden")) {
    const mRect = dom.medkitTarget.getBoundingClientRect();
    const screenCx = window.innerWidth / 2;
    const screenCy = window.innerHeight / 2;
    if (screenCx >= mRect.left && screenCx <= mRect.right && screenCy >= mRect.top && screenCy <= mRect.bottom) {
      state.medkitActive = false;
      dom.medkitTarget.classList.add("hidden");
      db.ref(`rooms/${state.roomCode}/players/${state.playerId}`).transaction((player) => {
        if (!player || player.hp <= 0) return player;
        player.hp = Math.min(player.maxHp || 100, player.hp + 35);
        return player;
      });
      showHitFeedback("➕ +35 HP!", "#22c55e");
      return;
    }
  }

  // 2) ตรวจว่ามีศัตรูอยู่ในห้องพร้อมให้ยิงหรือยัง
  const targetEnemy = getActiveTargetEnemy();
  if (!targetEnemy) {
    showHitFeedback("รอคู่ต่อสู้เข้าห้อง...", "#94a3b8");
    return;
  }

  // 3) ตรวจว่าเป้าเล็งกลางจอตรงกับกรอบ HEAD หรือ BODY ที่กล้องหลังจับได้หรือไม่
  let hitZone = null;
  for (const t of state.detectedTargets) {
    if (isPointInRect(cx, cy, t.head)) {
      hitZone = "head";
      break;
    }
    if (isPointInRect(cx, cy, t.body)) {
      hitZone = "body";
      break;
    }
  }

  const appliedSkill = state.armedSkill;
  if (appliedSkill) {
    state.armedSkill = null;
    updateSkillArmedUI();
  }

  if (!hitZone) {
    showHitFeedback(isChargedShot ? "⚡ พลาดเป้า!" : "พลาด!", "#94a3b8");
    return;
  }

  // คำนวณดาเมจและคะแนน Score ที่ได้รับ
  const baseDamage = isChargedShot ? CHARGED_DAMAGE : NORMAL_DAMAGE;
  let finalDamage = baseDamage;
  let gainedScore = 0;
  let feedbackText = "";
  let feedbackColor = "#38bdf8";

  if (hitZone === "head") {
    state.myHeadshotsInMatch++;
    gainedScore = SCORE_POINTS.headshot;
    if (state.settings.oneShotHeadshot) {
      finalDamage = 9999;
      feedbackText = `💀 HEADSHOT! +${gainedScore} pts`;
      feedbackColor = "#ef4444";
    } else {
      finalDamage = Math.round(baseDamage * HEADSHOT_MULTIPLIER);
      feedbackText = `🎯 HEADSHOT -${finalDamage} (+${gainedScore} pts)`;
      feedbackColor = "#f59e0b";
    }
  } else {
    gainedScore = isChargedShot ? SCORE_POINTS.bodyCharged : SCORE_POINTS.bodyNormal;
    feedbackText = isChargedShot
      ? `🔥 CHARGED -${finalDamage} (+${gainedScore} pts)`
      : `💥 HIT -${finalDamage} (+${gainedScore} pts)`;
    feedbackColor = isChargedShot ? "#fbbf24" : "#38bdf8";
  }

  // ลดเลือดศัตรู + ใส่สถานะสกิล
  db.ref(`rooms/${state.roomCode}/players/${targetEnemy.id}`).transaction((enemy) => {
    if (!enemy || enemy.hp <= 0) return enemy;
    enemy.hp = Math.max(0, enemy.hp - finalDamage);
    if (appliedSkill === "poison") enemy.poisonedAt = Date.now();
    if (appliedSkill === "stun") enemy.stunnedAt = Date.now();
    return enemy;
  });

  // เพิ่มคะแนน Score ให้ตัวเองในห้องแบบเรียลไทม์
  state.myScoreInMatch += gainedScore;
  db.ref(`rooms/${state.roomCode}/players/${state.playerId}`).transaction((player) => {
    if (!player) return player;
    player.score = (player.score || 0) + gainedScore;
    if (hitZone === "head") player.headshots = (player.headshots || 0) + 1;
    return player;
  });

  if (appliedSkill === "poison") feedbackText += " ☠️";
  if (appliedSkill === "stun") feedbackText += " ⚡";

  showHitFeedback(feedbackText, feedbackColor);
}

function isPointInRect(px, py, rect) {
  return px >= rect.x && px <= rect.x + rect.w && py >= rect.y && py <= rect.y + rect.h;
}

function showHitFeedback(text, color) {
  dom.hitFeedback.textContent = text;
  dom.hitFeedback.style.color = color;
  dom.hitFeedback.classList.add("show");
  clearTimeout(dom.hitFeedback._t);
  dom.hitFeedback._t = setTimeout(() => {
    dom.hitFeedback.classList.remove("show");
  }, 800);
}

// ============================================================================
// 16. ระบบสกิลพิเศษ 3 ปุ่ม (Poison, Stun, Stealth) พร้อม Cooldown
// ============================================================================
function activateSkill(skillName) {
  if (state.role !== "player" || state.isStunned || state.matchEnded) return;
  const now = Date.now();
  if (now < state.skillReadyAt[skillName]) return;

  state.skillReadyAt[skillName] = now + SKILL_COOLDOWNS[skillName];

  if (skillName === "stealth") {
    db.ref(`rooms/${state.roomCode}/players/${state.playerId}/stealthUntil`).set(now + 4000);
    showEventBanner("👻 หายตัว 4 วินาที! (ซ่อน Hitbox บนจอศัตรู)", 2200);
  } else if (skillName === "poison") {
    state.armedSkill = "poison";
    showEventBanner("☠️ บัฟกระสุนพิษพร้อมใช้งาน!", 1800);
  } else if (skillName === "stun") {
    state.armedSkill = "stun";
    showEventBanner("⚡ บัฟกระสุนสตั๊นพร้อมใช้งาน!", 1800);
  }

  updateSkillArmedUI();
  updateCooldownUI();
}

function updateSkillArmedUI() {
  dom.skillPoison.classList.toggle("armed", state.armedSkill === "poison");
  dom.skillStun.classList.toggle("armed", state.armedSkill === "stun");
}

function startCooldownLoop() {
  if (state.cooldownInterval) clearInterval(state.cooldownInterval);
  state.cooldownInterval = setInterval(updateCooldownUI, 200);
}

function updateCooldownUI() {
  const now = Date.now();
  [
    { key: "poison", btn: dom.skillPoison },
    { key: "stun", btn: dom.skillStun },
    { key: "stealth", btn: dom.skillStealth }
  ].forEach(({ key, btn }) => {
    const remainMs = state.skillReadyAt[key] - now;
    const overlay = btn.querySelector(".skill-cd-overlay");
    if (remainMs > 0) {
      btn.disabled = true;
      overlay.classList.remove("hidden");
      overlay.textContent = Math.ceil(remainMs / 1000);
    } else {
      btn.disabled = false;
      overlay.classList.add("hidden");
    }
  });
}

// ============================================================================
// 17. ระบบแชตคนดู (ไม่เกิน 3 บรรทัด เหนือปุ่มสกิล จางหายใน 5 วินาที)
// ============================================================================
function sendSpectatorChat() {
  const text = dom.spectatorChatInput.value.trim();
  if (!text || !state.roomCode) return;

  db.ref(`rooms/${state.roomCode}/chat`).push({
    name: state.nickname,
    text,
    ts: Date.now()
  });
  dom.spectatorChatInput.value = "";
}

function listenSpectatorChat(roomCode) {
  const joinedAt = Date.now();
  state.chatRef = db.ref(`rooms/${roomCode}/chat`).limitToLast(5);
  state.chatRef.on("child_added", (snap) => {
    const msg = snap.val();
    if (!msg || (msg.ts && msg.ts < joinedAt - 1000)) return;
    if (state.role === "player") {
      pushPlayerChatToast(msg.name, msg.text);
    }
  });
}

function pushPlayerChatToast(senderName, text) {
  const toast = document.createElement("div");
  toast.className = "chat-toast";
  toast.innerHTML = `<span class="chat-name">${escapeHtml(senderName)}:</span>${escapeHtml(text)}`;
  dom.playerChatOverlay.appendChild(toast);

  while (dom.playerChatOverlay.children.length > 3) {
    dom.playerChatOverlay.firstElementChild.remove();
  }

  setTimeout(() => {
    toast.classList.add("fade-out");
    setTimeout(() => toast.remove(), 400);
  }, 4600);
}

// ============================================================================
// 18. รับเหตุการณ์ป่วนเกมจาก Admin Dashboard (Live Events)
// ============================================================================
function listenAdminLiveEvents() {
  const joinedAt = Date.now();
  state.eventRef = db.ref("liveEvent");
  state.eventRef.on("value", (snap) => {
    const ev = snap.val();
    if (!ev || !ev.id || ev.id === state.lastProcessedEventId) return;
    if (ev.ts && ev.ts < joinedAt) return;

    state.lastProcessedEventId = ev.id;

    if (ev.type === "medkit" && state.role === "player") {
      state.medkitActive = true;
      dom.medkitTarget.classList.remove("hidden");
      showEventBanner("➕ กล่องพยาบาลกลางจอ! ยิงเพื่อรับ +35 HP", 4000);
      setTimeout(() => {
        state.medkitActive = false;
        dom.medkitTarget.classList.add("hidden");
      }, 10000);
    } else if (ev.type === "flip" && state.role === "player") {
      dom.gameScreen.classList.add("flipped");
      showEventBanner("🙃 หน้าจอกลับด้าน 10 วินาที!", 3000);
      clearTimeout(state.flipTimeoutId);
      state.flipTimeoutId = setTimeout(() => {
        dom.gameScreen.classList.remove("flipped");
      }, 10000);
    } else if (ev.type === "suddenDeath") {
      showEventBanner("💀 SUDDEN DEATH! เลือดทุกคนเหลือ 1 HP!", 4000);
      if (state.role === "player" && state.roomCode) {
        db.ref(`rooms/${state.roomCode}/players/${state.playerId}/hp`).transaction((hp) =>
          hp && hp > 0 ? 1 : hp
        );
      }
    }
  });
}

function showEventBanner(text, duration = 2500) {
  dom.eventBanner.textContent = text;
  dom.eventBanner.classList.remove("hidden");
  clearTimeout(dom.eventBanner._t);
  dom.eventBanner._t = setTimeout(() => {
    dom.eventBanner.classList.add("hidden");
  }, duration);
}

// ============================================================================
// 19. ตรวจสอบผู้ชนะ บันทึก Score ลง Leaderboard และปุ่มเล่นรอบใหม่ (Rematch)
// ============================================================================
function checkMatchWinner(playersMap) {
  if (state.matchEnded) return;
  const players = Object.values(playersMap);
  const bluePlayers = players.filter((p) => p.team === "blue");
  const redPlayers = players.filter((p) => p.team === "red");

  if (bluePlayers.length === 0 || redPlayers.length === 0) return;

  const blueAlive = bluePlayers.some((p) => (p.hp || 0) > 0);
  const redAlive = redPlayers.some((p) => (p.hp || 0) > 0);

  if (!blueAlive || !redAlive) {
    state.matchEnded = true;
    const winningTeam = blueAlive ? "blue" : "red";
    const didIWin = state.role === "player" && state.team === winningTeam;

    // โบนัสชนะรอบ +100 Score
    const bonusWin = didIWin ? SCORE_POINTS.winRound : 0;
    const roundTotalScore = state.myScoreInMatch + bonusWin;

    dom.gameoverTitle.textContent =
      winningTeam === "blue" ? "🔵 ทีมสีน้ำเงิน (BLUE) ชนะ!" : "🔴 ทีมสีแดง (RED) ชนะ!";

    dom.gameoverDesc.textContent =
      state.role === "spectator"
        ? "จบรอบการดวลแล้ว!"
        : `คะแนนรอบนี้: ${roundTotalScore} pts${didIWin ? " (รวมโบนัสชนะ +100)" : ""} • Headshot: ${state.myHeadshotsInMatch}`;

    dom.gameoverModal.classList.remove("hidden");

    if (state.role === "player") {
      if (bonusWin > 0) {
        db.ref(`rooms/${state.roomCode}/players/${state.playerId}/score`).transaction(
          (s) => (s || 0) + bonusWin
        );
      }
      recordLeaderboardStats(state.nickname, didIWin, state.myHeadshotsInMatch, roundTotalScore);
      state.myScoreInMatch = 0;
      state.myHeadshotsInMatch = 0;
    }
  }
}

// กดเล่นรอบใหม่ทันทีโดยไม่ต้องออกจากห้อง (รีเซ็ต HP ทุกคนเต็ม)
async function handleRematch() {
  if (!state.roomCode || !state.roomData || !db) return;
  const players = state.roomData.players || {};
  const startingHp = state.settings.startingHp || state.roomData.startingHp || 100;
  const updates = {};

  Object.keys(players).forEach((pid) => {
    updates[`rooms/${state.roomCode}/players/${pid}/hp`] = startingHp;
    updates[`rooms/${state.roomCode}/players/${pid}/maxHp`] = startingHp;
    updates[`rooms/${state.roomCode}/players/${pid}/stealthUntil`] = 0;
  });
  updates[`rooms/${state.roomCode}/roundId`] = (state.roomData.roundId || 1) + 1;

  await db.ref().update(updates);
}

function recordLeaderboardStats(name, didWin, headshots, score) {
  if (!db || !name) return;
  const safeKey = name.toLowerCase().replace(/[.#$\[\]/\s]+/g, "_");
  db.ref(`leaderboard/${safeKey}`).transaction((entry) => {
    if (!entry) {
      return {
        name,
        score: score || 0,
        wins: didWin ? 1 : 0,
        headshots: headshots || 0
      };
    }
    entry.name = name;
    entry.score = (entry.score || 0) + (score || 0);
    entry.wins = (entry.wins || 0) + (didWin ? 1 : 0);
    entry.headshots = (entry.headshots || 0) + (headshots || 0);
    return entry;
  });
}

// ============================================================================
// 20. ออกจากห้องและคืนทรัพยากรทั้งหมด
// ============================================================================
function leaveRoom(roomAlreadyDeleted) {
  state.aiRunning = false;
  cancelCharge();

  if (state.cooldownInterval) clearInterval(state.cooldownInterval);
  if (state.poisonTimerId) clearInterval(state.poisonTimerId);
  clearTimeout(state.flipTimeoutId);

  if (state.roomRef) state.roomRef.off();
  if (state.chatRef) state.chatRef.off();
  if (state.eventRef) state.eventRef.off();

  if (!roomAlreadyDeleted && state.roomCode && state.playerId && db) {
    const path = state.role === "player" ? "players" : "spectators";
    db.ref(`rooms/${state.roomCode}/${path}/${state.playerId}`).remove();
  }

  if (state.peer) {
    state.peer.destroy();
    state.peer = null;
  }

  if (state.localStream) {
    state.localStream.getTracks().forEach((t) => t.stop());
    state.localStream = null;
  }

  if (document.fullscreenElement && document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }

  dom.gameScreen.classList.remove("flipped");
  dom.poisonOverlay.classList.add("hidden");
  dom.stunOverlay.classList.add("hidden");
  dom.medkitTarget.classList.add("hidden");
  dom.gameoverModal.classList.add("hidden");
  dom.gameScreen.classList.add("hidden");
  dom.lobbyScreen.classList.remove("hidden");

  state.roomCode = null;
  state.roomData = null;
  state.activeCalls = {};
  state.remoteStreams = {};
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

document.addEventListener("DOMContentLoaded", initApp);
