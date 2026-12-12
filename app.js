/* ============================================================================
   AR Camera Duel 2v2 - ไฟล์ควบคุมระบบเกมหลัก (app.js)
   รองรับ iOS Safari, Android Chrome, WebRTC (PeerJS v1.5.4),
   MediaPipe Face Detection และ Firebase Realtime Database (SDK v10 Compat)
   ============================================================================ */

// ============================================================================
// 1. ตั้งค่า Firebase Realtime Database (นำค่าจาก Firebase Console มาวางที่นี่)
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

// ตรวจสอบว่าผู้ใช้กรอกค่า firebaseConfig แล้วหรือยัง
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
// 2. ตั้งค่า PeerJS (WebRTC) พร้อม Google Public STUN และโครงสร้าง TURN Server
// ============================================================================
const PEER_CONFIG = {
  debug: 1,
  config: {
    iceServers: [
      // Public STUN Server ของ Google (ใช้งานฟรี)
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:stun2.l.google.com:19302" },

      // ----------------------------------------------------------------------
      // ช่องสำหรับใส่ TURN Server (จำเป็นเมื่อเล่นข้ามเครือข่าย 4G/5G กับ Wi-Fi)
      // สามารถสมัครฟรีได้ที่ Metered.ca หรือ Twilio แล้วนำมาปลดคอมเมนต์ด้านล่าง
      // ----------------------------------------------------------------------
      /*
      {
        urls: "turn:a.relay.metered.ca:80",
        username: "YOUR_TURN_USERNAME",
        credential: "YOUR_TURN_PASSWORD"
      },
      {
        urls: "turn:a.relay.metered.ca:443?transport=tcp",
        username: "YOUR_TURN_USERNAME",
        credential: "YOUR_TURN_PASSWORD"
      }
      */
    ]
  }
};

// ============================================================================
// 3. ค่าคงที่กติกาเกมและสกิล
// ============================================================================
const CHARGE_THRESHOLD_MS = 1200; // กดแช่เกิน 1.2 วินาทีเพื่อยิงชาร์จพลัง
const NORMAL_DAMAGE = 15;         // ดาเมจยิงปกติ
const CHARGED_DAMAGE = 45;        // ดาเมจยิงชาร์จพลัง
const HEADSHOT_MULTIPLIER = 2.5;  // ตัวคูณดาเมจ Headshot (เมื่อปิด One-Shot)
const CHARGE_RING_CIRCUMFERENCE = 2 * Math.PI * 36; // เส้นรอบวงเกจชาร์จ (r=36)

const SKILL_COOLDOWNS = {
  poison: 12000,  // คูลดาวน์ติดพิษ 12 วินาที
  stun: 15000,    // คูลดาวน์สตั๊น 15 วินาที
  stealth: 14000  // คูลดาวน์หายตัว 14 วินาที
};

// ============================================================================
// 4. ตัวแปรสถานะของเกม (Game State)
// ============================================================================
const state = {
  selectedMode: "1v1",      // โหมดที่เลือกใน Lobby ('1v1' หรือ '2v2')
  roomCode: null,           // รหัสห้อง 4 ตัวอักษร
  roomMode: "1v1",          // โหมดของห้องปัจจุบัน
  role: "player",           // 'player' หรือ 'spectator'
  playerId: null,           // ไอดีผู้เล่น/คนดู (ใช้เป็น PeerJS ID ด้วย)
  nickname: "",             // ชื่อเล่น
  team: null,               // 'blue' หรือ 'red' (null สำหรับคนดู)
  facingMode: "user",       // กล้องหน้า ('user') หรือกล้องหลัง ('environment')

  // กติกาที่ซิงก์มาจาก Admin Dashboard
  settings: {
    startingHp: 100,
    oneShotHeadshot: true
  },

  // ข้อมูลห้องล่าสุดจาก Firebase
  roomData: null,
  matchEnded: false,
  myHeadshotsInMatch: 0,

  // WebRTC & Media
  peer: null,
  localStream: null,
  activeCalls: {},          // { remotePeerId: MediaConnection }
  remoteStreams: {},        // { remotePeerId: MediaStream }

  // MediaPipe Face Detection & Hitboxes
  faceDetection: null,
  aiRunning: false,
  aiBusy: false,
  aiScanIndex: 0,           // ใช้สลับสแกนศัตรู 2 ช่องในโหมด 2v2
  aiCurrentTargetId: null,
  hitboxes: {},             // { enemyId: { head: {x,y,w,h}, body: {x,y,w,h}, updatedAt } }

  // กลไกยิงและชาร์จพลัง
  isCharging: false,
  chargeStartTime: 0,
  chargeRafId: null,

  // สกิลและสถานะผิดปกติ
  armedSkill: null,         // 'poison' หรือ 'stun' ที่บัฟกระสุนนัดถัดไป
  skillReadyAt: { poison: 0, stun: 0, stealth: 0 },
  cooldownInterval: null,
  isStunned: false,
  poisonTimerId: null,
  lastProcessedPoisonTs: 0,
  lastProcessedStunTs: 0,
  lastProcessedEventId: null,
  lastKnownHp: null,

  // กล่องพยาบาลจาก Admin Event
  medkitActive: false,
  flipTimeoutId: null,

  // Firebase listeners สำหรับถอดออกเมื่อออกจากห้อง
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

  videoGrid: document.getElementById("video-grid"),
  selfPipWrapper: document.getElementById("self-pip-wrapper"),
  selfVideo: document.getElementById("self-video"),
  roomBadge: document.getElementById("room-badge"),
  btnSwitchCam: document.getElementById("btn-switch-cam"),
  btnLeaveRoom: document.getElementById("btn-leave-room"),
  bluePlayersHp: document.getElementById("blue-players-hp"),
  redPlayersHp: document.getElementById("red-players-hp"),
  blueTeamStatus: document.getElementById("blue-team-status"),
  redTeamStatus: document.getElementById("red-team-status"),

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
  btnBackLobby: document.getElementById("btn-back-lobby")
};

