import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, Navigate } from 'react-router-dom';
import { Search, Crown, ArrowRight, LockKeyhole, LayoutDashboard, Users, Armchair, Map, Upload, LogOut, Plus, X, Check, AlertCircle, Sparkles, ChevronRight, FileSpreadsheet, ScanText, Trash2 } from 'lucide-react';
import Papa from 'papaparse';
import { loadGuests, loadTables, searchGuestByName, saveImportedData, assignWalkIn, saveFloorPlanUrl, loadFloorPlanUrl } from '../lib/data';
import { auth, firebaseReady } from '../lib/firebase';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, getIdTokenResult } from 'firebase/auth';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { getApp } from 'firebase/app';
import { ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { storage } from '../lib/firebase';
import { Stage, Layer, Image as KImage, Circle, Text as KText, Group, Rect } from 'react-konva';
import Tesseract from 'tesseract.js';

function FloorCanvas({src,tables=[],selected,onSelect,editable=false,onPosition}) {
  const [img,setImg] = useState(null);
  useEffect(()=>{if(!src){setImg(null);return}const image=new window.Image();image.onload=()=>setImg(image);image.src=src;return()=>{image.onload=null}},[src]);
  const [size,setSize] = useState({width:720,height:420});
  useEffect(()=>{const resize=()=>setSize({width:Math.min(900,window.innerWidth-44),height:Math.min(500,(window.innerWidth-44)*.58)});resize();window.addEventListener('resize',resize);return()=>window.removeEventListener('resize',resize)},[]);
  const w=size.width,h=size.height;
  return <div className="floor-canvas"><Stage width={w} height={h} onMouseDown={e=>{if(e.target===e.target.getStage())onSelect?.(null)}}>
    <Layer>
      {img && <KImage image={img} width={w} height={h} listening={false}/>}
      {!img && <><Rect width={w} height={h} fill="#201e19"/><TextPlaceholder width={w} height={h}/></>}
      {tables.map(t=>{const x=(t.x ?? .5)*w,y=(t.y ?? .5)*h,active=String(selected)===String(t.tableNumber);return <Group key={t.tableNumber} x={x} y={y} draggable={editable} onClick={()=>onSelect?.(t.tableNumber)} onTap={()=>onSelect?.(t.tableNumber)} onDragEnd={e=>onPosition?.(t.tableNumber,e.target.x()/w,e.target.y()/h)}>
        <Circle radius={active?(w<480?22:29):(w<480?20:25)} fill={active?'#e0c58b':'#b99a5d'} opacity={0.2}/>
        <Circle radius={active?(w<480?15:19):(w<480?14:19)} fill={active?'#e4c98f':'#29251e'} stroke={active?'#f2dba8':'#c3a66d'} strokeWidth={active?(w<480?2:3):2} />
        <KText text={String(t.tableNumber)} fontSize={w<480?10:12} fontStyle="bold" fill={active?'#211d16':'#f0dfb8'} width={44} offsetX={22} align="center" y={-6} />

      </Group>})}
    </Layer></Stage></div>
}
function TextPlaceholder({width,height}) { return <KText text="Upload a floor plan to begin" x={0} y={height/2-8} width={width} align="center" fill="#8c806b" fontSize={15}/> }
function getTestTableCoords(tableNumber){const n=Number(tableNumber);const rows={1:[1,2,3,4,5,6,7],2:[8,9,10,11,12,13,14],3:[15,16,17,18,19,20,21],4:[22,23,24,25,26,27,28],5:[29,30,31,32,33,34,35],6:[36,37,38,39,40,41]};const ys=[.22,.35,.48,.60,.73,.85];for(let r=0;r<6;r++){const nums=rows[r+1];const ix=nums.indexOf(n);if(ix>=0){let xs;if(r===1||r===2||r===3)xs=[.11,.23,.34,.65,.75,.84,.93];else if(r===5)xs=[.21,.34,.46,.58,.70,.82];else xs=nums.map((_,i)=>.14+i*(.72/(nums.length-1)));return {x:xs[ix],y:ys[r]}}}return {x:.5,y:.5}}

function Header({admin=false}) {return <header className="topbar">
  <Link to="/" className="brand">
    <span className="brand-mark">
      <img src={`${import.meta.env.BASE_URL}LOGO.png`} alt="JDesign Logo" className="brand-logo" />
    </span>
    <span>JDESIGN <i>STUDIO</i></span>
  </Link>
  <nav>{admin?<><Link to="/admin">Dashboard</Link><Link to="/admin/guests">Guests</Link><Link to="/admin/floorplan">Floor plan</Link></>:<a href="#find">Find your table</a>}<Link className="admin-link" to={admin?'/':'/admin/login'}>{admin?'Guest portal':<><LockKeyhole size={13}/> Admin</>}</Link></nav></header>}

function GuestHome(){
  const [isAdmin,setIsAdmin] = useState(false);
  const [name,setName]=useState(''); const [matches,setMatches]=useState([]); const [selected,setSelected]=useState(null); const [loading,setLoading]=useState(false); const [error,setError]=useState(''); const [tables,setTables]=useState([]); const [floorSrc, setFloorSrc] = useState(
  `${import.meta.env.BASE_URL}demo-floorplan.png`
);
  useEffect(()=>{
    if(!auth) return;
  
    const unsubscribe = onAuthStateChanged(auth,async user=>{
      if(!user){
        setIsAdmin(false);
        return;
      }
  
      try{
        const token = await getIdTokenResult(user);
        setIsAdmin(token.claims.admin === true);
      }catch{
        setIsAdmin(false);
      }
    });
  
    return unsubscribe;
  },[]);
  
  useEffect(()=>{loadTables().then(setTables).catch(()=>{});loadFloorPlanUrl().then(url=>{if(url)setFloorSrc(url)}).catch(()=>{})},[]);

  useEffect(()=>{
    const query=name.trim();
  
    const timer=setTimeout(()=>{
      if(query.length>=2){
        searchGuestName(query);
      }else{
        setMatches([]);
        setSelected(null);
        setError('');
      }
    },350);
  
    return ()=>clearTimeout(timer);
  },[name]);
  
  async function searchGuestName(keyword){
    const query=keyword.trim();
  
    setSelected(null);
    setMatches([]);
    setError('');
  
    if(query.length<1){
      return;
    }
  
    setLoading(true);
  
    try{
      const result=await searchGuestByName(query);
      setMatches(result);
  
      if(!result.length){
        setError('No matching guest found.');
      }
    }catch(error){
      console.error('Guest search error:',error);
      setError('Unable to search right now. Please try again.');
    }finally{
      setLoading(false);
    }
  }
  
  async function search(e){
    e.preventDefault();
    await searchGuestName(name);
  }
  const guest=selected; const table=tables.find(t=>String(t.tableNumber)===String(guest?.tableNumber));
    return <><Header/>

  {isAdmin && (
    <div className="admin-return-bar">
      <Link to="/admin" className="gold-button">
        <LayoutDashboard size={16}/>
        Admin Dashboard
      </Link>
    </div>
  )}
    
    <main><section className="hero"><div className="hero-ornament">✦</div><p className="eyebrow">A CELEBRATION TO REMEMBER</p><h1>Find Your <em>Place</em><br/>in Our Celebration</h1><p className="hero-copy">We're delighted to have you with us. Discover your table and get ready to celebrate.</p><a className="gold-button" href="#find">Discover your table <ArrowRight size={16}/></a><div className="hero-line"/></section>
    <section id="find" className="search-section"><div className="section-kicker"><span/> YOUR EVENING, BEAUTIFULLY PLACED <span/></div><h2>Where are you <em>seated?</em></h2><p className="muted">Enter the name on your invitation to find your table.</p>
      <form className="search-form" onSubmit={search}><Search size={19}/><input value={name} onChange={e=>setName(e.target.value)} placeholder="Enter your full name" aria-label="Guest full name"/><button disabled={loading}>{loading?'Searching…':'Find my table'} <ArrowRight size={15}/></button></form>
      {error&&<div className="inline-message"><AlertCircle size={16}/>{error}</div>}
      {matches.length>0&&!guest&&<div className="match-panel"><p className="match-title">We found {matches.length} matching name{matches.length>1?'s':''}. Select yours:</p>{matches.map(g=><button className="match-row" key={g.id} onClick={()=>setSelected(g)}><span>{g.name}</span><ChevronRight size={17}/></button>)}</div>}
      {guest&&<div className="result-card"><div className="result-top"><span className="result-star">✦</span><p className="eyebrow">YOUR SEATING ARRANGEMENT</p><h3>{guest.name}</h3><p className="muted">Your place is waiting for you.</p></div>
      
      <div className="result-details">
        <div>
          <span>TABLE</span>
          <strong>{guest.tableNumber || '—'}</strong>
        </div>
      
        <div>
          <span>SEATS RESERVED</span>
          <strong>
            {Number(guest.seatCount || 1)}{' '}
            {Number(guest.seatCount || 1) === 1 ? 'Person' : 'People'}
          </strong>
        </div>
      </div>

      {table&&<div className="table-hint"><Map size={16}/> Table {table.tableNumber} is highlighted on the seating plan below.</div>}<button className="text-button" onClick={()=>{setSelected(null);setMatches([]);setName('')}}>Search another name</button></div>}
    </section>
    <section className="floor-preview"><div><p className="eyebrow">THE RECEPTION</p><h2>Find your way <em>around.</em></h2><p className="muted">A little preview of the room, so you can settle in with ease.</p></div><FloorCanvas src={floorSrc} tables={tables} selected={guest?.tableNumber}/><p className="map-note"><span className="map-dot"/> {guest?'Your table is highlighted in champagne gold.':'Your seating team will be happy to help you find your table.'}</p></section>
    </main>
    <footer>
      <div className="brand">
        <span className="brand-mark">
          <img src={`${import.meta.env.BASE_URL}LOGO.png`} alt="JDesign Logo" className="brand-logo" />
        </span>
        <span>JDESIGN <i>STUDIO</i></span>
      </div>
      <p>Made for a night to remember.</p>
    </footer></>
}

function Login(){const nav=useNavigate();const [email,setEmail]=useState('');const [password,setPassword]=useState('');const [err,setErr]=useState('');const [busy,setBusy]=useState(false);
  async function submit(e){e.preventDefault();setErr('');if(!firebaseReady){setErr('Firebase is not configured yet. Add your project settings to the .env file.');return}setBusy(true);try{await signInWithEmailAndPassword(auth,email,password);nav('/admin');}catch(e){setErr('Sign-in failed. Check your email and password, or confirm that your account is enabled.')}finally{setBusy(false)}}
  return <><Header/><main className="login-wrap"><div className="login-card"><span className="brand-mark large"><LockKeyhole/></span><p className="eyebrow">PRIVATE ACCESS</p><h1>Admin <em>sign in</em></h1><p className="muted">Sign in with your authorised administrator account.</p><form onSubmit={submit} className="login-form"><label>Email address<input type="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="admin@example.com"/></label><label>Password<input type="password" required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Your password"/></label><button className="gold-button full" disabled={busy}>{busy?'Signing in…':'Sign in securely'} <ArrowRight size={16}/></button></form>{err&&<div className="inline-message"><AlertCircle size={16}/>{err}</div>}<p className="tiny-note">Administrator accounts are created and managed in Firebase Authentication.</p></div></main></>}

function AdminShell({children,active}){const nav=useNavigate();return <div className="admin-layout"><aside className="sidebar">
  <Link to="/" className="brand">
    <span className="brand-mark">
      <img src={`${import.meta.env.BASE_URL}LOGO.png`} alt="JDesign Logo" className="brand-logo" />
    </span>
<span>JDESIGN <i>STUDIO</i></span></Link><p className="side-label">WORKSPACE</p><Link className={active==='overview'?'active':''} to="/admin"><LayoutDashboard size={17}/> Overview</Link><Link className={active==='guests'?'active':''} to="/admin/guests"><Users size={17}/> Guest management</Link><Link className={active==='floor'?'active':''} to="/admin/floorplan"><Map size={17}/> Floor plan</Link><div className="sidebar-bottom"><span className="secure-tag"><LockKeyhole size={13}/> Private admin area</span><button className="side-logout" onClick={async()=>{if(auth)await signOut(auth);nav('/admin/login')}}><LogOut size={16}/> Sign out</button></div></aside><div className="admin-main"><div className="admin-top"><span>EVENT MANAGEMENT / <b>{active?.toUpperCase()}</b></span><span className="live-status"><span/> {firebaseReady?'Firebase connected':'Demo mode'}</span></div>{children}</div></div>}
function useAdminGate(){const [user,setUser]=useState(undefined);useEffect(()=>{if(!auth){setUser(null);return}return onAuthStateChanged(auth,async current=>{if(!current){setUser(null);return}try{const token=await getIdTokenResult(current); console.log('Firebase admin claims:', token.claims);setUser(token.claims.admin===true?current:null)}catch{setUser(null)}})},[]);return user}
function Protected({children,active}){const user=useAdminGate();if(user===undefined)return <div className="loading-screen">Checking administrator access…</div>;if(!user)return <Navigate to="/admin/login" replace />;return <AdminShell active={active}>{children}</AdminShell>}

function DashboardContent(){
  const [guests,setGuests]=useState([]);
  const [tables,setTables]=useState([]);
  const [err,setErr]=useState('');
  const [busy,setBusy]=useState(false);
  const [busyGuest,setBusyGuest]=useState('');
  const [editingGuestId,setEditingGuestId]=useState('');
  const [editTableNumber,setEditTableNumber]=useState('');
  const [savingGuestTable,setSavingGuestTable]=useState(false);
  useEffect(()=>{
    Promise.all([loadGuests(),loadTables()])
      .then(([g,t])=>{setGuests(g);setTables(t)})
      .catch(()=>setErr('Could not load records. Check Firebase configuration and security rules.'));
  },[]);
  const occupied=guests.filter(g=>g.tableNumber).reduce((s,g)=>s+Number(g.seatCount||1),0);
  const capacity=tables.reduce((s,t)=>s+Number(t.capacity||0),0);
  const sortedGuests=[...guests].sort((a,b)=>(a.name||'').localeCompare(b.name||'',undefined,{sensitivity:'base'}));

  async function clearAllGuests(){
    const confirmed=window.confirm(`WARNING: This will permanently delete ALL ${guests.length} guest records and all nested seat assignments. Table configurations and floor plan settings will not be deleted. Continue?`);
    if(!confirmed)return;
    const typed=window.prompt('For final confirmation, type CLEAR (in capital letters) to permanently remove all guest records and seat assignments.');
    if(typed!=='CLEAR'){setErr('Clear operation cancelled.');return;}
    setBusy(true);setErr('');
    try{
      const functions=getFunctions(getApp(),'asia-southeast1');
      const clearAll= httpsCallable(functions,'clearAllGuestRecords');
      await clearAll({});
      setGuests(await loadGuests());
      setErr('All guest records have been cleared.');
    }catch(e){
      console.error('Clear guest records failed:',e);
      setErr(e?.message||'Could not clear guest records. Confirm the backend function is deployed and your admin access is valid.');
    }finally{setBusy(false);}
  }

  async function removeGuest(guest){
    if(!window.confirm(`Permanently remove guest "${guest.name}" from the guest records?`))return;
    setBusyGuest(guest.id);setErr('');
    try{
      const functions=getFunctions(getApp(),'asia-southeast1');
      const removeOne=httpsCallable(functions,'deleteGuestRecord');
      await removeOne({guestId:guest.id});
      setGuests(await loadGuests());
      setTables(await loadTables());
      setErr(`Guest "${guest.name}" has been removed.`);
    }catch(e){
      console.error('Remove guest failed:',e);
      setErr(e?.message||'Could not remove this guest. Confirm the backend function is deployed and your admin access is valid.');
    }finally{setBusyGuest('');}
  }

  async function saveGuestTable(guest){
    if(!editTableNumber){
      setErr('Please select a destination table.');
      return;
    }

    if(String(guest.tableNumber || '')===String(editTableNumber)){
      setEditingGuestId('');
      return;
    }

    setSavingGuestTable(true);
    setErr('');

    try{
      const functions=getFunctions(getApp(),'asia-southeast1');
      const updateTable=httpsCallable(functions,'updateGuestTable');

      await updateTable({
        guestId:guest.id,
        tableNumber:String(editTableNumber)
      });

      const [updatedGuests,updatedTables]=await Promise.all([
        loadGuests(),
        loadTables()
      ]);

      setGuests(updatedGuests);
      setTables(updatedTables);
      setEditingGuestId('');
      setErr(`"${guest.name}" has been moved to Table ${editTableNumber}.`);
    }catch(e){
      console.error('Update guest table failed:',e);
      setErr(e?.message||'Could not update the guest table.');
    }finally{
      setSavingGuestTable(false);
    }
  }

  return <>
    <div className="page-heading">
      <div><p className="eyebrow">GOOD EVENING</p><h1>Event <em>overview</em></h1><p className="muted">A live view of your guest seating arrangements.</p></div>
      <span className="date-pill">SEATING CONTROL</span>
    </div>
    {err&&<div className="inline-message">{err}</div>}
    <div className="stats-grid">
      <Stat icon={<Users/>} label="Total guests" value={guests.reduce((s,g)=>s+Number(g.seatCount||1),0)}/>
      <Stat icon={<Armchair/>} label="Total seats" value={capacity||'—'}/>
      <Stat icon={<Check/>} label="Assigned seats" value={occupied}/>
      <Stat icon={<Sparkles/>} label="Available seats" value={Math.max(0,capacity-occupied)}/>
    </div>
    <div className="dashboard-grid">
      <div className="panel">
        <div className="panel-head"><div><p className="eyebrow">SEATING OVERVIEW</p><h2>Table availability</h2></div><Link to="/admin/floorplan" className="subtle-link">View floor plan <ArrowRight size={14}/></Link></div>
        <div className="table-list">{tables.map(t=>{const count=guests.filter(g=>String(g.tableNumber)===String(t.tableNumber)).reduce((s,g)=>s+Number(g.seatCount||1),0);return <div className="table-list-row" key={t.id}><span className="table-chip">{t.tableNumber}</span><span>Table {t.tableNumber}</span><div className="progress"><i style={{width:`${Math.min(100,count/Math.max(1,t.capacity)*100)}%`}}/></div><b>{Math.max(0,t.capacity-count)} <small>free</small></b></div>})}{!tables.length&&<p className="muted">No tables have been added yet. Upload your floor plan and configure tables.</p>}</div>
      </div>
      <div className="panel quick-panel"><p className="eyebrow">QUICK ACTIONS</p><h2>Manage your event</h2>
        <Link to="/admin/guests" className="action-tile"><span><FileSpreadsheet/></span><div><b>Import guest list</b><small>Upload and map your CSV columns</small></div><ChevronRight/></Link>
        <Link to="/admin/floorplan" className="action-tile"><span><ScanText/></span><div><b>Set up floor plan</b><small>Detect numbered tables automatically</small></div><ChevronRight/></Link>
        <Link to="/admin/guests?add=1" className="action-tile"><span><Plus/></span><div><b>Add walk-in guest</b><small>Assign an available seat</small></div><ChevronRight/></Link>
      </div>
    </div>
    <div className="panel" style={{marginTop:24}}>
      <div className="panel-head">
        <div><p className="eyebrow">ADMINISTRATOR CONTROLS</p><h2>Complete guest name list <span className="count-badge">{guests.length}</span></h2><p className="muted">Remove individual records or clear the complete guest list.</p></div>
        <button type="button" className="danger-button" onClick={clearAllGuests} disabled={busy} style={{background:'#8b302b',color:'#fff',border:0,borderRadius:8,padding:'11px 15px',cursor:busy?'wait':'pointer',display:'inline-flex',alignItems:'center',gap:8,opacity:busy?0.6:1,whiteSpace:'nowrap'}}><Trash2 size={16}/>{busy?'Clearing…':'Clear All Guest Records'}</button>
      </div>
      <div style={{display:'flex',flexDirection:'column',gap:0}}>
        {sortedGuests.map(g=><div key={g.id} style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,padding:'12px 4px',borderBottom:'1px solid rgba(185,154,93,.2)'}}>
          <div style={{minWidth:0,flex:1}}><b style={{display:'block',overflowWrap:'anywhere'}}>{g.name}</b><small style={{opacity:.72}}>Table {g.tableNumber||'Unassigned'} · {Number(g.seatCount||1)} pax · {g.guestType||'invited'}</small></div>
          <div style={{display:'flex',alignItems:'center',gap:7,flexWrap:'wrap',justifyContent:'flex-end'}}>
            {editingGuestId===g.id ? <>
              <select
                value={editTableNumber}
                onChange={e=>setEditTableNumber(e.target.value)}
                disabled={savingGuestTable}
                aria-label={`Select new table for ${g.name}`}
                style={{background:'#211e19',color:'#f0dfb8',border:'1px solid #b99a5d',borderRadius:7,padding:'8px',maxWidth:130}}
              >
                <option value="">Select table</option>
                {[...tables].sort((a,b)=>Number(a.tableNumber??a.id)-Number(b.tableNumber??b.id)).map(t=>{
                  const number=String(t.tableNumber??t.id);
                  return <option key={t.id||number} value={number}>Table {number}</option>;
                })}
              </select>
              <button type="button" onClick={()=>saveGuestTable(g)} disabled={savingGuestTable||!editTableNumber} style={{background:'#b99a5d',color:'#211d16',border:0,borderRadius:7,padding:'8px 10px',cursor:'pointer',opacity:savingGuestTable||!editTableNumber?0.6:1}}>
                {savingGuestTable?'Saving…':'Save'}
              </button>
              <button type="button" onClick={()=>setEditingGuestId('')} disabled={savingGuestTable} style={{background:'transparent',color:'#aaa',border:'1px solid #777',borderRadius:7,padding:'8px 10px',cursor:'pointer'}}>
                Cancel
              </button>
            </> : <>
              <button type="button" onClick={()=>{setEditingGuestId(g.id);setEditTableNumber(String(g.tableNumber||''));}} disabled={busy||savingGuestTable||busyGuest===g.id} style={{background:'transparent',color:'#d8bd82',border:'1px solid #b99a5d',borderRadius:7,padding:'7px 10px',cursor:'pointer',flexShrink:0}}>
                Edit Table
              </button>
              <button type="button" onClick={()=>removeGuest(g)} disabled={busy||busyGuest===g.id||savingGuestTable} aria-label={`Remove ${g.name}`} title={`Remove ${g.name}`} style={{background:'transparent',color:'#b94b43',border:'1px solid #b94b43',borderRadius:7,padding:'7px 10px',display:'inline-flex',alignItems:'center',gap:6,cursor:'pointer',flexShrink:0}}>
                <Trash2 size={15}/>{busyGuest===g.id?'Removing…':'Remove'}
              </button>
            </>}
          </div>
        </div>)}
        {!sortedGuests.length&&<p className="muted" style={{padding:12}}>No guest records currently exist.</p>}
      </div>
    </div>
  </>;
}
function Dashboard(){return <Protected active="overview"><DashboardContent/></Protected>}
function Stat({icon,label,value}){return <div className="stat-card"><span className="stat-icon">{icon}</span><p>{label}</p><strong>{value}</strong></div>}

