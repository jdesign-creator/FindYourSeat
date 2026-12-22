import { collection, getDocs, doc, setDoc, getDoc, runTransaction, serverTimestamp, writeBatch, query, where} from 'firebase/firestore';
import { httpsCallable, getFunctions } from 'firebase/functions';
import { db, app, firebaseReady } from './firebase';
import demoData from './demo-data.json';

const demoGuests = demoData.guests;
const demoTables = demoData.tables;
export async function clearAllGuestRecords() {
  if (!firebaseReady) {
    throw new Error('Connect Firebase before clearing guest data.');
  }

  const clearRecords = httpsCallable(
    getFunctions(app, 'asia-southeast1'),
    'clearAllGuestRecords'
  );

  const result = await clearRecords();

  return result.data;
}
export async function loadGuests() {
  if (!firebaseReady) return demoGuests;
  const snap = await getDocs(collection(db,'guests'));
  return snap.docs.map(d=>({id:d.id,...d.data()}));
}
export async function loadTables() {
  if (!firebaseReady) return demoTables;
  const snap = await getDocs(collection(db,'tables'));
  return snap.docs.map(d=>({id:d.id,...d.data()}));
}
export async function searchGuestByName(name) {
  if (!firebaseReady) {
    const normalized=name.trim().toLocaleLowerCase();
    return demoGuests.filter(g=>(g.name||'').toLocaleLowerCase().includes(normalized));
  }
  const search = httpsCallable(getFunctions(app, 'asia-southeast1'), 'searchGuestByName');
  const result = await search({name:name.trim()});
  return result.data.matches || [];
}


