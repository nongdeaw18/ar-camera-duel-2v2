# AR Camera Duel 2v2 🎯📱

เว็บเกมมือถือแบบ Multiplayer ดวลปืนผ่านกล้องแบบเรียลไทม์ รองรับโหมด **1 vs 1**, **2 vs 2 (BLUE vs RED)** และ **โหมดคนดู (Spectator)** พร้อมระบบตรวจจับหัว/ลำตัวด้วย **MediaPipe Face Detection**, ส่งภาพกล้องผ่าน **PeerJS (WebRTC)** และซิงก์ข้อมูลด้วย **Firebase Realtime Database** (Static Web ไม่มี Backend โฮสต์บน GitHub Pages ได้ทันที)

---

## โครงสร้างไฟล์

- `index.html` — หน้า Lobby, ตาราง Leaderboard, หน้าจอเกม, เป้าเล็ง, ปุ่มสกิล และแชตคนดู
- `app.js` — ระบบห้องเกม, WebRTC (PeerJS v1.5.4), MediaPipe AI, กลไกยิง/ชาร์จพลัง, สกิลพิเศษ และซิงก์ Firebase
- `admin.html` — แดชบอร์ดควบคุมกติกาเกม, ส่งเหตุการณ์ป่วนเกม (Live Events), จัดการห้อง และล้าง Leaderboard
- `README.md` — คู่มือการติดตั้งและเปิดใช้งาน

---

## ขั้นตอนที่ 1: สร้าง Firebase Realtime Database

1. เข้าไปที่ [Firebase Console](https://console.firebase.google.com/) และกด **Add project** (สร้างโปรเจกต์ใหม่)
2. ในเมนูซ้ายเลือก **Build → Realtime Database** แล้วกด **Create Database**
3. เลือกภูมิภาคที่ใกล้ที่สุด (เช่น `asia-southeast1` สิงคโปร์) และเลือกเริ่มในโหมด **Test mode** (สำหรับทดสอบ)
4. ตรวจสอบแถบ **Rules** ให้สามารถอ่าน/เขียนข้อมูลห้องและคะแนนได้ เช่น:
   ```json
   {
     "rules": {
       ".read": true,
       ".write": true
     }
   }
   ```
   > ⚠️ สำหรับใช้งานจริงระยะยาว ควรจำกัดสิทธิ์การเขียนหรือตั้งวันหมดอายุใน Firebase Rules เพิ่มเติม
5. ไปที่รูปฟันเฟือง **Project Settings → Your apps** กดไอคอนเว็บ **`</>`** เพื่อลงทะเบียน Web App แล้วคัดลอกออบเจกต์ `firebaseConfig`

---

## ขั้นตอนที่ 2: วางค่า `firebaseConfig`

นำค่า `firebaseConfig` ที่คัดลอกมาจาก Firebase Console ไปแทนที่ในไฟล์ **2 ไฟล์** ได้แก่:
1. `app.js` (ด้านบนสุดของไฟล์)
2. `admin.html` (ในแท็ก `<script>` ด้านล่าง)

```javascript
const firebaseConfig = {
  apiKey: "AIzaSy...",
  authDomain: "your-project.firebaseapp.com",
  databaseURL: "https://your-project-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "your-project",
  storageBucket: "your-project.appspot.com",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef"
};
```

### (ตัวเลือกเสริม) ตั้งค่า TURN Server สำหรับเล่นข้ามเครือข่าย 4G/5G กับ Wi-Fi
โดยปกติเกมใช้ Public STUN Server ของ Google ให้แล้ว แต่หากผู้เล่นอยู่คนละเครือข่ายที่มี Firewall เข้มงวด (เช่น มือถือ 4G/5G เจอ Wi-Fi องค์กร) สามารถสมัคร TURN Server ฟรี (เช่น [Metered.ca](https://www.metered.ca/tools/openrelay/)) แล้วนำค่า `urls`, `username`, `credential` มาปลดคอมเมนต์ใส่ในตัวแปร `PEER_CONFIG` ของไฟล์ `app.js`

---

## ขั้นตอนที่ 3: เปิดใช้งาน GitHub Pages (HTTPS) เพื่อเล่นบนมือถือ

> **สำคัญ:** เบราว์เซอร์มือถือทั้ง **iOS (Safari)** และ **Android (Chrome)** บังคับให้เว็บไซต์ต้องเปิดผ่าน **HTTPS** เท่านั้นจึงจะอนุญาตให้เปิดกล้อง (`getUserMedia`) ได้

1. สร้าง Repository ใหม่บน GitHub (ตั้งเป็น **Public**)
2. อัปโหลดไฟล์ทั้ง 4 ไฟล์ (`index.html`, `app.js`, `admin.html`, `README.md`) ขึ้นไปยัง Branch `main`
3. เข้าไปที่ **Settings → Pages** ของ Repository
4. ในหัวข้อ **Build and deployment → Source** เลือก `Deploy from a branch`
5. เลือก Branch เป็น **`main`** และโฟลเดอร์เป็น **`/ (root)`** แล้วกด **Save**
6. รอประมาณ 1–2 นาที จะได้ลิงก์ HTTPS ของเกม:
   - หน้าเล่นเกม: `https://<username>.github.io/<repo-name>/`
   - หน้าแอดมิน: `https://<username>.github.io/<repo-name>/admin.html`

---

## ทิปส์การเล่นบนมือถือ

- **iOS (Safari):** แนะนำเปิดด้วย Safari โดยตรง และกด **อนุญาต (Allow)** เมื่อระบบขอสิทธิ์ใช้กล้อง
- **โหมด 2v2:** หน้าจอจะแบ่งช่องศัตรู 2 ช่องซ้าย-ขวาอัตโนมัติ และ AI จะสลับสแกนหากรอบหัว/ลำตัวของศัตรูทั้งคู่ (ไม่ยิงโดนเพื่อนร่วมทีม)
- **การชาร์จยิง:** กดปุ่ม **FIRE** ค้างไว้จนวงแหวนรอบเป้าเปลี่ยนเป็นสีทอง (1.2 วินาที) แล้วปล่อยเพื่อยิงแรง 45 ดาเมจ