function GuestManagerContent(){const [guests,setGuests]=useState([]),[tables,setTables]=useState([]),[file,setFile]=useState(null),[headers,setHeaders]=useState([]),[rows,setRows]=useState([]),[mapping,setMapping]=useState({name:'',table:'',pax:''}),[message,setMessage]=useState(''); const [walkName, setWalkName] = useState('');const [walkTable, setWalkTable] = useState(''); 
const [walkPax, setWalkPax] = useState('1');
const location = useLocation();
const [showAdd, setShowAdd] = useState(
  new URLSearchParams(location.search).get('add') === '1'
);
useEffect(() => {
  loadGuests().then(setGuests);
  loadTables().then(setTables);
}, []);
 function parseFile(f){setFile(f);setMessage('');Papa.parse(f,{header:true,skipEmptyLines:true,complete:r=>{const h=r.meta.fields||[];setHeaders(h);setRows(r.data);setMapping({
  name: h.find(x => /name|guest/i.test(x)) || h[1] || h[0] || '',
  table: h.find(x => /table/i.test(x)) || '',
  pax: h.find(x => /pax|count|people|guest number/i.test(x)) || ''
})},error:e=>setMessage(e.message)})}
 async function importCsv(){if(!mapping.name||!rows.length){setMessage('Select a guest-name column and upload a valid CSV.');return}
  const valid = rows.filter(
  r => r[mapping.name]?.trim());
                            
  const imported = valid.map((r, i) => {
  const rawTable = mapping.table
  ? (r[mapping.table] || '').trim().replace(/^table\s*/i, '')
  : '';

const parsedTable = rawTable ? Number(rawTable) : null;

const table =
  parsedTable !== null && Number.isInteger(parsedTable) && parsedTable > 0
    ? String(parsedTable).padStart(2, '0')
    : '';

  const count = Math.max(
    1,
    parseInt(mapping.pax ? r[mapping.pax] : 1, 10) || 1
  );

  return {
    id: `guest_${Date.now()}_${i}`,
    name: r[mapping.name].trim(),
    tableNumber: table,
    seatCount: count,
    guestType: 'invited',
    status: 'confirmed'
  };
});
                            
const importedTables = [];
                            
try{await saveImportedData(imported,importedTables);setGuests(await loadGuests());setTables(await loadTables());setMessage(`Successfully imported ${imported.length} guest/group entries representing ${imported.reduce((s,g)=>s+g.seatCount,0)} people.`)}catch(e){setMessage(e.message)}}
async function addWalkIn(e) {
  e.preventDefault();

  const selectedTable = availability.find(
    t => String(t.tableNumber) === String(walkTable)
  );

  const pax = Number(walkPax);

  if (!walkName.trim()) {
  setMessage('Please enter a valid guest name.');
  return;
  }

  if (!selectedTable) {
    setMessage('Please select an available table.');
    return;
  }

  if (!Number.isInteger(pax) || pax < 1) {
    setMessage('Please enter a valid number of people.');
    return;
  }

  if (pax > selectedTable.freePax) {
    setMessage(
      `Table ${selectedTable.tableNumber} only has ${selectedTable.freePax} seats available.`
    );
    return;
  }

  try {
    await assignWalkIn({
      name: walkName.trim(),
      tableNumber: walkTable,
      seatCount: pax
    });

    setGuests(await loadGuests());
    setWalkName('');
    setWalkPax('1');
    setWalkTable('');
    setMessage('Walk-in guest assigned successfully.');
    setShowAdd(false);
  } catch (e) {
    setMessage(e.message);
  }
}
const availability = tables.map(t => {
  const assigned = guests.filter(
    g => String(g.tableNumber) === String(t.tableNumber)
  );

  const used = assigned.reduce(
    (total, g) => total + Number(g.seatCount || 1),
    0
  );

  const capacity = Number(t.capacity || 10);
  const freePax = Math.max(0, capacity - used);

  return {
    ...t,
    used,
    capacity,
    freePax
  };
});
                               
return <>                              
<div className="panel import-panel">
<div className="panel-head"><div><p className="eyebrow">BULK IMPORT</p><h2>Upload guest CSV</h2><p className="muted">Bring your own spreadsheet format. Map the columns before importing.</p></div><FileSpreadsheet className="panel-icon"/></div><label className="upload-zone"><Upload size={22}/><b>{file?file.name:'Choose a CSV file'}</b><span>CSV format · Custom column mapping</span><input type="file" accept=".csv,text/csv" onChange={e=>e.target.files?.[0]&&parseFile(e.target.files[0])}/></label>{headers.length>0&&<div className="mapping-grid"><MapField label="Guest name (required)" value={mapping.name} headers={headers} onChange={v=>setMapping({...mapping,name:v})}/><MapField label="Table number" value={mapping.table} headers={headers} onChange={v=>setMapping({...mapping,table:v})}/><MapField label="Number of people / pax" value={mapping.pax} headers={headers} onChange={v=>setMapping({...mapping,pax:v})}/><div className="mapping-actions"><span>{rows.length} rows detected</span><button className="gold-button" onClick={importCsv}>Import guests <ArrowRight size={15}/></button></div></div>}{message&&<div className="inline-message"><AlertCircle size={15}/>{message}</div>}</div>
 <div className="panel"><div className="panel-head"><div><p className="eyebrow">ALL RECORDS</p><h2>Guest list <span className="count-badge">{guests.length}</span></h2></div></div>
 <div className="data-table">
  <div className="data-row data-head">
    <span>GUEST NAME</span>
    <span>TYPE</span>
    <span>TABLE</span>
    <span>RESERVED PAX</span>
  </div>

  {guests.map(g => (
    <div className="data-row" key={g.id}>
      <b>{g.name}</b>

      <span className="type-pill">
        {g.guestType || 'invited'}
      </span>

      <span>
        {g.tableNumber || 'Unassigned'}
      </span>

      <span>
        {Number(g.seatCount || 1)} pax
      </span>
    </div>
  ))}
</div>
</div>
  
{showAdd && (
  <div className="modal-backdrop">
    <form className="modal" onSubmit={addWalkIn}>
      <button type="button" className="modal-close" onClick={() => setShowAdd(false)}> <X /></button>
      <p className="eyebrow">ON-THE-DAY REGISTRATION</p>
      <h2> Add a <em>walk-in guest</em> </h2>
      <label>
        Guest name
        <input
          required
          value={walkName}
          onChange={e => setWalkName(e.target.value)}
          placeholder="Full name"
        />
      </label>

      <label>
        Available table
        <select
          required
          value={walkTable}
          onChange={e => setWalkTable(e.target.value)}
        >
        <option value="">— Please select a table —</option>
          {availability
            .filter(t => t.freePax > 0)
            .map(t => (
              <option key={t.id} value={t.tableNumber}>
                Table {t.tableNumber} · {t.freePax} pax available
              </option>
            ))}
        </select>
      </label>

      <label>
        Number of people (Pax)
        <input
          type="number"
          required
          min="1"
          max={
            availability.find(
              t => String(t.tableNumber) === String(walkTable)
            )?.freePax || 10
          }
          value={walkPax}
          onChange={e => setWalkPax(e.target.value)}
        />
      </label>

      <button className="gold-button full">
        Assign table <Check size={16} />
      </button>
    </form>
  </div>
)}
</>;
}
  
