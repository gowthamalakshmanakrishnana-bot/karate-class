# Karate Academy — Management System

A complete, single-member, no-login Karate Academy Management System built with **FastAPI**, **SQLite**, **React**, **Tailwind CSS**, **jsPDF**, and **openpyxl**. Starts with a clean, empty database containing only records entered by the member.

## Key Features
- **No Login / Single Dashboard**: Opens directly into one unified management dashboard controlled by a single member.
- **Dashboard**: Total students, today's present & absent counts, total & monthly fees collected, pending fees, today's classes, 10-day attendance trend, 6-month fee chart, and Dojo Class Rules.
- **Student Management**: Add, edit, view profile/history, delete, search/filter, and assign batches.
- **Attendance Management**: Daily Present/Absent marking (single & bulk), date/batch/student filters, monthly attendance reports, and attendance percentage tracking.
- **Fees & Receipts**: Set recurring or month-only student fees, record payments, track Paid/Pending balances, search payment history, and print/save official payment receipts.
- **Timetable Management**: Weekly class schedules with batches, instructors, timings, and highlighted Today's Timetable.
- **Class Rules & Full-Screen Mode**: Manage Dojo Kun rules on the main dashboard and launch a high-contrast Full-Screen Dojo Display Mode.
- **Reports & Exports**: Daily Attendance, Monthly Attendance, Monthly Fees Collection, Pending Fees, and Student Performance & Summary reports with **PDF** and **Excel (`.xlsx`)** exports.

## Deploy to Render (1-Click Blueprint with Supabase)

1. Click the Render Blueprint deploy link:
   `https://render.com/deploy?repo=https://github.com/gowthamalakshmanakrishnana-bot/karate-class`
2. Or in the [Render Dashboard](https://dashboard.render.com/), choose **New + → Blueprint** (or **Web Service**), connect `gowthamalakshmanakrishnana-bot/karate-class`, and Render will automatically detect `render.yaml` and `Dockerfile`.
3. Provide the three Supabase environment variables prompted by `render.yaml` (`DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`). `KARATE_JWT_SECRET` is generated automatically.
   > **Note on SQLite fallback:** If `DATABASE_URL` is omitted, Render's Free plan uses an ephemeral filesystem, so SQLite data resets when the container redeploys or spins down. Connect Supabase PostgreSQL via `DATABASE_URL` for permanent cloud persistence.

## Quick Start (Local)

```bash
pip install -r requirements.txt
npm install --prefix frontend
npm run build --prefix frontend
python app.py
```

Open `http://127.0.0.1:8000` in your browser.

## Run Tests

```bash
python -m pytest tests/test_api.py -v
```