// ============================================================================
// 6. เริ่มต้นแอปพลิเคชันและผูก Event หน้า Lobby
// ============================================================================
function initApp() {
  // แสดงเตือนถ้ายังไม่ได้ใส่ firebaseConfig
  if (!isFirebaseConfigured) {
    dom.configWarning.classList.remove("hidden");
  } else {
    listenSettings();
    listenLeaderboard();
  }

  // โหลดชื่อเล่นที่เคยกรอกไว้
  const savedName = localStorage.getItem("ar_duel_nickname");
  if (savedName) dom.nicknameInput.value = savedName;

  // สลับโหมด 1v1 / 2v2
  dom.modeBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      dom.modeBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.selectedMode = btn.dataset.mode;
    });
  });

  // ปุ่มสร้างห้อง / เข้าร่วมสู้ / เข้าชม
  dom.btnCreateRoom.addEventListener("click", handleCreateRoom);
  dom.btnJoinRoom.addEventListener("click", handleJoinRoom);
  dom.btnSpectateRoom.addEventListener("click", handleSpectateRoom);

  // ปุ่มในหน้าจอเกม
  dom.btnSwitchCam.addEventListener("click", switchCamera);
  dom.btnLeaveRoom.addEventListener("click", () => leaveRoom(false));
  dom.btnBackLobby.addEventListener("click", () => leaveRoom(false));

  // ผูกปุ่มสกิล 3 ปุ่ม
  dom.skillPoison.addEventListener("click", () => activateSkill("poison"));
  dom.skillStun.addEventListener("click", () => activateSkill("stun"));
  dom.skillStealth.addEventListener("click", () => activateSkill("stealth"));

  // ผูกปุ่มยิง FIRE (รองรับทั้ง Touch มือถือและ Mouse)
  setupFireButtonEvents();

  // ผูกช่องแชตคนดู
  dom.spectatorChatSend.addEventListener("click", sendSpectatorChat);
  dom.spectatorChatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") sendSpectatorChat();
  });

  // ล้างข้อมูลผู้เล่นอัตโนมัติเมื่อปิดหน้าเว็บ
  window.addEventListener("beforeunload", () => {
    if (state.roomCode && state.playerId && db) {
      const path = state.role === "player" ? "players" : "spectators";
      db.ref(`rooms/${state.roomCode}/${path}/${state.playerId}`).remove();
    }
  });
}

// ============================================================================
// 7. ฟังค่ากติกาจาก Admin และตาราง Leaderboard Top 10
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
        // เรียงตามจำนวนชนะก่อน หากเท่ากันเรียงตามจำนวน Headshot
        if ((b.wins || 0) !== (a.wins || 0)) return (b.wins || 0) - (a.wins || 0);
        return (b.headshots || 0) - (a.headshots || 0);
      })
      .slice(0, 10);

    if (list.length === 0) {
      dom.leaderboardBody.innerHTML = `
        <tr><td colspan="4" style="text-align:center; color:#94a3b8; padding:12px;">ยังไม่มีสถิติการแข่งขัน</td></tr>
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
            <td class="num">${item.wins || 0}</td>
            <td class="num">${item.headshots || 0}</td>
          </tr>
        `;
      })
      .join("");
  });
}

