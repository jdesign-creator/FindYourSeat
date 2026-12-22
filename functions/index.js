
const {onCall, HttpsError} = require('firebase-functions/v2/https');
const {initializeApp} = require('firebase-admin/app');
const {
  getFirestore,
  FieldValue
} = require('firebase-admin/firestore');

initializeApp();
const db = getFirestore();

// Public callable: returns only matching name and seating details,
// never the full guest list.
exports.searchGuestByName = onCall({
  region: 'asia-southeast1',
  cors: [
    'https://jdesign-creator.github.io',
    'https://findmyseat.quelykueh.com'
  ],
  enforceAppCheck: true,
  maxInstances: 10
}, async request => {
  const name = String(request.data?.name || '').trim();

  if (name.length < 1 || name.length > 80) {
    throw new HttpsError(
      'invalid-argument',
      'Enter a name between 2 and 80 characters.'
    );
  }

  const normalized = name.normalize('NFKC').toLocaleLowerCase();
  const snap = await db.collection('guests').get();

  const matches = snap.docs
    .map(d => {
      const g = d.data();
      const guestName = String(g.name || '');

      const normalizedGuestName = String(g.nameLower || guestName)
        .normalize('NFKC')
        .toLocaleLowerCase();

      return {
        id: d.id,
        name: guestName,
        normalizedName: normalizedGuestName,
        tableNumber: g.tableNumber || '',
        seatNumber: g.seatNumber || '',
        seatCount: g.seatCount || 1,
        guestType: g.guestType || 'invited'
      };
    })
    .filter(g => g.normalizedName.includes(normalized))
    .slice(0, 8)
    .map(({normalizedName, ...guest}) => guest);

  return {matches};
});

// Admin callable: delete guest and associated seat assignments.
exports.deleteGuestRecord = onCall({
  region: 'asia-southeast1',
  enforceAppCheck: true,
  maxInstances: 5
}, async request => {

  if (!request.auth) {
    throw new HttpsError(
      'unauthenticated',
      'You must be signed in as an admin.'
    );
  }

  if (request.auth.token.admin !== true) {
    throw new HttpsError(
      'permission-denied',
      'Admin access is required.'
    );
  }

  const guestId = String(request.data?.guestId || '').trim();

  if (!guestId || guestId.length > 1500 || guestId.includes('/')) {
    throw new HttpsError(
      'invalid-argument',
      'A valid guest document ID is required.'
    );
  }

  const guestRef = db.collection('guests').doc(guestId);

  await db.runTransaction(async tx => {
    const guestSnap = await tx.get(guestRef);

    if (!guestSnap.exists) {
      throw new HttpsError(
        'not-found',
        'Guest record was not found.'
      );
    }

    const guest = guestSnap.data();
    const tableNumber = String(guest.tableNumber || '');
    const start = Math.max(1, Number(guest.seatNumber || 1));
    const count = Math.max(1, Number(guest.seatCount || 1));

    let tableRef = null;
    let tableSnap = null;
    let tableGuestsSnap = null;
    const seatRefs = [];

    if (tableNumber) {
      tableRef = db.collection('tables').doc(tableNumber);

      // Read table and all remaining guests assigned to it.
      tableSnap = await tx.get(tableRef);
      tableGuestsSnap = await tx.get(
        db.collection('guests')
          .where('tableNumber', '==', tableNumber)
      );

      if (!tableSnap.exists) {
        throw new HttpsError(
          'failed-precondition',
          'The guest table no longer exists.'
        );
      }

      // Read seat records before performing any transaction writes.
      for (let seat = start; seat < start + count; seat++) {
        const seatRef = tableRef
          .collection('seats')
          .doc(String(seat));

        const seatSnap = await tx.get(seatRef);

        if (
          seatSnap.exists &&
          seatSnap.data().guestId === guestId
        ) {
          seatRefs.push(seatRef);
        }
      }
    }

    // All reads are complete. Begin writes.
    tx.delete(guestRef);

    for (const seatRef of seatRefs) {
      tx.delete(seatRef);
    }

    if (tableNumber && tableSnap && tableGuestsSnap) {
      const remainingPax = tableGuestsSnap.docs
        .filter(docSnap => docSnap.id !== guestId)
        .reduce((total, docSnap) => {
          const pax = Number(docSnap.data().seatCount || 1);
          return total + (Number.isFinite(pax) && pax > 0 ? pax : 1);
        }, 0);

      tx.update(tableRef, {
        reservedPax: remainingPax,
        updatedAt: FieldValue.serverTimestamp()
      });
    }
  });

  return {
    success: true,
    guestId
  };
});