export async function saveImportedData(guests, tables) {
  if (!firebaseReady) {
    throw new Error('Connect Firebase before importing live guest data.');
  }

  // Floor-plan-only save: preserve all guest and seat records.
  if (!guests.length) {
    for (let offset = 0; offset < tables.length; offset += 450) {
      const batch = writeBatch(db);

      tables.slice(offset, offset + 450).forEach(table => {
        batch.set(
          doc(db, 'tables', String(table.tableNumber)),
          { ...table, updatedAt: serverTimestamp() },
          { merge: true }
        );
      });

      await batch.commit();
    }

    return;
  }

  const normalizeName = name =>
    String(name || '').trim().toLocaleLowerCase();

  // Read existing guest records.
  const guestsSnap = await getDocs(collection(db, 'guests'));

  const existingGuests = guestsSnap.docs.map(d => ({
    id: d.id,
    ...d.data()
  }));

  const existingByName = new Map();

  for (const guest of existingGuests) {
    const key = normalizeName(guest.name);
    if (!key) continue;

    if (!existingByName.has(key)) {
      existingByName.set(key, []);
    }

    existingByName.get(key).push(guest);
  }

  // Validate CSV names and match existing guests.
  const seenNames = new Set();
  const affectedIds = new Set();
  const updatedGuests = [];

  for (const guest of guests) {
    const key = normalizeName(guest.name);

    if (!key) {
      throw new Error('A guest name is missing.');
    }

    if (seenNames.has(key)) {
      throw new Error(`Duplicate guest name in CSV: ${guest.name}.`);
    }

    seenNames.add(key);

    const matches = existingByName.get(key) || [];

    if (matches.length > 1) {
      throw new Error(
        `Multiple existing records found for "${guest.name}". ` +
        'Please resolve the duplicate before importing.'
      );
    }

    const existing = matches[0];

    const id = existing?.id || guest.id;

    if (!id) {
      throw new Error(`Missing guest ID for ${guest.name}.`);
    }

    if (existing) affectedIds.add(id);

    updatedGuests.push({
      ...(existing || {}),
      ...guest,
      id,
      name: guest.name.trim(),
      nameLower: key,
      tableNumber: String(guest.tableNumber || '').trim(),
      seatCount: Number(guest.seatCount || 1)
    });
  }

  // Keep existing guests absent from the CSV.
  const updatedById = new Map(
    updatedGuests.map(guest => [guest.id, guest])
  );

  const finalGuests = existingGuests.map(
    guest => updatedById.get(guest.id) || guest
  );

  for (const guest of updatedGuests) {
    if (!existingGuests.some(existing => existing.id === guest.id)) {
      finalGuests.push(guest);
    }
  }

  // Validate guest details.
  for (const guest of finalGuests) {
    const count = Number(guest.seatCount || 1);

    if (!Number.isInteger(count) || count < 1) {
      throw new Error(`Invalid pax count for ${guest.name}.`);
    }
  }

  // Read table configuration and all existing seat documents.
  const tableSnap = await getDocs(collection(db, 'tables'));
  const tableConfigs = new Map();
  const originalSeats = new Map();

  for (const tableDoc of tableSnap.docs) {
    const config = tableDoc.data();

    tableConfigs.set(tableDoc.id, config);

    const seatSnap = await getDocs(
      collection(db, 'tables', tableDoc.id, 'seats')
    );

    const seatMap = new Map();

    seatSnap.docs.forEach(seatDoc => {
      seatMap.set(seatDoc.id, seatDoc.data());
    });

    originalSeats.set(tableDoc.id, seatMap);
  }

  // Calculate final occupancy using all retained and updated guests.
  const paxByTable = new Map();

  for (const guest of finalGuests) {
    const tableNumber = String(guest.tableNumber || '').trim();

    if (!tableNumber) continue;

    if (!tableConfigs.has(tableNumber)) {
      throw new Error(
        `Table ${tableNumber} does not exist. Please check the CSV.`
      );
    }

    paxByTable.set(
      tableNumber,
      (paxByTable.get(tableNumber) || 0) +
        Number(guest.seatCount || 1)
    );
  }

  for (const [tableNumber, pax] of paxByTable) {
    const capacity = Number(
      tableConfigs.get(tableNumber).capacity ?? 10
    );

    if (!Number.isFinite(capacity) || capacity < 1) {
      throw new Error(`Table ${tableNumber} has invalid capacity.`);
    }

    if (pax > capacity) {
      throw new Error(
        `Table ${tableNumber} exceeds capacity. ` +
        `${pax} seats required, but capacity is ${capacity}.`
      );
    }
  }

  // Reserve seats belonging to unaffected guests and orphaned records.
  const occupiedByTable = new Map();

  for (const [tableNumber, original] of originalSeats) {
    const occupied = new Map();

    for (const [seatNumber, seat] of original) {
      if (!affectedIds.has(seat.guestId)) {
        occupied.set(seatNumber, seat);
      }
    }

    occupiedByTable.set(tableNumber, occupied);
  }

  const allocatedGuests = [];
  const preservedStarts = new Map();
  const preservedSeatKeys = new Set();

  // PASS 1: Preserve valid existing assignments before allocating anything.
  for (const guest of updatedGuests) {
    if (!guest.tableNumber) continue;

    const tableNumber = guest.tableNumber;
    const required = Number(guest.seatCount);

    const existing = existingGuests.find(
      item => item.id === guest.id
    );

    if (!existing ||
        String(existing.tableNumber || '') !== tableNumber) {
      continue;
    }

    const original = originalSeats.get(tableNumber) || new Map();

    const previousSeats = [...original.entries()]
      .filter(([, seat]) => seat.guestId === guest.id)
      .map(([number]) => Number(number))
      .sort((a, b) => a - b);

    const capacity = Number(
      tableConfigs.get(tableNumber).capacity ?? 10
    );

    const validRange =
      previousSeats.length === required &&
      previousSeats.every(Number.isInteger) &&
      previousSeats[0] >= 1 &&
      previousSeats[previousSeats.length - 1] <= capacity &&
      previousSeats.every(
        (seat, index) =>
          index === 0 || seat === previousSeats[index - 1] + 1
      );

    if (!validRange) continue;

    const startSeat = previousSeats[0];
    const occupied = occupiedByTable.get(tableNumber);

    let conflict = false;

    for (let seat = startSeat;
      seat < startSeat + required;
      seat++
    ) {
      if (occupied.has(String(seat))) {
        conflict = true;
        break;
      }
    }

    if (conflict) continue;

    preservedStarts.set(guest.id, startSeat);

    for (let seat = startSeat;
      seat < startSeat + required;
      seat++
    ) {
      preservedSeatKeys.add(`${tableNumber}/${seat}`);
    }

    for (let seat = startSeat;
      seat < startSeat + required;
      seat++
    ) {
      occupied.set(String(seat), {
        guestId: guest.id,
        guestName: guest.name,
        partySeatCount: required
      });
    }
  }

  // PASS 2: Allocate seats to new or changed guests.
  for (const guest of updatedGuests) {
    const tableNumber = guest.tableNumber;

    if (!tableNumber) {
      const unassigned = { ...guest };
      delete unassigned.seatNumber;
      allocatedGuests.push(unassigned);
      continue;
    }

    const required = Number(guest.seatCount);
    const occupied = occupiedByTable.get(tableNumber);
    const capacity = Number(
      tableConfigs.get(tableNumber).capacity ?? 10
    );

    let startSeat = preservedStarts.get(guest.id);

    if (startSeat === undefined) {
      let found = false;

      for (let candidate = 1;
        candidate <= capacity - required + 1;
        candidate++
      ) {
        let available = true;

        for (let seat = candidate;
          seat < candidate + required;
          seat++
        ) {
          if (occupied.has(String(seat))) {
            available = false;
            break;
          }
        }

        if (available) {
          startSeat = candidate;
          found = true;
          break;
        }
      }

      if (!found) {
        throw new Error(
          `Not enough available consecutive seats at Table ${tableNumber} ` +
          `for ${guest.name} (${required} pax).`
        );
      }

      for (let seat = startSeat;
        seat < startSeat + required;
        seat++
      ) {
        occupied.set(String(seat), {
          guestId: guest.id,
          guestName: guest.name,
          partySeatCount: required
        });
      }
    }

    allocatedGuests.push({
      ...guest,
      seatNumber: startSeat
    });
  }

  // Prepare all writes only after every validation succeeds.
  const writes = [];

  // Delete previous seat records belonging to imported existing guests.
  for (const [tableNumber, seatMap] of originalSeats) {
    for (const [seatNumber, seat] of seatMap) {
      if (
        affectedIds.has(seat.guestId) &&
        !preservedSeatKeys.has(`${tableNumber}/${seatNumber}`)
      ) {
        writes.push({
          type: 'delete',
          ref: doc(
            db,
            'tables',
            tableNumber,
            'seats',
            seatNumber
          )
        });
      }
    }
  }

  // Save updated guest documents and new seat assignments.
  for (const guest of allocatedGuests) {
    writes.push({
      type: 'set',
      ref: doc(db, 'guests', guest.id),
      data: {
        ...guest,
        updatedAt: serverTimestamp()
      }
    });

    if (guest.tableNumber) {
      for (let seat = guest.seatNumber;
        seat < guest.seatNumber + guest.seatCount;
        seat++
      ) {
        if (preservedSeatKeys.has(`${guest.tableNumber}/${seat}`)) {
          continue;
        }

        writes.push({
          type: 'set',
          ref: doc(
            db,
            'tables',
            guest.tableNumber,
            'seats',
            String(seat)
          ),
          data: {
            guestId: guest.id,
            guestName: guest.name,
            partySeatCount: guest.seatCount,
            updatedAt: serverTimestamp()
          }
        });
      }
    }
  }

  // Update reservedPax for every table using the final guest records.
  for (const [tableNumber] of tableConfigs) {
    writes.push({
      type: 'set',
      ref: doc(db, 'tables', tableNumber),
      data: {
        reservedPax: paxByTable.get(tableNumber) || 0,
        updatedAt: serverTimestamp()
      }
    });
  }

  // Commit in Firestore-safe batch sizes.
  for (let offset = 0; offset < writes.length; offset += 450) {
    const batch = writeBatch(db);

    writes.slice(offset, offset + 450).forEach(write => {
      if (write.type === 'delete') {
        batch.delete(write.ref);
      } else {
        batch.set(write.ref, write.data, { merge: true });
      }
    });

    await batch.commit();
  }
}