// ============================================================================
// 8. ระบบสร้างห้อง เข้าร่วมสู้ และเข้าชม (Spectator)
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
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // ตัดตัวอักษรสับสน O/0/I/1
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

    // จัดทีมอัตโนมัติตามช่องว่าง (BLUE vs RED)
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
// 9. เข้าสู่หน้าจอเกม (เตรียมกล้อง, PeerJS, MediaPipe และ Firebase Listeners)
// ============================================================================
async function enterGameArena({ roomCode, roomMode, role, team, nickname, startingHp }) {
  state.roomCode = roomCode;
  state.roomMode = roomMode;
  state.role = role;
  state.team = team;
  state.nickname = nickname;
  state.playerId = generatePeerId(role === "player" ? "p" : "s");
  state.matchEnded = false;
  state.myHeadshotsInMatch = 0;
  state.lastKnownHp = startingHp;
  state.armedSkill = null;
  state.skillReadyAt = { poison: 0, stun: 0, stealth: 0 };
  state.hitboxes = {};
  state.activeCalls = {};
  state.remoteStreams = {};

  // ถ้าเป็นผู้เล่น ต้องขอสิทธิ์เปิดกล้องก่อน
  if (role === "player") {
    try {
      await startLocalCamera(state.facingMode);
    } catch (err) {
      showLobbyError("ไม่สามารถเปิดกล้องได้ (ต้องใช้งานผ่าน HTTPS และอนุญาตสิทธิ์กล้อง)");
      return;
    }
  }

  // สลับหน้าจอจาก Lobby ไปหน้าจอเกม
  dom.lobbyScreen.classList.add("hidden");
  dom.gameScreen.classList.remove("hidden");
  dom.gameoverModal.classList.add("hidden");
  dom.playerChatOverlay.innerHTML = "";
  dom.videoGrid.innerHTML = "";

  const teamLabel = role === "spectator" ? "คนดู 👁️" : team === "blue" ? "BLUE 🔵" : "RED 🔴";
  dom.roomBadge.textContent = `ห้อง: ${roomCode} (${roomMode.toUpperCase()}) • ${teamLabel}`;

  // ปรับการแสดงผล UI แยกตามบทบาท (ผู้เล่น vs คนดู)
  if (role === "spectator") {
    dom.selfPipWrapper.classList.add("hidden");
    dom.btnSwitchCam.classList.add("hidden");
    dom.crosshairContainer.classList.add("hidden");
    dom.skillBar.classList.add("hidden");
    dom.fireBtn.classList.add("hidden");
    dom.playerChatOverlay.classList.add("hidden");
    dom.spectatorChatBar.classList.remove("hidden");
  } else {
    dom.selfPipWrapper.classList.remove("hidden");
    dom.btnSwitchCam.classList.remove("hidden");
    dom.crosshairContainer.classList.remove("hidden");
    dom.skillBar.classList.remove("hidden");
    dom.fireBtn.classList.remove("hidden");
    dom.playerChatOverlay.classList.remove("hidden");
    dom.spectatorChatBar.classList.add("hidden");
  }

  // เริ่มต้น PeerJS สำหรับรับส่งวิดีโอ WebRTC
  initPeerConnection();

  // บันทึกตัวตนลง Firebase Realtime Database (ตั้ง onDisconnect ให้ลบออกอัตโนมัติเมื่อหลุด)
  const myNodeRef = db.ref(`rooms/${roomCode}/${role === "player" ? "players" : "spectators"}/${state.playerId}`);
  myNodeRef.onDisconnect().remove();

  if (role === "player") {
    await myNodeRef.set({
      id: state.playerId,
      name: nickname,
      team,
      hp: startingHp,
      maxHp: startingHp,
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

  // เริ่มฟังข้อมูลห้อง, แชตคนดู และ Admin Live Events
  listenRoomState(roomCode);
  listenSpectatorChat(roomCode);
  listenAdminLiveEvents();

  // เริ่ม MediaPipe AI และตัวนับ Cooldown เฉพาะผู้เล่นเท่านั้น (คนดูไม่รัน AI)
  if (role === "player") {
    initFaceDetection();
    startCooldownLoop();
  }
}

// ============================================================================
// 10. ระบบกล้องมือถือ (รองรับ iOS Safari / Android Chrome + สลับกล้องหน้า-หลัง)
// ============================================================================
async function startLocalCamera(facingMode) {
  if (state.localStream) {
    state.localStream.getTracks().forEach((t) => t.stop());
  }

  const constraints = {
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 24, max: 30 }
    },
    audio: false // ปิดไมค์เพื่อลดปัญหา Echo และให้ iOS Autoplay ผ่านง่ายขึ้น
  };

  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  state.localStream = stream;
  dom.selfVideo.srcObject = stream;
  dom.selfVideo.muted = true;

  // สลับการกลับซ้ายขวาสำหรับกล้องหน้า/กล้องหลัง
  if (facingMode === "environment") {
    dom.selfPipWrapper.classList.add("back-cam");
  } else {
    dom.selfPipWrapper.classList.remove("back-cam");
  }

  try {
    await dom.selfVideo.play();
  } catch (_) {}

  return stream;
}

async function switchCamera() {
  if (state.role !== "player") return;
  const nextMode = state.facingMode === "user" ? "environment" : "user";

  try {
    const newStream = await startLocalCamera(nextMode);
    state.facingMode = nextMode;
    const newVideoTrack = newStream.getVideoTracks()[0];

    // เปลี่ยน Video Track ในทุกการเชื่อมต่อ PeerJS ที่เปิดอยู่ทันทีโดยไม่ต้องวางสาย
    Object.values(state.activeCalls).forEach((call) => {
      if (call.peerConnection) {
        const sender = call.peerConnection
          .getSenders()
          .find((s) => s.track && s.track.kind === "video");
        if (sender && newVideoTrack) {
          sender.replaceTrack(newVideoTrack).catch(() => {});
        }
      }
    });
  } catch (err) {
    showEventBanner("ไม่สามารถสลับกล้องได้บนอุปกรณ์นี้", 2000);
  }
}

// ============================================================================
// 11. ระบบ WebRTC PeerJS (เชื่อมต่อวิดีโอระหว่างผู้เล่น และส่งภาพให้คนดู)
// ============================================================================
function initPeerConnection() {
  state.peer = new Peer(state.playerId, PEER_CONFIG);

  state.peer.on("open", () => {
    syncPeerConnections();
  });

  // เมื่อมีคนโทรเข้ามาหาเรา
  state.peer.on("call", (call) => {
    const remoteId = call.peer;

    // ผู้เล่นตอบกลับด้วยกล้องตัวเอง / คนดูตอบกลับแบบรับภาพอย่างเดียว (ไม่ต้องเปิดกล้อง)
    if (state.role === "player" && state.localStream) {
      call.answer(state.localStream);
    } else {
      call.answer();
    }

    registerCallHandlers(remoteId, call);
  });

  state.peer.on("error", (err) => {
    console.warn("PeerJS Warning:", err.type, err.message);
  });
}

function registerCallHandlers(remoteId, call) {
  state.activeCalls[remoteId] = call;

  call.on("stream", (remoteStream) => {
    state.remoteStreams[remoteId] = remoteStream;
    attachStreamToVideoSlot(remoteId, remoteStream);
  });

  call.on("close", () => {
    delete state.activeCalls[remoteId];
    delete state.remoteStreams[remoteId];
  });

  call.on("error", () => {
    delete state.activeCalls[remoteId];
  });
}

// ซิงก์การโทรหาผู้เล่นอื่นและคนดูในห้องตามข้อมูลล่าสุดจาก Firebase
function syncPeerConnections() {
  if (!state.peer || !state.peer.open || !state.roomData) return;

  // เฉพาะผู้เล่นเท่านั้นที่เป็นฝ่ายโทรออกด้วย localStream
  if (state.role !== "player" || !state.localStream) return;

  const players = state.roomData.players || {};
  const spectators = state.roomData.spectators || {};

  // 1) โทรหาผู้เล่นคนอื่น (ใช้เงื่อนไข id น้อยกว่าเป็นฝ่ายโทร เพื่อไม่ให้โทรชนกัน)
  Object.keys(players).forEach((otherId) => {
    if (otherId === state.playerId) return;
    if (state.activeCalls[otherId]) return;

    if (state.playerId < otherId) {
      const call = state.peer.call(otherId, state.localStream);
      if (call) registerCallHandlers(otherId, call);
    }
  });

  // 2) โทรส่งวิดีโอไปหาคนดู (Spectators) ทุกคนในห้อง (คนดูจะได้ดูภาพโดยไม่ต้องเปิดกล้อง)
  Object.keys(spectators).forEach((specId) => {
    if (state.activeCalls[specId]) return;
    const call = state.peer.call(specId, state.localStream);
    if (call) registerCallHandlers(specId, call);
  });
}

// ============================================================================
// 12. ฟังสถานะห้องแบบเรียลไทม์ (HP, ทีม, สกิล, วิดีโอสล็อต, จบเกม)
// ============================================================================
function listenRoomState(roomCode) {
  state.roomRef = db.ref(`rooms/${roomCode}`);
  state.roomRef.on("value", (snap) => {
    const room = snap.val();

    // ถ้าห้องถูกลบโดย Admin ให้ดีดกลับหน้า Lobby
    if (!room) {
      alert("ห้องนี้ถูกปิดโดยผู้ดูแลระบบ (Admin)");
      leaveRoom(true);
      return;
    }

    state.roomData = room;
    syncPeerConnections();
    renderHpBars(room.players || {});
    renderVideoSlots(room);

    // ตรวจสอบสถานะส่วนตัวของผู้เล่น (โดนยิง, ติดพิษ, สตั๊น, หายตัว)
    if (state.role === "player" && room.players && room.players[state.playerId]) {
      handleMyPlayerUpdates(room.players[state.playerId]);
    }

    // ตรวจสอบเงื่อนไขจบเกม (มีผู้เล่นอย่างน้อยฝั่งละ 1 คน และฝั่งใดฝั่งหนึ่ง HP เป็น 0 หมด)
    checkMatchWinner(room.players || {});
  });
}

function renderHpBars(playersMap) {
  const players = Object.values(playersMap);
  const bluePlayers = players.filter((p) => p.team === "blue");
  const redPlayers = players.filter((p) => p.team === "red");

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

// สร้างและอัปเดตช่องแสดงวิดีโอตามโหมด (1v1, 2v2, หรือ Spectator)
function renderVideoSlots(room) {
  const players = Object.values(room.players || {});
  let targetPlayers = [];

  if (state.role === "spectator") {
    // โหมดคนดู: แสดงผู้เล่นทุกคนในห้อง
    targetPlayers = players;
    dom.videoGrid.className = room.mode === "2v2" ? "grid-2x2" : "grid-2-cols";
  } else {
    // โหมดผู้เล่น: แสดงเฉพาะศัตรูฝั่งตรงข้าม (ไม่แสดงเพื่อนร่วมทีมเพื่อไม่ให้ยิงโดนกัน)
    targetPlayers = players.filter((p) => p.team !== state.team);
    dom.videoGrid.className = room.mode === "2v2" ? "grid-2-cols" : "";
  }

  const expectedSlots = state.role === "spectator"
    ? (room.mode === "2v2" ? 4 : 2)
    : (room.mode === "2v2" ? 2 : 1);

  // สร้าง/อัปเดต DOM ของแต่ละช่องโดยไม่ทำลาย <video> เดิมที่กำลังเล่นอยู่
  const activeIds = new Set(targetPlayers.map((p) => p.id));

  // ลบช่องผู้เล่นที่ออกจากห้องไปแล้ว
  Array.from(dom.videoGrid.children).forEach((el) => {
    const pid = el.dataset.playerId;
    if (pid && !activeIds.has(pid)) {
      el.remove();
      delete state.hitboxes[pid];
    }
  });

  // ลบกล่อง waiting เดิมออกก่อนแล้วค่อยเติมตามจำนวนที่ขาด
  dom.videoGrid.querySelectorAll(".waiting-placeholder").forEach((el) => el.remove());

  targetPlayers.forEach((p) => {
    let slot = dom.videoGrid.querySelector(`.video-slot[data-player-id="${p.id}"]`);
    if (!slot) {
      slot = document.createElement("div");
      slot.className = `video-slot team-${p.team}`;
      slot.dataset.playerId = p.id;
      slot.innerHTML = `
        <video autoplay playsinline webkit-playsinline muted></video>
        <canvas class="hitbox-canvas"></canvas>
        <div class="slot-label">${p.team === "blue" ? "🔵" : "🔴"} ${escapeHtml(p.name)}</div>
      `;
      dom.videoGrid.appendChild(slot);

      // ถ้ามี Stream รออยู่แล้วให้ผูกเข้ากับ <video> ทันที
      if (state.remoteStreams[p.id]) {
        attachStreamToVideoSlot(p.id, state.remoteStreams[p.id]);
      }
    }

    // อัปเดตสถานะหายตัว (Stealth) ของศัตรู: จางลง opacity: 0.12 และซ่อนกรอบ Hitbox
    const isStealthed = (p.stealthUntil || 0) > Date.now();
    if (isStealthed && state.role === "player") {
      slot.classList.add("stealthed");
    } else {
      slot.classList.remove("stealthed");
    }

    // อัปเดตป้ายชื่อและสถานะ HP
    const label = slot.querySelector(".slot-label");
    if (label) {
      const hpText = p.hp <= 0 ? "น็อก 💀" : `${Math.round(p.hp)} HP`;
      label.textContent = `${p.team === "blue" ? "🔵" : "🔴"} ${p.name} • ${hpText}`;
    }
  });

  // เติมช่องรอคู่ต่อสู้หากคนยังไม่ครบ
  const missing = Math.max(0, expectedSlots - targetPlayers.length);
  for (let i = 0; i < missing; i++) {
    const waitSlot = document.createElement("div");
    waitSlot.className = "video-slot waiting-placeholder";
    waitSlot.innerHTML = `
      <div class="slot-waiting">
        <div style="font-size:2rem; margin-bottom:8px;">📡</div>
        <div>รอผู้เล่นเข้าห้อง...<br>รหัสห้อง: <strong style="color:#60a5fa; font-size:1.1rem;">${room.code}</strong></div>
      </div>
    `;
    dom.videoGrid.appendChild(waitSlot);
  }
}

function attachStreamToVideoSlot(remoteId, stream) {
  const slot = dom.videoGrid.querySelector(`.video-slot[data-player-id="${remoteId}"]`);
  if (!slot) return;
  const video = slot.querySelector("video");
  if (!video) return;

  if (video.srcObject !== stream) {
    video.srcObject = stream;
    video.play().catch(() => {});
  }
}

// ============================================================================
// 13. จัดการสถานะผู้เล่นตัวเอง (โดนยิง, พิษ, สตั๊น, หายตัว)
// ============================================================================
function handleMyPlayerUpdates(me) {
  // เอฟเฟกต์จอแดงเมื่อเลือดลดลง
  if (state.lastKnownHp !== null && me.hp < state.lastKnownHp) {
    dom.damageFlash.classList.add("show");
    setTimeout(() => dom.damageFlash.classList.remove("show"), 180);
  }
  state.lastKnownHp = me.hp;

  // แสดงสถานะหายตัวบนกรอบ PiP กล้องตัวเอง
  const amStealthed = (me.stealthUntil || 0) > Date.now();
  dom.selfPipWrapper.classList.toggle("stealthed", amStealthed);

  // ตรวจจับสกิลติดพิษ (Poison): ขอบเขียว + เลือดลดวินาทีละ 4 หน่วย นาน 5 วินาที
  if (me.poisonedAt && me.poisonedAt > state.lastProcessedPoisonTs) {
    state.lastProcessedPoisonTs = me.poisonedAt;
    applyPoisonToSelf();
  }

  // ตรวจจับสกิลสตั๊น (Stun): จอขาวโพลน + บล็อกปุ่มทั้งหมด 2.5 วินาที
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

    // ลดเลือดตัวเองลง 4 หน่วยผ่าน Transaction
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
// 14. MediaPipe Face Detection (ตรวจจับหัวและลำตัวศัตรู สลับสแกนใน 2v2)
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
    minDetectionConfidence: 0.5
  });

  state.faceDetection.onResults(onFaceDetectionResults);
  state.aiRunning = true;
  requestAnimationFrame(aiDetectionLoop);
}