// Admin callable: clear all guest records and nested seat assignments.
exports.clearAllGuestRecords = onCall({
  region: 'asia-southeast1',
  enforceAppCheck: true,
  maxInstances: 1
}, async request => {

  if (!request.auth) {
    throw new HttpsError(
      'unauthenticated',
      'You must be signed in as an admin.'
    );
  }

  if (request.auth.token.admin !== true) {
    throw new HttpsError(
      'permission-denied',
      'Admin access is required.'
    );
  }

  let deletedGuestCount = 0;
  let deletedSeatCount = 0;

  // 1. Delete guest documents.
  const guestsRef = db.collection('guests');

  while (true) {
    const snap = await guestsRef.limit(400).get();
    if (snap.empty) break;

    const batch = db.batch();
    snap.docs.forEach(doc => batch.delete(doc.ref));
    await batch.commit();

    deletedGuestCount += snap.size;
  }

  // 2. Delete nested seat assignments.
  // Keep parent table documents and their configurations.
  const tablesSnap = await db.collection('tables').get();

  for (const tableDoc of tablesSnap.docs) {
    const seatsRef = tableDoc.ref.collection('seats');

    while (true) {
      const seatsSnap = await seatsRef.limit(400).get();
      if (seatsSnap.empty) break;

      const batch = db.batch();
      seatsSnap.docs.forEach(doc => batch.delete(doc.ref));
      await batch.commit();

      deletedSeatCount += seatsSnap.size;
    }
  }

  return {
    success: true,
    deletedGuestCount,
    deletedSeatCount
  };
});

