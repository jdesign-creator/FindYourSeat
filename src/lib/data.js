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
  if (!firebaseReady) throw new Error('Connect Firebase before importing live guest data.');
    // Automatically allocate sequential seat numbers per table
  // when the CSV does not provide a seatNumber.
  const nextSeatByTable = new Map();
  
  const normalizedGuests = guests.map(guest => {
    const tableNumber = String(guest.tableNumber ?? '').trim();
    const seatCount = Math.max(1, Number(guest.seatCount || 1));
  
    if (!tableNumber) {
      return {
        ...guest,
        seatCount
      };
    }
  
    const providedSeatNumber =
      guest.seatNumber !== undefined &&
      guest.seatNumber !== null &&
      String(guest.seatNumber).trim() !== '';
  
    const startSeat = providedSeatNumber
      ? Number(guest.seatNumber)
      : (nextSeatByTable.get(tableNumber) || 1);
  
    if (!Number.isInteger(startSeat) || startSeat < 1) {
      throw new Error(
        `Invalid seat number for guest ${guest.name}.`
      );
    }
  
    nextSeatByTable.set(
      tableNumber,
      Math.max(
        nextSeatByTable.get(tableNumber) || 1,
        startSeat + seatCount
      )
    );
  
    return {
      ...guest,
      seatCount,
      seatNumber: startSeat
    };
  });
  
  const occupiedRanges=new Set();
  for (const guest of normalizedGuests) {
    const count=Math.max(1,Number(guest.seatCount||1));
    const start=Math.max(1,Number(guest.seatNumber||1));
    if (guest.tableNumber) for(let seat=start;seat<start+count;seat++) {
      const seatKey=`${guest.tableNumber}:${seat}`;
      if (occupiedRanges.has(seatKey)) throw new Error(`CSV contains overlapping allocations for table ${guest.tableNumber}, seat ${seat}.`);
      occupiedRanges.add(seatKey);
    }
  }
  const seatRefs=[];
  for (const guest of normalizedGuests) {
    const count=Math.max(1,Number(guest.seatCount||1));
    const start=Math.max(1,Number(guest.seatNumber||1));
    if (guest.tableNumber) for(let seat=start;seat<start+count;seat++) seatRefs.push({ref:doc(db,'tables',String(guest.tableNumber),'seats',String(seat)),guest});
  }
  const existingSeats=await Promise.all(seatRefs.map(item=>getDoc(item.ref)));
  existingSeats.forEach((snap, i) => {
  if (
    snap.exists() &&
    snap.data().guestId !== seatRefs[i].guest.id
  ) {
    throw new Error(
      `Seat conflict: Table ${seatRefs[i].guest.tableNumber}, ` +
      `Seat ${seatRefs[i].ref.id} is already assigned to ` +
      `${snap.data().guestName || 'another guest'}.`
    );
  }
});
  const writes = [];

for (const table of tables) {
  writes.push({
    ref: doc(db, 'tables', String(table.tableNumber)),
    data: table,
    merge: true
  });
}
  
for (const guest of normalizedGuests) {
    const count=Math.max(1,Number(guest.seatCount||1));
    const start=Math.max(1,Number(guest.seatNumber||1));
    writes.push({ref:doc(db,'guests',guest.id),data:{...guest,seatCount:count,nameLower:guest.name.toLocaleLowerCase(),updatedAt:serverTimestamp()},merge:true});
    if (guest.tableNumber) for(let seat=start;seat<start+count;seat++) writes.push({ref:doc(db,'tables',String(guest.tableNumber),'seats',String(seat)),data:{guestId:guest.id,guestName:guest.name,partySeatCount:count,updatedAt:serverTimestamp()},merge:true});
  }
  for(let offset=0;offset<writes.length;offset+=450){const batch=writeBatch(db);writes.slice(offset,offset+450).forEach(w=>batch.set(w.ref,w.data,{merge:w.merge}));await batch.commit();}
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