async function aiDetectionLoop() {
  if (!state.aiRunning) return;

  if (!state.aiBusy && state.faceDetection) {
    const enemySlots = Array.from(dom.videoGrid.querySelectorAll(".video-slot[data-player-id]"));
    if (enemySlots.length > 0) {
      // สลับสแกนทีละช่อง (รองรับศัตรู 2 ช่องในโหมด 2v2 โดยไม่ชนกัน)
      state.aiScanIndex = state.aiScanIndex % enemySlots.length;
      const slot = enemySlots[state.aiScanIndex];
      state.aiScanIndex++;

      const enemyId = slot.dataset.playerId;
      const video = slot.querySelector("video");
      const isStealthed = slot.classList.contains("stealthed");

      if (isStealthed) {
        // ถ้าศัตรูหายตัว ให้ล้างกรอบ Hitbox ทันที
        delete state.hitboxes[enemyId];
        clearSlotCanvas(slot);
      } else if (video && video.readyState >= 2 && video.videoWidth > 0) {
        state.aiBusy = true;
        state.aiCurrentTargetId = enemyId;
        try {
          await state.faceDetection.send({ image: video });
        } catch (_) {
          // ข้ามเฟรมที่มีข้อผิดพลาด
        } finally {
          state.aiBusy = false;
        }
      }
    }
  }

  requestAnimationFrame(aiDetectionLoop);
}