// Admin callable: move an existing guest to another table.
exports.updateGuestTable = onCall({
  region: 'asia-southeast1',
  enforceAppCheck: true,
  maxInstances: 5
}, async request => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'You must be signed in as an admin.');
  }

  if (request.auth.token.admin !== true) {
    throw new HttpsError('permission-denied', 'Admin access is required.');
  }

  const guestId = String(request.data?.guestId || '').trim();
  const newTableNumber = String(request.data?.tableNumber || '').trim();

  if (!guestId || guestId.includes('/') || guestId.length > 1500) {
    throw new HttpsError('invalid-argument', 'A valid guest ID is required.');
  }

  if (!/^\d{1,3}$/.test(newTableNumber)) {
    throw new HttpsError('invalid-argument', 'A valid table number is required.');
  }

  const guestRef = db.collection('guests').doc(guestId);
  const newTableRef = db.collection('tables').doc(newTableNumber);

  const result = await db.runTransaction(async tx => {
    const guestSnap = await tx.get(guestRef);

    if (!guestSnap.exists) {
      throw new HttpsError('not-found', 'Guest record was not found.');
    }

    const guest = guestSnap.data();
    const oldTableNumber = String(guest.tableNumber || '').trim();
    const seatCount = Number(guest.seatCount || 1);

    if (!Number.isInteger(seatCount) || seatCount < 1) {
      throw new HttpsError('failed-precondition', 'Guest pax count is invalid.');
    }

    if (oldTableNumber === newTableNumber) {
      return {
        success: true,
        unchanged: true,
        guestId,
        tableNumber: newTableNumber
      };
    }

    const oldTableRef = oldTableNumber
      ? db.collection('tables').doc(oldTableNumber)
      : null;

    const tableRefs = [newTableRef];
    if (oldTableRef) tableRefs.push(oldTableRef);

    const tableSnaps = [];
    for (const ref of tableRefs) {
      tableSnaps.push(await tx.get(ref));
    }

    const newTableSnap = tableSnaps[0];

    if (!newTableSnap.exists) {
      throw new HttpsError('not-found', 'Destination table does not exist.');
    }

    if (oldTableRef && !tableSnaps[1].exists) {
      throw new HttpsError('failed-precondition', 'Original table does not exist.');
    }

    const capacity = Number(newTableSnap.data().capacity ?? 10);

    if (!Number.isInteger(capacity) || capacity < seatCount) {
      throw new HttpsError('failed-precondition', 'Destination table capacity is invalid or too small.');
    }

    const newGuestsSnap = await tx.get(
      db.collection('guests').where('tableNumber', '==', newTableNumber)
    );

    const oldGuestsSnap = oldTableRef
      ? await tx.get(
          db.collection('guests').where('tableNumber', '==', oldTableNumber)
        )
      : null;

    const newSeatsSnap = await tx.get(
      newTableRef.collection('seats')
    );

    const oldSeatsSnap = oldTableRef
      ? await tx.get(oldTableRef.collection('seats'))
      : null;

    const occupied = new Set(
      newSeatsSnap.docs
        .filter(seatDoc => seatDoc.data().guestId !== guestId)
        .map(seatDoc => Number(seatDoc.id))
        .filter(Number.isInteger)
    );

    // Also reserve seats recorded in guest documents, in case
    // an existing guest's seat documents are missing.
    for (const guestDoc of newGuestsSnap.docs) {
      if (guestDoc.id === guestId) continue;

      const existingGuest = guestDoc.data();
      const existingStart = Number(existingGuest.seatNumber);
      const existingCount = Number(existingGuest.seatCount || 1);

      if (
        Number.isInteger(existingStart) &&
        existingStart > 0 &&
        Number.isInteger(existingCount) &&
        existingCount > 0
      ) {
        for (
          let seat = existingStart;
          seat < existingStart + existingCount;
          seat++
        ) {
          occupied.add(seat);
        }
      }
    }

    let startSeat = null;

    for (let candidate = 1; candidate <= capacity - seatCount + 1; candidate++) {
      let available = true;

      for (let seat = candidate; seat < candidate + seatCount; seat++) {
        if (occupied.has(seat)) {
          available = false;
          break;
        }
      }

      if (available) {
        startSeat = candidate;
        break;
      }
    }

    if (startSeat === null) {
      throw new HttpsError(
        'failed-precondition',
        `Table ${newTableNumber} does not have ${seatCount} consecutive available seats.`
      );
    }

    const newReservedPax = newGuestsSnap.docs
      .filter(docSnap => docSnap.id !== guestId)
      .reduce((sum, docSnap) => sum + Number(docSnap.data().seatCount || 1), 0)
      + seatCount;

    if (newReservedPax > capacity) {
      throw new HttpsError('failed-precondition', 'Destination table does not have enough capacity.');
    }

    let oldReservedPax = 0;

    if (oldGuestsSnap) {
      oldReservedPax = oldGuestsSnap.docs
        .filter(docSnap => docSnap.id !== guestId)
        .reduce((sum, docSnap) => sum + Number(docSnap.data().seatCount || 1), 0);
    }

    // All reads are complete. Begin writes.
    if (oldSeatsSnap) {
      oldSeatsSnap.docs.forEach(seatDoc => {
        if (seatDoc.data().guestId === guestId) {
          tx.delete(seatDoc.ref);
        }
      });
    }

    for (let seat = startSeat; seat < startSeat + seatCount; seat++) {
      tx.set(newTableRef.collection('seats').doc(String(seat)), {
        guestId,
        guestName: guest.name || '',
        partySeatCount: seatCount,
        updatedAt: FieldValue.serverTimestamp()
      });
    }

    tx.update(guestRef, {
      tableNumber: newTableNumber,
      seatNumber: startSeat,
      updatedAt: FieldValue.serverTimestamp()
    });

    tx.update(newTableRef, {
      reservedPax: newReservedPax,
      updatedAt: FieldValue.serverTimestamp()
    });

    if (oldTableRef) {
      tx.update(oldTableRef, {
        reservedPax: oldReservedPax,
        updatedAt: FieldValue.serverTimestamp()
      });
    }

    return {
      success: true,
      guestId,
      oldTableNumber,
      tableNumber: newTableNumber,
      seatNumber: startSeat,
      seatCount
    };
  });

  return result;
});
