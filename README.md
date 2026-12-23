<div align="center">

<img src="frontend/src/assets/logo.svg" alt="" width="120">

# Stand-ALone IT Ops

**Draw your building, place every IT device on it in 3D, and know at a glance what is where and whether it works.**

ผังอาคาร 3D · ทะเบียนทรัพย์สิน IT · ตู้ Rack · ตรวจสถานะและแจ้งเตือน — ระบบเดียวสำหรับทีม IT

![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?logo=fastapi&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-3D-000000?logo=threedotjs&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-compose-2496ED?logo=docker&logoColor=white)
![Tests](https://img.shields.io/badge/tests-1%2C600%2B-2EAD33)
![License](https://img.shields.io/badge/license-Apache--2.0-blue)

[Features](#-features) · [Quick start](#-quick-start-docker) · [Make it yours](#-make-it-yours) · [Run from source](#-run-from-source) · [Editions](#-editions) · [ภาษาไทย](#-ภาษาไทย) · [User manual (PDF)](docs/manual/Stand-ALone-Manual-TH.pdf)

<img src="docs/images/floor-3d.png" alt="A floor in 3D with rooms, desks, PCs, an access point and a rack" width="100%">

</div>

---

## ✨ Features

| | | |
|---|---|---|
| 🏢 **Draw your own building** | Create buildings and floors, draw rooms, walls, glass, doors, windows and desks on a 2D editor (or trace over a scanned plan). Name and tag every room. | <img src="docs/images/plan-2d-edit.png" width="320"> |
| 🧊 **Place IT gear and decor in 3D** | Drag PCs, switches, APs, cameras, printers, racks… onto the plan. A furniture catalog (plants, cabinets, sofas, tables) works like a game's build mode. | <img src="docs/images/decor-catalog.png" width="320"> |
| 🗄️ **Rack management** | Racks with U positions, free-slot view, move up/down, labels, and a 3D rack tour. | <img src="docs/images/rack.png" width="320"> |
| 🔐 **Login, roles & 2FA** | Four roles (Admin / IT System / IT Support / IT Operator), TOTP 2FA with Microsoft Authenticator or any authenticator app, backup codes, trusted devices, optional Microsoft Entra ID sign-in. | <img src="docs/images/login.png" width="320"> |
| 📊 **Reports, alerts & rollback** | Export CSV / Excel / PDF. Ping / TCP / HTTP checks with e-mail, Teams and Discord alerts. Every change is versioned and can be rolled back; a full audit log shows who did what. | <img src="docs/images/history.png" width="320"> |
| 📋 **All assets, filterable** | One register for every device: search, multi-filter by type, status, floor, site; choose columns; QR labels that open the device on a phone. | <img src="docs/images/assets.png" width="320"> |

Also included: multiple sites with asset transfer slips · Excel import with dry run · nightly database backup,
verify and restore from the UI · dark & light themes · phone layout.

## 🚀 Quick start (Docker)

```bash
git clone https://github.com/sosaom1-hub/Stand-ALone.git
cd Stand-ALone
cp .env.docker.example .env        # then edit: passwords, APP_NAME, COMPANY_NAME
docker compose up -d
```

Open **http://localhost:8000** and sign in as `admin` with the `ADMIN_PASSWORD` from `.env` (you'll be asked to set
a new one). With `LOAD_DEMO=1` a sample building is created so you can look around; set it to `0` for a clean start
and click **+ (เพิ่มชั้น)** to create your first building and floor.

The stack runs three containers: `db` (PostgreSQL 16), `app` (web + API) and `monitor` (checks, alerts, nightly
backup). Data lives in the `db` and `data` volumes.

## 🎨 Make it yours

Everything company-specific is configuration — no code changes needed:

| Setting (`.env`) | What it changes | Default |
|---|---|---|
| `APP_NAME` | Product name: login page, header, browser tab, e-mails, PDF/Excel, Authenticator entry | `Stand-ALone IT Ops` |
| `COMPANY_NAME` | Company line under the name, report headers, QR labels | `My Company · IT` |
| `TIMEZONE` | Dates in reports, nightly backup time | `Asia/Bangkok` |
| `ALERT_MAILBOX` | First sender/recipient of alert e-mails (Admin can change it in the app) | — |
| `SMTP_*` | Mail server for alerts | off |
| `OIDC_*` | Sign in with Microsoft Entra ID | off |

- **Logo:** replace `frontend/src/assets/logo.svg` (keep the 320×169 box) and rebuild (`docker compose build`).
- **Colours:** change `--accent` in `frontend/src/styles/tokens.css`.
- **Language:** the UI is Thai; strings live in `frontend/src/i18n/th.ts` and the page files.

## 🛠 Run from source

Requirements: Python 3.12 with [uv](https://docs.astral.sh/uv/), Node 22, PostgreSQL 16.

```bash
# 1. databases (the *_test one is wiped by the test suite)
createuser -P itops
createdb -O itops itops && createdb -O itops itops_test

# 2. backend
cd backend
cp .env.example .env               # fill in DATABASE_URL, TEST_DATABASE_URL, SECRET_KEY
uv sync
uv run alembic upgrade head
uv run python -m app.seed admin    # prints a one-time password
uv run python -m app.seed demo     # optional sample building

# 3. everything in dev mode (API :8000, web :5173, monitor)
cd .. && ./dev.sh
```

Checks: `cd backend && uv run pytest -q` · `cd frontend && npm run typecheck && npm run lint && npx vitest run`.

## 🏗 Architecture

```
Browser (TypeScript + Three.js, no framework)
   │  /api/v1  (cookie session + CSRF, strict CSP)
FastAPI ──► services ──► SQLAlchemy ──► PostgreSQL 16
   │                                       ▲
   └─ every write → revisions (rollback) + audit_log
Monitor process: ping / TCP / HTTP checks → status → alerts (e-mail · Teams · Discord) · nightly pg_dump
```

## 🧩 Editions

This repository is the **Community edition**: free, open source (Apache-2.0), made for you to adapt and extend.

| | Community (this repo) | Pro |
|---|:---:|:---:|
| Building / floor / room editor, 2D + 3D | ✅ | ✅ |
| IT devices & decor catalog in 3D, racks | ✅ | ✅ |
| Asset register, filters, QR labels, Excel import | ✅ | ✅ |
| Roles, 2FA, Entra ID sign-in, audit log | ✅ | ✅ |
| Monitoring (ping/TCP/HTTP), alerts, reports CSV/Excel/PDF, rollback | ✅ | ✅ |
| Multi-site, transfers, backup / restore from the UI | ✅ | ✅ |
| **Windows agent**: automatic inventory, installed software, Windows Update, security score | — | ✅ |
| Software & licence management (seats, renewals, compliance) | — | ✅ |
| Monthly PC maintenance (MA) and server-room check forms | — | ✅ |
| Repair tickets and outside repair / purchase tracking | — | ✅ |
| Employee onboarding / offboarding, org chart import, hand-over forms on your PDF templates | — | ✅ |
| SIM cards & internet circuits with contract reminders | — | ✅ |
| QR stocktake rounds | — | ✅ |
| Zabbix / Grafana integration, room sensors, 3D heat map | — | ✅ |
| Setup help and support | community | ✅ |

Interested in Pro? Open an issue titled **"Pro edition"** and we'll get in touch.

## 🤝 Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Security reports:
[SECURITY.md](SECURITY.md).

## 📄 License

[Apache License 2.0](LICENSE). Fonts: IBM Plex Sans Thai (SIL Open Font License).

---

## 🇹🇭 ภาษาไทย

**Stand-ALone IT Ops** คือระบบเว็บสำหรับทีม IT ใช้ดูว่าอุปกรณ์แต่ละชิ้น **อยู่ที่ไหน** (ผังอาคาร 2D/3D และตู้ Rack)
**คืออะไร** (ทะเบียนทรัพย์สิน) และ **ทำงานอยู่ไหม** (ตรวจ ping/TCP/HTTP พร้อมแจ้งเตือน)

**ความสามารถหลัก**
- วาดผังอาคารเอง: สร้างอาคาร สร้างชั้น วาดห้อง ผนัง ประตู หน้าต่าง โต๊ะ ตั้งชื่อ/ประเภทห้อง หรือวาดทับแบบแปลนที่สแกนมา
- วางอุปกรณ์ IT และของตกแต่งบนผัง 3D เลือกจากแคตตาล็อกได้แบบเกมจัดบ้าน
- ระบบจัดการตู้ Rack ตามช่อง U เห็นช่องว่าง ย้ายขึ้นลง ติดป้าย
- Login + สิทธิ์ 4 ระดับ + ยืนยัน 2 ขั้น (Microsoft Authenticator) + เข้าด้วยบัญชี Microsoft ได้
- รายงาน CSV / Excel / PDF · แจ้งเตือนทางอีเมล Teams Discord · ย้อนกลับ (Rollback) ได้ทุกการแก้ไข · Audit Log
- ทะเบียนทรัพย์สินทั้งหมด ค้นหาและกรองได้หลายเงื่อนไข · ป้าย QR

**เริ่มใช้งานเร็วที่สุด:** ติดตั้ง Docker แล้วทำตาม [Quick start](#-quick-start-docker) ด้านบน
เปลี่ยนชื่อระบบ ชื่อบริษัท และโลโก้เป็นของคุณได้ตาม [Make it yours](#-make-it-yours)

📘 **คู่มือการใช้งานภาษาไทย (PDF):** [docs/manual/Stand-ALone-Manual-TH.pdf](docs/manual/Stand-ALone-Manual-TH.pdf)

รุ่น Community นี้ใช้ฟรีและนำไปพัฒนาต่อได้ (Apache-2.0) · ต้องการรุ่น Pro (Agent เก็บข้อมูลเครื่องอัตโนมัติ, Software/License,
MA, งานซ่อม, พนักงานเข้า-ออก ฯลฯ) เปิด Issue หัวข้อ "Pro edition" ได้เลย