function onFaceDetectionResults(results) {
  const enemyId = state.aiCurrentTargetId;
  if (!enemyId) return;

  const slot = dom.videoGrid.querySelector(`.video-slot[data-player-id="${enemyId}"]`);
  if (!slot) return;

  const video = slot.querySelector("video");
  const canvas = slot.querySelector("canvas.hitbox-canvas");
  if (!video || !canvas) return;

  // ปรับขนาด Canvas ให้ตรงกับขนาดหน้าจอแสดงผลจริงของช่องวิดีโอ
  const rect = slot.getBoundingClientRect();
  if (canvas.width !== Math.round(rect.width) || canvas.height !== Math.round(rect.height)) {
    canvas.width = Math.round(rect.width);
    canvas.height = Math.round(rect.height);
  }

  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // ถ้าศัตรูหายตัว ไม่วาดกรอบและไม่บันทึก Hitbox
  if (slot.classList.contains("stealthed")) {
    delete state.hitboxes[enemyId];
    return;
  }

  const detections = results.detections || [];
  if (detections.length === 0) {
    // ล้าง Hitbox หากตรวจไม่เจอหน้าเกิน 400ms
    if (state.hitboxes[enemyId] && Date.now() - state.hitboxes[enemyId].updatedAt > 400) {
      delete state.hitboxes[enemyId];
    }
    return;
  }

  // ใช้ใบหน้าที่ใหญ่/ชัดที่สุด
  const box = detections[0].boundingBox;
  const mappedHead = mapNormalizedBoxToCoveredRect(box, video, rect);

  // คำนวณกรอบ "ลำตัว (Body)" ต่อจากใต้คางลงมา
  const bodyW = mappedHead.w * 1.9;
  const bodyH = mappedHead.h * 2.4;
  const bodyX = mappedHead.x + mappedHead.w / 2 - bodyW / 2;
  const bodyY = mappedHead.y + mappedHead.h * 1.05;

  const headScreen = {
    x: rect.left + mappedHead.x,
    y: rect.top + mappedHead.y,
    w: mappedHead.w,
    h: mappedHead.h
  };

  const bodyScreen = {
    x: rect.left + bodyX,
    y: rect.top + bodyY,
    w: bodyW,
    h: bodyH
  };

  state.hitboxes[enemyId] = {
    head: headScreen,
    body: bodyScreen,
    updatedAt: Date.now()
  };

  // วาดกรอบลำตัว (สีฟ้า/เหลือง)
  ctx.strokeStyle = "rgba(56, 189, 248, 0.85)";
  ctx.lineWidth = 2;
  ctx.strokeRect(bodyX, bodyY, bodyW, bodyH);

  // วาดกรอบหัว Headshot (สีแดง)
  ctx.strokeStyle = "rgba(239, 68, 68, 0.95)";
  ctx.lineWidth = 2.5;
  ctx.strokeRect(mappedHead.x, mappedHead.y, mappedHead.w, mappedHead.h);

  // ป้ายกำกับ HEAD
  ctx.fillStyle = "rgba(239, 68, 68, 0.85)";
  ctx.fillRect(mappedHead.x, Math.max(0, mappedHead.y - 16), 44, 16);
  ctx.fillStyle = "#fff";
  ctx.font = "bold 10px sans-serif";
  ctx.fillText("HEAD", mappedHead.x + 6, Math.max(12, mappedHead.y - 4));
}