export async function saveFloorPlanUrl(url) {
  if (!firebaseReady) throw new Error('Connect Firebase before saving the floor plan.');
  await setDoc(doc(db,'settings','event'),{floorPlanUrl:url,updatedAt:serverTimestamp()},{merge:true});
}
export async function loadFloorPlanUrl() {
  if (!firebaseReady) return '/demo-floorplan.png';
  const snap=await getDoc(doc(db,'settings','event'));
  return snap.exists()?snap.data().floorPlanUrl||'':'';
}
export async function assignWalkIn({ name, tableNumber, seatCount }) {
  if (!firebaseReady) {
    throw new Error('Connect Firebase before saving assignments.');
  }

  const pax = Number(seatCount);
  const guestName = name?.trim();
  const tableNumberString = String(tableNumber ?? '').trim();
  
  if (!guestName) {
    throw new Error('Guest name is required.');
  }
  
  if (!tableNumberString) {
    throw new Error('Please select a valid table.');
  }
  
  if (!Number.isInteger(pax) || pax < 1) {
    throw new Error('Number of people must be at least 1.');
  }
  
  const guestId = `walkin_${crypto.randomUUID()}`;

  const tableRef = doc(db, 'tables', tableNumberString);
  const guestRef = doc(db, 'guests', guestId);

  // Read current guests outside the transaction.
  // This is used only to initialize the counter if it is missing.
  const guestsQuery = query(
    collection(db, 'guests'),
    where('tableNumber', '==', tableNumberString)
  );

  const guestsSnap = await getDocs(guestsQuery);

  const existingPax = guestsSnap.docs.reduce(
    (total, guestDoc) =>
      total + Number(guestDoc.data().seatCount || 1),
    0
  );

  await runTransaction(db, async tx => {
    const tableSnap = await tx.get(tableRef);

    if (!tableSnap.exists()) {
      throw new Error('Table not found.');
    }

    const table = tableSnap.data();

    const capacity = Number(table.capacity ?? 10);
  
    const currentPax =
      table.reservedPax !== undefined
        ? Number(table.reservedPax)
        : existingPax;
    
    if (!Number.isFinite(capacity) || capacity < 1) {
      throw new Error('This table has an invalid capacity.');
    }
    
    if (!Number.isFinite(currentPax) || currentPax < 0) {
      throw new Error('This table has an invalid occupancy count.');
    }

    if (currentPax + pax > capacity) {
      throw new Error(
        `This table has only ${Math.max(
          0,
          capacity - currentPax
        )} seats remaining.`
      );
    }

    // Atomically reserve seats and create the walk-in guest.
    tx.update(tableRef, {
      reservedPax: currentPax + pax,
      updatedAt: serverTimestamp()
    });

    tx.set(guestRef, {
      name: guestName,
      nameLower: guestName.toLocaleLowerCase(),
      tableNumber: tableNumberString,
      seatCount: pax,
      guestType: 'walk-in',
      status: 'confirmed',
      createdAt: serverTimestamp()
    });
  });

  return guestId;
}