function GuestManager(){return <Protected active="guests"><GuestManagerContent/></Protected>}
function MapField({label,value,headers,onChange}){return <label>{label}<select value={value} onChange={e=>onChange(e.target.value)}><option value="">— Not provided —</option>{headers.map(h=><option key={h} value={h}>{h}</option>)}</select></label>}

function FloorPlanManagerContent(){ const [floorSrc, setFloorSrc] = useState(
  `${import.meta.env.BASE_URL}demo-floorplan.png`
);const [tables,setTables]=useState([]);const [guests,setGuests]=useState([]);const [selected,setSelected]=useState(null);const [status,setStatus]=useState('');const [busy,setBusy]=useState(false);useEffect(()=>{loadTables().then(setTables);loadGuests().then(setGuests);loadFloorPlanUrl().then(url=>{if(url)setFloorSrc(url)}).catch(()=>{})},[]);
 async function detect(file){setStatus('Reading image and detecting numbered labels…');setBusy(true);const url=URL.createObjectURL(file);setFloorSrc(url);try{if(firebaseReady&&storage){const objectRef=storageRef(storage,`floorplans/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g,'_')}`);await uploadBytes(objectRef,file,{contentType:file.type});const remoteUrl=await getDownloadURL(objectRef);await saveFloorPlanUrl(remoteUrl);setFloorSrc(remoteUrl);}const result=await Tesseract.recognize(url,'eng',{logger:m=>{if(m.status==='recognizing text')setStatus(`Reading labels… ${Math.round((m.progress||0)*100)}%`)}});const words=result.data.words||[];const found=words.filter(w=>/^\d{1,3}$/.test(w.text.trim())&&w.confidence>45).map(w=>({tableNumber:w.text.trim().padStart(2,'0'),capacity:10,x:(w.bbox.x0+w.bbox.x1)/2/result.data.width,y:(w.bbox.y0+w.bbox.y1)/2/result.data.height}));

const unique = [
  ...new Map(found.map(t => [t.tableNumber, t])).values()
];

const detectedTables = unique.map(t => {
  const existingTable = tables.find(
    current => String(current.tableNumber) === String(t.tableNumber)
  );

  return existingTable
    ? {
        ...existingTable,
        ...t,
        capacity: existingTable.capacity ?? t.capacity,
        id: `t${t.tableNumber}`
      }
    : {
        ...t,
        id: `t${t.tableNumber}`
      };
});

const detectedNumbers = new Set(
  detectedTables.map(t => String(t.tableNumber))
);

setTables([
  ...detectedTables,
  ...tables.filter(
    existing => !detectedNumbers.has(String(existing.tableNumber))
  )
]);
                                                                                                                                                              
setStatus(unique.length?`Detected ${unique.length} possible table labels. Review and correct the markers before saving.`:'No confident table numbers found. You can add tables manually.');}catch(e){setStatus('Could not read this image. Try a clearer PNG or JPG.')}finally{setBusy(false)}}
 function addTable(){const next=String(Math.max(0,...tables.map(t=>Number(t.tableNumber)||0))+1).padStart(2,'0');setTables([...tables,{id:`t${next}`,tableNumber:next,capacity:10,x:.5,y:.5}]);setSelected(next)}
function updateTable(key, patch) {
  setTables(tables.map(t => {
    if (String(t.tableNumber) !== String(key)) {
      return t;
    }

    const updatedTable = {
      ...t,
      ...patch
    };

    if (patch.tableNumber !== undefined) {
      updatedTable.id = `t${patch.tableNumber}`;
    }

    return updatedTable;
  }));
}
 async function save(){try{await saveImportedData([],tables);setStatus('Floor plan table configuration saved to Firestore.')}catch(e){setStatus(e.message)}}
 return <><div className="page-heading"><div><p className="eyebrow">ROOM LAYOUT</p><h1>Floor plan <em>studio</em></h1><p className="muted">A generated test floor plan is preloaded. Upload your real layout later to run OCR detection.</p></div><button className="gold-button" onClick={save}><Check size={16}/> Save layout</button></div><div className="panel floor-upload-panel"><label className="upload-zone compact"><Upload size={21}/><b>Upload floor plan image</b><span>PNG, JPG or WebP · Best with clear, readable table labels<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>e.target.files?.[0]&&detect(e.target.files[0])}/></span></label>{busy&&<div className="progress-line"><i/></div>}{status&&<div className="inline-message"><ScanText size={15}/>{status}</div>}</div><div className="floor-editor-grid"><div className="panel"><div className="panel-head"><div><p className="eyebrow">INTERACTIVE CANVAS</p><h2>Room layout</h2></div><button className="icon-button" onClick={addTable}><Plus size={17}/> Add table</button></div><FloorCanvas src={floorSrc} tables={tables} selected={selected} onSelect={setSelected} editable onPosition={(key,x,y)=>updateTable(key,{x,y})}/><p className="tiny-note">Select a marker to edit it. Drag markers to adjust their position. Automatic detection is a starting point; verify every label.</p></div><div className="panel table-config"><p className="eyebrow">TABLE CONFIGURATION</p><h2>Detected tables <span className="count-badge">{tables.length}</span></h2>{tables.map(t=><button key={t.id} className={`config-row ${String(selected)===String(t.tableNumber)?'selected':''}`} onClick={()=>setSelected(t.tableNumber)}><span className="table-chip">{t.tableNumber}</span><span>Table {t.tableNumber}</span><small>{guests.filter(g=>String(g.tableNumber)===String(t.tableNumber)).reduce((s,g)=>s+Number(g.seatCount||1),0)}/{t.capacity}</small></button>)}{selected&&<div className="selected-config"><label>Table number<input value={tables.find(t=>String(t.tableNumber)===String(selected))?.tableNumber||''} onChange={e=>{const value=e.target.value;updateTable(selected,{tableNumber:value});setSelected(value)}}/></label><label>Seat capacity<input type="number" min="1" value={tables.find(t=>String(t.tableNumber)===String(selected))?.capacity||10} onChange={e=>updateTable(selected,{capacity:Number(e.target.value)})}/></label><button className="text-button danger" onClick={()=>{setTables(tables.filter(t=>String(t.tableNumber)!==String(selected)));setSelected(null)}}>Remove table</button></div>}</div></div></>}
function FloorPlanManager(){return <Protected active="floor"><FloorPlanManagerContent/></Protected>}

export default function App() {
  const loc = useLocation();

  if (loc.pathname === '/admin/login') {
    return <Login />;
  }

  if (loc.pathname === '/admin') {
    return <Dashboard />;
  }

  if (loc.pathname === '/admin/guests') {
    return <GuestManager />;
  }

  if (loc.pathname === '/admin/floorplan') {
    return <FloorPlanManager />;
  }

  return <GuestHome />;
}