// แปลงพิกัด MediaPipe (0..1) ให้แม่นยำกับวิดีโอที่ใช้ CSS object-fit: cover
function mapNormalizedBoxToCoveredRect(box, video, containerRect) {
  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 480;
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

function clearSlotCanvas(slot) {
  const canvas = slot.querySelector("canvas.hitbox-canvas");
  if (canvas) {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
}

// ============================================================================
// 15. กลไกการยิง (แตะยิงปกติ 15 / ชาร์จเกิน 1.2 วิ ยิงแรง 45) และการตรวจ Hitbox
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
  const offset = CHARGE_RING_CIRCUMFERENCE * (1 - progress);

  dom.chargeRingProgress.style.strokeDashoffset = offset;
  if (progress >= 1) {
    dom.chargeRingProgress.classList.add("charged");
  } else {
    dom.chargeRingProgress.classList.remove("charged");
  }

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

  // ถ้ากำลังหายตัว (Stealth) อยู่ เมื่อกดยิงจะหลุดจากการหายตัวทันที
  const me = state.roomData?.players?.[state.playerId];
  if (me && (me.stealthUntil || 0) > Date.now()) {
    db.ref(`rooms/${state.roomCode}/players/${state.playerId}/stealthUntil`).set(0);
  }

  // พิกัดเป้าเล็งตรงกลางจอ
  const cx = window.innerWidth / 2;
  const cy = window.innerHeight / 2;

  // 1) ตรวจว่ายิงโดนกล่องพยาบาลจาก Admin Live Event หรือไม่
  if (state.medkitActive && !dom.medkitTarget.classList.contains("hidden")) {
    const mRect = dom.medkitTarget.getBoundingClientRect();
    if (cx >= mRect.left && cx <= mRect.right && cy >= mRect.top && cy <= mRect.bottom) {
      state.medkitActive = false;
      dom.medkitTarget.classList.add("hidden");
      const myRef = db.ref(`rooms/${state.roomCode}/players/${state.playerId}`);
      myRef.transaction((player) => {
        if (!player || player.hp <= 0) return player;
        player.hp = Math.min(player.maxHp || 100, player.hp + 35);
        return player;
      });
      showHitFeedback("➕ +35 HP!", "#22c55e");
      return;
    }
  }

  // 2) ตรวจว่ายิงโดน Hitbox หัวหรือลำตัวของศัตรูคนใดหรือไม่ (เช็กเฉพาะศัตรูที่ยังไม่น็อก)
  const baseDamage = isChargedShot ? CHARGED_DAMAGE : NORMAL_DAMAGE;
  const players = state.roomData?.players || {};
  let hitEnemyId = null;
  let hitZone = null; // 'head' หรือ 'body'

  for (const [enemyId, hb] of Object.entries(state.hitboxes)) {
    const enemy = players[enemyId];
    if (!enemy || enemy.team === state.team || enemy.hp <= 0) continue;
    if ((enemy.stealthUntil || 0) > Date.now()) continue;

    if (isPointInRect(cx, cy, hb.head)) {
      hitEnemyId = enemyId;
      hitZone = "head";
      break;
    }
    if (isPointInRect(cx, cy, hb.body)) {
      hitEnemyId = enemyId;
      hitZone = "body";
      break;
    }
  }

  // ดึงสกิลบัฟกระสุนที่เปิดค้างไว้ (ใช้แล้วเคลียร์ออก)
  const appliedSkill = state.armedSkill;
  if (appliedSkill) {
    state.armedSkill = null;
    updateSkillArmedUI();
  }

  if (!hitEnemyId) {
    showHitFeedback(isChargedShot ? "⚡ พลาดเป้า!" : "พลาด!", "#94a3b8");
    return;
  }

  // คำนวณดาเมจจริง
  let finalDamage = baseDamage;
  let feedbackText = "";
  let feedbackColor = "#38bdf8";

  if (hitZone === "head") {
    state.myHeadshotsInMatch++;
    if (state.settings.oneShotHeadshot) {
      finalDamage = 9999; // One-Shot Headshot น็อกทันที
      feedbackText = "💀 HEADSHOT! ONE-SHOT!";
      feedbackColor = "#ef4444";
    } else {
      finalDamage = Math.round(baseDamage * HEADSHOT_MULTIPLIER);
      feedbackText = `🎯 HEADSHOT! -${finalDamage}`;
      feedbackColor = "#f59e0b";
    }
  } else {
    feedbackText = isChargedShot ? `🔥 CHARGED! -${finalDamage}` : `💥 HIT -${finalDamage}`;
    feedbackColor = isChargedShot ? "#fbbf24" : "#38bdf8";
  }

  // อัปเดตเลือดและสถานะพิษ/สตั๊นของศัตรูใน Firebase
  const enemyRef = db.ref(`rooms/${state.roomCode}/players/${hitEnemyId}`);
  enemyRef.transaction((enemy) => {
    if (!enemy || enemy.hp <= 0) return enemy;
    enemy.hp = Math.max(0, enemy.hp - finalDamage);
    if (appliedSkill === "poison") {
      enemy.poisonedAt = Date.now();
    } else if (appliedSkill === "stun") {
      enemy.stunnedAt = Date.now();
    }
    return enemy;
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
  }, 750);
}

// ============================================================================
// 16. ระบบสกิลพิเศษ 3 ปุ่ม (Poison, Stun, Stealth) พร้อม Cooldown นับถอยหลัง
// ============================================================================
function activateSkill(skillName) {
  if (state.role !== "player" || state.isStunned || state.matchEnded) return;
  const now = Date.now();
  if (now < state.skillReadyAt[skillName]) return;

  // ตั้งเวลา Cooldown
  state.skillReadyAt[skillName] = now + SKILL_COOLDOWNS[skillName];

  if (skillName === "stealth") {
    // หายตัว 4 วินาที (บนจอศัตรูจางลง opacity: 0.12 และซ่อนกรอบ Hitbox)
    db.ref(`rooms/${state.roomCode}/players/${state.playerId}/stealthUntil`).set(now + 4000);
    showEventBanner("👻 หายตัว 4 วินาที! (หลุดทันทีเมื่อยิง)", 2200);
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
  const map = [
    { key: "poison", btn: dom.skillPoison },
    { key: "stun", btn: dom.skillStun },
    { key: "stealth", btn: dom.skillStealth }
  ];

  map.forEach(({ key, btn }) => {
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
// 17. ระบบแชตคนดู (Spectator Chat)
//     บนหน้าจอผู้เล่น: มุมล่างซ้าย เหนือปุ่มสกิล, โปร่งแสง, pointer-events: none,
//     ไม่เกิน 3 บรรทัด, ตัดท้ายด้วย ..., จางหายใน 5 วินาที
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

  // บังคับแสดงผลไม่เกิน 3 บรรทัด: ข้อความใหม่มาให้ดันข้อความเก่าสุดออกทันที
  while (dom.playerChatOverlay.children.length > 3) {
    dom.playerChatOverlay.firstElementChild.remove();
  }

  // แต่ละข้อความจางหายไปเองภายใน 5 วินาที
  setTimeout(() => {
    toast.classList.add("fade-out");
    setTimeout(() => toast.remove(), 400);
  }, 4600);
}

// ============================================================================
// 18. รับเหตุการณ์ป่วนเกมแบบเรียลไทม์จาก Admin Dashboard (Live Events)
// ============================================================================
function listenAdminLiveEvents() {
  const joinedAt = Date.now();
  state.eventRef = db.ref("liveEvent");
  state.eventRef.on("value", (snap) => {
    const ev = snap.val();
    if (!ev || !ev.id || ev.id === state.lastProcessedEventId) return;
    if (ev.ts && ev.ts < joinedAt) return; // ไม่ทำงานกับ Event เก่าก่อนเข้าห้อง

    state.lastProcessedEventId = ev.id;

    if (ev.type === "medkit") {
      // เสกกล่องพยาบาลกลางจอ (+35 HP เมื่อยิงโดน)
      if (state.role === "player") {
        state.medkitActive = true;
        dom.medkitTarget.classList.remove("hidden");
        showEventBanner("➕ กล่องพยาบาลปรากฏกลางจอ! ยิงเพื่อรับ +35 HP", 4000);
        setTimeout(() => {
          state.medkitActive = false;
          dom.medkitTarget.classList.add("hidden");
        }, 10000);
      }
    } else if (ev.type === "flip") {
      // กลับด้านหน้าจอผู้เล่น 10 วินาที
      if (state.role === "player") {
        dom.gameScreen.classList.add("flipped");
        showEventBanner("🙃 หน้าจอกลับด้าน 10 วินาที!", 3000);
        clearTimeout(state.flipTimeoutId);
        state.flipTimeoutId = setTimeout(() => {
          dom.gameScreen.classList.remove("flipped");
        }, 10000);
      }
    } else if (ev.type === "suddenDeath") {
      // Sudden Death: ปรับเลือดผู้เล่นทุกคนเหลือ 1
      showEventBanner("💀 SUDDEN DEATH! เลือดทุกคนเหลือ 1 HP!", 4000);
      if (state.role === "player" && state.roomCode) {
        const myHpRef = db.ref(`rooms/${state.roomCode}/players/${state.playerId}/hp`);
        myHpRef.transaction((hp) => (hp && hp > 0 ? 1 : hp));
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
// 19. ตรวจสอบผู้ชนะและอัปเดตคะแนนลง Leaderboard
// ============================================================================
function checkMatchWinner(playersMap) {
  if (state.matchEnded) return;
  const players = Object.values(playersMap);
  const bluePlayers = players.filter((p) => p.team === "blue");
  const redPlayers = players.filter((p) => p.team === "red");

  // ต้องมีผู้เล่นอย่างน้อยฝั่งละ 1 คนจึงจะนับผลแพ้ชนะ
  if (bluePlayers.length === 0 || redPlayers.length === 0) return;

  const blueAlive = bluePlayers.some((p) => (p.hp || 0) > 0);
  const redAlive = redPlayers.some((p) => (p.hp || 0) > 0);

  if (!blueAlive || !redAlive) {
    state.matchEnded = true;
    const winningTeam = blueAlive ? "blue" : "red";
    const winLabel = winningTeam === "blue" ? "🔵 ทีมสีน้ำเงิน (BLUE) ชนะ!" : "🔴 ทีมสีแดง (RED) ชนะ!";

    dom.gameoverTitle.textContent = winLabel;
    dom.gameoverDesc.textContent =
      state.role === "spectator"
        ? "การดวลจบลงแล้ว ขอบคุณที่ร่วมรับชม!"
        : state.team === winningTeam
          ? `ยินดีด้วย! คุณพาทีมคว้าชัยชนะ (Headshot ในรอบนี้: ${state.myHeadshotsInMatch})`
          : `พ่ายแพ้ในรอบนี้ ลองแก้มือใหม่อีกครั้ง! (Headshot: ${state.myHeadshotsInMatch})`;

    dom.gameoverModal.classList.remove("hidden");

    // บันทึกสถิติของตัวเองลง Leaderboard
    if (state.role === "player") {
      recordLeaderboardStats(state.nickname, state.team === winningTeam, state.myHeadshotsInMatch);
    }
  }
}

function recordLeaderboardStats(name, didWin, headshots) {
  if (!db || !name) return;
  const safeKey = name.toLowerCase().replace(/[.#$\[\]/\s]+/g, "_");
  db.ref(`leaderboard/${safeKey}`).transaction((entry) => {
    if (!entry) {
      return {
        name,
        wins: didWin ? 1 : 0,
        headshots: headshots || 0
      };
    }
    entry.name = name;
    entry.wins = (entry.wins || 0) + (didWin ? 1 : 0);
    entry.headshots = (entry.headshots || 0) + (headshots || 0);
    return entry;
  });
}

// ============================================================================
// 20. ออกจากห้องและคืนทรัพยากรทั้งหมด (กล้อง, PeerJS, AI, Firebase)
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

  // รีเซ็ตเอฟเฟกต์ UI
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

// ป้องกัน XSS สำหรับชื่อผู้เล่นและข้อความแชต
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// เริ่มทำงานเมื่อโหลดหน้าเว็บเสร็จ
document.addEventListener("DOMContentLoaded", initApp);
