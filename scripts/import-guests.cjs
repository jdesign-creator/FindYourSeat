const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');

admin.initializeApp();

const db = admin.firestore();

const csvPath = path.join(__dirname, '../sample-guests.csv');

async function importGuests() {
  const guests = [];

  fs.createReadStream(csvPath)
    .pipe(csv())
    .on('data', (row) => {
      const name = String(row['Guest Full Name'] || '').trim();

      if (!name) return;

      guests.push({
        name,
        nameLower: name.toLowerCase(),
        tableNumber: String(row['Table Assigned'] || ''),
        seatNumber: String(row['Seat No.'] || ''),
        seatCount: 1,
        guestType: String(row['Invitation Group'] || 'invited')
      });
    })
    .on('end', async () => {
      try {
        const batch = db.batch();

        guests.forEach((guest) => {
          const docRef = db.collection('guests').doc();
          batch.set(docRef, guest);
        });

        await batch.commit();

        console.log(`Successfully imported ${guests.length} guests.`);
        process.exit(0);
      } catch (error) {
        console.error('Import failed:', error);
        process.exit(1);
      }
    });
}

importGuests();
