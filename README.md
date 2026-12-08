# Champagne Noir — Event Seating Manager

A React + Vite guest seating portal and private admin dashboard, styled in a dark champagne-gold theme.

## Included in this starter

- Public guest portal with name search and seating details.
- Private administrator sign-in with Firebase Authentication.
- Multiple administrators, controlled by Firebase custom claims (`admin: true`).
- CSV import with custom guest-name, table-number, seat-number and party-size (PAX) column mapping.
- Floor-plan image upload to Firebase Storage.
- Browser OCR (Tesseract.js) to suggest numbered table locations from the uploaded image.
- Interactive draggable table markers and capacity editor.
- Walk-in guest assignment with seat/capacity validation in a Firestore transaction.
- Firestore, Storage and Hosting rules/configuration.

## 1. Install and run locally

```bash
npm install
cp .env.example .env
npm run dev
```

Fill in `.env` with the Firebase Web App configuration. The app runs in demo mode without Firebase, but live import, admin login, and writes require a configured Firebase project.

## 2. Create Firebase project

1. Create a Firebase project at https://console.firebase.google.com/.
2. Register a Web App and copy its configuration into `.env`.
3. Enable **Authentication → Email/Password**.
4. Create a **Cloud Firestore** database.
5. Enable **Storage**.
6. Register your production domain in Firebase App Check and create a reCAPTCHA v3 site key.
7. Set `VITE_RECAPTCHA_SITE_KEY` in `.env`.

## 3. Create administrator accounts

Create each admin user under Firebase Authentication → Users. Multiple users are supported.

Grant the admin custom claim to each approved account using a service account with Firebase Admin privileges:

```bash
export GOOGLE_APPLICATION_CREDENTIALS="/secure/path/service-account.json"
cd functions && npm install && cd ..
node scripts/set-admin-claim.cjs admin@example.com
```

The user must sign out and sign in again to refresh their ID token. Do not expose the service-account JSON in the repository.

## 4. Deploy Firebase resources

Install the Firebase CLI and sign in:

```bash
npm install -g firebase-tools
firebase login
firebase use --add
```

Install Cloud Function dependencies and deploy:

```bash
cd functions && npm install && cd ..
firebase deploy --only firestore:rules,storage,functions
```

The public guest search is a callable Cloud Function protected by Firebase App Check. It returns only matching guest seating details, not the full guest list. Enable App Check enforcement only after the reCAPTCHA key and domain are correctly configured.

## 5. Build and host

```bash
npm install
npm run build
firebase deploy --only hosting
```

GitHub can remain the source repository. Configure a GitHub Actions workflow to build and deploy to Firebase Hosting on pushes to `main` when ready.

## CSV import format

The importer accepts arbitrary CSV headers. During import, map:

- Guest name (required)
- Table number (optional)
- Seat number (optional)

Example:

```csv
Full Name,Assigned Table,Chair No.
Amelia Tan,01,1
Benjamin Lee,01,2
Charlotte Wong,02,1
```

If table or seat columns are absent, those fields are left unassigned. The current importer intentionally does not guess missing assignments.

## Floor-plan OCR notes

The project includes a generated random test map (`public/demo-floorplan.png`). Upload a clear PNG/JPG/WebP image for your real layout. OCR proposes table markers based on visible numeric labels. It can also mistake unrelated numbers (e.g. room dimensions or seat labels) for table numbers. Always review detected markers, correct the numbers, drag them onto the centre of each table, and confirm capacities before publishing the seating plan.

## Production hardening before your event

- Add an event-specific guest search policy (exact full name or an additional verification field) to reduce name enumeration.
- Configure Firebase App Check and test it from the real deployment domain.
- Add Firestore indexes if Firebase requests them for new query patterns.
- Restrict admin custom claims to trusted accounts only.
- Test simultaneous walk-in assignments from two admin sessions.
- Add a final review/export workflow and backup of the imported guest list.
- Consider adding audit logs for all manual seat changes.

## Important current scope

This is the first working foundation, not a fully production-validated event system. OCR is a suggestion tool rather than guaranteed automatic recognition. The uploaded floor plan is persisted in Storage; marker positions and table capacities are persisted in Firestore. Guest search is public through the callable function, while the guest collection itself is private to admins.
