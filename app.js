/* Mein Studienbuch – läuft komplett im Browser, Daten bleiben auf dem Gerät (IndexedDB). */
{
const COLORS=['#ff5a3c','#1fa866','#3b6cf6','#e0a100','#c03fd0','#0ea5b7','#e0457b','#6b7a20'];
const BOX=['#d4452e','#e07a1f','#d6a400','#6bb03a','#1f9d5c'];
const TYPES={Frist:'#d4452e','Prüfung':'#9b2fc9',Vorlesung:'#3b6cf6',Termin:'#1f9d5c'};
const WD=['Mo','Di','Mi','Do','Fr','Sa','So'];
const MONTHS=['Jänner','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>Math.random().toString(36).slice(2,10)+Date.now().toString(36).slice(-4);
const safeUrl=u=>{u=String(u||'').trim();if(!u)return'';if(!/^https?:\/\//i.test(u))u='https://'+u;return /^https?:\/\/[^\s]+$/i.test(u)?u:''};
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const today=()=>ymd(new Date());
const parseD=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const fmtDate=d=>{const p=String(d||'').split('-');return p.length===3?`${+p[2]}.${+p[1]}.${p[0]}`:d};
const fmtShort=d=>{const x=parseD(d);return WD[(x.getDay()+6)%7]+', '+x.getDate()+'. '+MONTHS[x.getMonth()].slice(0,3)};

/* ---------- IndexedDB ---------- */
const IDB={
  p:null,
  open(){return this.p||=new Promise((res,rej)=>{const r=indexedDB.open('studienbuch',1);r.onupgradeneeded=()=>{r.result.createObjectStore('kv');r.result.createObjectStore('files')};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})},
  async run(store,mode,fn){const d=await this.open();return new Promise((res,rej)=>{const t=d.transaction(store,mode);const req=fn(t.objectStore(store));t.oncomplete=()=>res(req?req.result:undefined);t.onerror=()=>rej(t.error);t.onabort=()=>rej(t.error)})},
  get(s,k){return this.run(s,'readonly',o=>o.get(k))},
  put(s,k,v){return this.run(s,'readwrite',o=>o.put(v,k))},
  del(s,k){return this.run(s,'readwrite',o=>o.delete(k))},
  keys(s){return this.run(s,'readonly',o=>o.getAllKeys())},
  clear(s){return this.run(s,'readwrite',o=>o.clear())}
};

let S=null,NOTES={},CARDS={},INK={},SNIPS={},loaded=false,installEvt=null;
let route={v:'home'},ui={modTab:'lessons',file:{},zoom:1,cardFilter:'',importOpen:false,calMonth:null,calSel:null};
let renderLater=false;

function status(t,err){const s=$('status');s.textContent=t;s.classList.toggle('err',!!err)}
const timers={},pending={};
const KEYS=['struktur','notes','cards','ink','snips'];
const current=k=>JSON.parse(JSON.stringify(k==='struktur'?S:k==='notes'?NOTES:k==='ink'?INK:k==='snips'?SNIPS:CARDS));
function apply(k,d){if(k==='struktur'){S=migrate(d)}else if(k==='notes')NOTES=d||{};else if(k==='cards')CARDS=d||{};else if(k==='ink')INK=d||{};else if(k==='snips')SNIPS=d||{}}
function save(key,delay=400){
  Sync.markEdited(key);pending[key]=true;
  clearTimeout(timers[key]);status('Speichert …');
  timers[key]=setTimeout(async()=>{
    const data=current(key);
    try{await IDB.put('kv',key,data)}catch(e){status('Nicht gespeichert: Speicher voll?',true);pending[key]=false;return}
    pending[key]=false;
    if(!Sync.user){status('Gespeichert ✓');return}
    try{await Sync.push(key,data);status('Synchronisiert ✓')}catch(e){status('Offline: wird später abgeglichen')}
  },delay);
}
const saveS=d=>save('struktur',d),saveNote=()=>save('notes',800),saveCards=()=>save('cards',200),saveSnips=()=>save('snips',200);

/* ---------- Sync über Supabase (optional) ---------- */
const CFG=window.STUDIENBUCH_CONFIG||{};
const Sync={
  sb:null,user:null,edited:{},busy:false,last:null,err:'',
  async init(){
    try{this.edited=(await IDB.get('kv','edited'))||{}}catch(e){}
    let c={};try{c=(await IDB.get('kv','synccfg'))||{}}catch(e){}
    const url=c.url||CFG.SUPABASE_URL,key=c.key||CFG.SUPABASE_KEY;
    if(!url||!key||!window.supabase)return;
    try{this.sb=supabase.createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}})}catch(e){this.err='Sync-Adresse ungültig';return}
    try{const {data}=await this.sb.auth.getSession();this.user=data.session?.user||null}catch(e){}
    this.sb.auth.onAuthStateChange((ev,s)=>{const was=this.user;this.user=s?.user||null;if(this.user&&!was)setTimeout(()=>this.pull(),0);if(!this.user&&was)render()});
    if(this.user)this.pull();
    setInterval(()=>{if(document.visibilityState==='visible')this.pull()},60000);
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')this.pull()});
    window.addEventListener('online',()=>this.pull());
  },
  markEdited(k){this.edited[k]=Date.now();IDB.put('kv','edited',this.edited).catch(()=>{})},
  async push(k,data){if(!this.user)return;const {error}=await this.sb.from('studienbuch').upsert({user_id:this.user.id,key:k,data,updated:this.edited[k]||Date.now()});if(error)throw error;this.last=new Date()},
  async pull(){
    if(!this.user||this.busy)return;this.busy=true;
    try{
      const first=!(await IDB.get('kv','synced'));
      const {data,error}=await this.sb.from('studienbuch').select('key,data,updated');if(error)throw error;
      let changed=false;const have=new Set();
      for(const r of data){have.add(r.key);if(!KEYS.includes(r.key)||pending[r.key])continue;
        const mine=this.edited[r.key]||0;
        if(first||r.updated>mine){apply(r.key,r.data);this.edited[r.key]=r.updated;await IDB.put('kv',r.key,r.data);changed=true}
        else if(r.updated<mine)await this.push(r.key,current(r.key));
      }
      for(const k of KEYS)if(!have.has(k)){this.markEdited(k);await this.push(k,current(k))}
      await IDB.put('kv','edited',this.edited);await IDB.put('kv','synced',true);
      await this.uploadMissing();
      this.last=new Date();this.err='';status('Synchronisiert ✓');
      if(changed){for(const k in pdfCache)delete pdfCache[k];render()}else if(route.v==='set')render();
    }catch(e){this.err=e?.message||'Keine Verbindung';status('Sync gerade nicht möglich',true)}
    this.busy=false;
  },
  path(id){return this.user.id+'/'+id+'.pdf'},
  async uploadFile(id,blob){if(!this.user)return false;const {error}=await this.sb.storage.from('pdfs').upload(this.path(id),blob,{contentType:'application/pdf',upsert:true});return !error},
  async uploadMissing(){let any=false;for(const {m} of allMods())for(const f of [...(m.files||[]),...m.lessons.flatMap(l=>l.files)]){if(f.up)continue;const b=await IDB.get('files',f.id);if(b&&await this.uploadFile(f.id,b)){f.up=true;any=true}}if(any)saveS(0)},
  async download(id){if(!this.user)return null;const {data,error}=await this.sb.storage.from('pdfs').download(this.path(id));if(error||!data)return null;const b=new Blob([data],{type:'application/pdf'});await IDB.put('files',id,b);return b},
  remove(id){if(this.user)this.sb.storage.from('pdfs').remove([this.path(id)]).catch(()=>{})}
};
async function getFile(id){let b=null;try{b=await IDB.get('files',id)}catch(e){}return b||await Sync.download(id)}

/* ---------- structure helpers ---------- */
function migrate(x){x=x||newStructure();if(!x.programs){x.programs=x.semesters?.length?[{id:uid(),name:'Mein Studium',semesters:x.semesters}]:[];delete x.semesters}x.events||=[];if(x.mailUrl===undefined)x.mailUrl='';return x}
function allSems(){const r=[];S?.programs.forEach(p=>p.semesters.forEach(s=>r.push({p,s})));return r}
function findSem(id){return allSems().find(x=>x.s.id===id)}
function curSem(){return findSem(S.current)||allSems()[0]||null}
function allMods(){const r=[];allSems().forEach(({p,s})=>s.modules.forEach(m=>r.push({p,s,m})));return r}
function newProgram(name,n){return{id:uid(),name,semesters:Array.from({length:n},(_,i)=>({id:uid(),nr:i+1,modules:[]}))}}
function findMod(id){return allMods().find(x=>x.m.id===id)}
function findLes(id){for(const {p,s,m} of allMods()){const l=m.lessons.find(l=>l.id===id);if(l)return{p,s,m,l}}return null}
function modStats(m){let t=0,d=0;m.lessons.forEach(l=>l.todos.forEach(x=>{t++;if(x.done)d++}));return{t,d,c:(CARDS[m.id]||[]).length}}
function newLesson(n){return{id:uid(),title:'Lesson '+n,date:'',links:[],todos:[],files:[]}}
function newModule(title,i){return{id:uid(),title,color:COLORS[i%COLORS.length],lessons:[1,2,3,4,5,6].map(newLesson)}}
function newStructure(){return{current:'',mailUrl:'',events:[],programs:[]}}

/* all dated things: own events + lesson dates + to-do deadlines */
function calItems(){
  const out=[];(S.events||[]).forEach(e=>{const mm=e.mod&&findMod(e.mod);out.push({id:e.id,date:e.date,time:e.time||'',title:e.title,type:e.type,color:TYPES[e.type]||'#666',mod:mm?mm.m.title:'',ev:e})});
  allMods().forEach(({m})=>(m.info?.slots||[]).forEach(x=>out.push({date:x.date,time:x.time||'',title:m.title+(x.room?' · '+x.room:''),type:'Vorlesung',color:m.color,mod:m.title+(x.time?' · '+x.time+(x.end?'–'+x.end:''):''),modId:m.id})));
  allMods().forEach(({m})=>m.lessons.forEach((l,i)=>{
    if(l.date)out.push({date:l.date,time:l.time||'',title:'Lesson '+(i+1)+': '+l.title,type:'Vorlesung',color:m.color,mod:m.title,les:l.id});
    l.todos.forEach(t=>{if(t.due&&!t.done)out.push({date:t.due,time:'',title:t.text,type:'Frist',color:TYPES.Frist,mod:m.title+' · Lesson '+(i+1),les:l.id})});
  }));
  return out.sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
}

/* ---------- routing ---------- */
const HASH={cal:'#kalender',set:'#einstellungen',code:'#code'};
function go(v,id){route={v,id};let h='';if(HASH[v])h=HASH[v];else if(v!=='home')h='#'+v[0]+'-'+id;try{history.replaceState(null,'',location.pathname+location.search+h)}catch(e){}closeSide();go.jumped=true;render();$('main').scrollTop=0}
function readHash(){const h=location.hash||'';if(h==='#kalender')return{v:'cal'};if(h==='#einstellungen')return{v:'set'};if(h==='#code')return{v:'code'};const m=/^#([lmk])-([a-z0-9]+)$/.exec(h);if(!m)return{v:'home'};return{v:m[1]==='l'?'lesson':'module',id:m[2],k:m[1]==='k'}}

/* ---------- sidebar ---------- */
function renderSide(){
  const side=$('side');if(!S){side.innerHTML='<div class="brand"><span class="rings"><i></i><i></i><i></i></span>Studienbuch</div>';return}
  const curM=route.v==='module'?route.id:route.v==='lesson'?findLes(route.id)?.m.id:null;
  side.innerHTML=`<div class="brand" data-go="home"><span class="rings"><i></i><i></i><i></i></span>Studienbuch</div>
  <div class="sem"><button class="semBtn" data-go="cal"><span>📅 Uni-Kalender</span><small>${calItems().filter(x=>x.date>=today()&&x.type!=='Vorlesung').length||''}</small></button><button class="semBtn ${route.v==='code'?'on':''}" data-go="code"><span>💻 Code-Sammlung</span><small>${snipCount()||''}</small></button></div>`+
  S.programs.map(p=>`<div class="progHead">${esc(p.name)}</div>`+p.semesters.map(s=>{const open=s.id===S.current||s.modules.some(m=>m.id===curM)||ui['open_'+s.id];
    return `<div class="sem"><button class="semBtn" data-sem="${s.id}"><span>${s.nr}. Semester ${s.id===S.current?'<span class="cur">aktuell</span>':''}</span><small>${s.modules.length?s.modules.length+' Module':''} ${open?'▾':'▸'}</small></button>
    ${open?`<div class="mods">${s.modules.map(m=>`<button class="modLink ${m.id===curM?'on':''}" data-mod="${m.id}"><span class="tab" style="background:${esc(m.color)}"></span>${esc(m.title)}</button>
      ${m.id===curM?m.lessons.map((l,i)=>`<button class="lesLink ${route.id===l.id?'on':''}" data-les="${l.id}">${i+1}. ${esc(l.title)}</button>`).join(''):''}`).join('')}
      <button class="addMod" data-addmod="${s.id}">+ Modul</button></div>`:''}</div>`}).join('')+`<button class="addMod" style="margin:2px 0 8px 18px;align-self:flex-start" data-addsem="${p.id}">+ Semester</button>`).join('')+
  `<div class="sem"><button class="addMod" style="margin:6px 8px" data-go="set">+ Studiengang</button></div>`+
  `<div class="sideFoot"><button id="learnAll">Alles lernen (Karteikasten)</button>${safeUrl(S.mailUrl)?`<a href="${esc(safeUrl(S.mailUrl))}" target="_blank" rel="noopener" style="background:#ffffff18;color:#fff;border-radius:8px;padding:9px 10px;text-decoration:none">✉ ${esc(S.mailName||'Uni-Postfach')} öffnen</a>`:''}
  ${installEvt?'<button id="instBtn">Als App installieren</button>':''}<button data-go="set">Einstellungen &amp; Sync</button><span style="padding:2px 2px 0">${Sync.user?'Sync an: '+esc(Sync.user.email):Sync.sb?'Sync: nicht angemeldet':'Daten nur auf diesem Gerät'}</span></div>`;
  if($('instBtn'))$('instBtn').onclick=async()=>{installEvt.prompt();try{await installEvt.userChoice}catch(e){}installEvt=null;renderSide()};
}

/* ---------- views ---------- */
function render(){
  if(isTyping()){renderLater=true;return}
  renderLater=false;renderSide();
  const v=$('view');const mainEl=$('main'),y=mainEl.scrollTop;keepPane=$('pdfPane');if(keepPane){const pg=keepPane.querySelector('.pages');keepPane._st=pg?pg.scrollTop:0;keepPane._sl=pg?pg.scrollLeft:0}
  requestAnimationFrame(()=>{if(Math.abs(mainEl.scrollTop-y)>2&&!go.jumped)mainEl.scrollTop=y;go.jumped=false});
  if(!loaded){v.innerHTML='<p class="muted">Dein Studienbuch wird geladen …</p>';return}
  if(route.v==='cal')return viewCal(v);
  if(route.v==='set')return viewSet(v);
  if(route.v==='code')return viewCode(v);
  if(route.v==='lesson'&&findLes(route.id))return viewLesson(v);
  if(route.v==='module'&&findMod(route.id))return viewModule(v);
  viewHome(v);
}
function isTyping(){const a=document.activeElement;return a&&(a.tagName==='TEXTAREA'||(a.tagName==='INPUT'&&/text|url|date|time/.test(a.type)))&&$('view').contains(a)}
function crumbs(parts){$('crumbs').innerHTML=parts.map(p=>p.go?`<button data-go="${p.go}" data-id="${p.id||''}">${esc(p.t)}</button>`:esc(p.t)).join(' / ')}
function agendaRow(x){return `<div class="ag"><div class="when">${parseD(x.date).getDate()}<small>${MONTHS[parseD(x.date).getMonth()].slice(0,3)}</small></div>
  <div style="min-width:0">${x.les?`<button class="x" style="padding:0;color:var(--ink);font-weight:600;text-align:left" data-les="${x.les}">${esc(x.title)}</button>`:x.modId?`<button class="x" style="padding:0;color:var(--ink);font-weight:600;text-align:left" data-mod="${x.modId}">${esc(x.title)}</button>`:`<b style="font-weight:600;overflow-wrap:anywhere">${esc(x.title)}</b>`}<br><small class="muted">${esc(fmtShort(x.date))}${x.time?' · '+esc(x.time):''}${x.mod?' · '+esc(x.mod):''}</small></div>
  <span class="row" style="flex-wrap:nowrap;gap:4px"><span class="typ" style="background:${esc(x.color)}">${esc(x.type)}</span>${x.ev?`<button class="x" data-delev="${x.id}" aria-label="Termin löschen">✕</button>`:''}</span></div>`}

function viewHome(v){
  crumbs([{t:'Übersicht'}]);
  const cs=curSem();if(!cs)return viewStart(v);const sem=cs.s,prog=cs.p;
  const open=[];sem.modules.forEach(m=>m.lessons.forEach((l,i)=>l.todos.forEach(t=>{if(!t.done)open.push({m,l,i,t})})));
  open.sort((a,b)=>(a.t.due||'9999').localeCompare(b.t.due||'9999'));
  const cards=sem.modules.flatMap(m=>CARDS[m.id]||[]);const weak=cards.filter(c=>(c.box||1)<=2).length;
  const lim=ymd(new Date(Date.now()+14*864e5));const soon=calItems().filter(x=>x.date>=today()&&x.date<=lim&&(!x.modId||x.date===today()));
  v.innerHTML=`<div class="row" style="justify-content:space-between;align-items:flex-end;gap:14px"><div><p class="muted" style="margin:0 0 4px">${esc(prog.name)}</p><h1>${sem.nr}. Semester</h1></div>
  <div class="row"><label class="muted" for="curSel" style="font-size:13px">Aktuelles Semester</label><select id="curSel" style="width:auto">${S.programs.map(p=>`<optgroup label="${esc(p.name)}">${p.semesters.map(s=>`<option value="${s.id}" ${s.id===sem.id?'selected':''}>${s.nr}. Semester</option>`).join('')}</optgroup>`).join('')}</select></div></div>
  <div class="sec"><div class="grid">${sem.modules.map(m=>{const st=modStats(m);const p=st.t?Math.round(st.d/st.t*100):0;
    return `<button class="modCard" data-mod="${m.id}"><span class="band" style="background:${esc(m.color)}"></span><span class="in"><h2>${esc(m.title)}</h2>
    <span class="muted" style="font-size:14px">${m.lessons.length} Lessons · ${st.c} Karteikarten</span>
    <span class="bar"><i style="width:${p}%;background:${esc(m.color)}"></i></span><span class="muted" style="font-size:13px">To-dos: ${st.d} von ${st.t} erledigt</span></span></button>`}).join('')}
    <button class="modCard" data-addmod="${sem.id}" style="justify-content:center;align-items:center;border-style:dashed;min-height:150px;color:var(--mute)"><span class="in" style="align-items:center"><h2>+ Modul</h2><span>zum ${sem.nr}. Semester</span></span></button></div></div>
  <div class="lesson sec" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)">
   <div class="panel"><div class="row" style="justify-content:space-between;margin-bottom:8px"><h2>Demnächst</h2><button class="btn ghost small" data-go="cal">Kalender</button></div><div class="agenda">${soon.slice(0,6).map(agendaRow).join('')||'<p class="muted">Nichts in den nächsten 14 Tagen. Fristen und Prüfungen trägst du im Uni-Kalender ein.</p>'}</div></div>
   <div class="panel"><h2 style="margin-bottom:8px">Offene To-dos</h2>${open.length?open.slice(0,30).map(o=>`<label class="todo"><input type="checkbox" data-todo="${o.l.id}|${o.t.id}"><span>${esc(o.t.text)}${o.t.due?` <b style="color:${o.t.due<today()?'var(--bad)':'var(--mute)'};font-size:13px;font-weight:600">bis ${esc(fmtDate(o.t.due))}</b>`:''}<br><small class="muted"><button class="x" style="padding:0;color:var(--mute)" data-les="${o.l.id}">${esc(o.m.title)} · Lesson ${o.i+1}</button></small></span></label>`).join(''):'<p class="muted">Alles erledigt. Neue To-dos legst du in einer Lesson an.</p>'}</div>
  </div>
  <div class="panel sec"><div class="lesson" style="grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);align-items:center"><div><h2>Karteikasten</h2><p class="muted" style="margin:6px 0 14px">${cards.length} Karten in diesem Semester, ${weak} davon noch wackelig (Fach 1 und 2).</p><div class="row"><button class="btn" data-learn="sem:${sem.id}" ${cards.length?'':'disabled'}>Semester lernen</button><button class="btn ghost" data-learn="semweak:${sem.id}" ${weak?'':'disabled'}>Nur wackelige</button></div></div><div>${boxChart(cards)}</div></div></div>`;
  $('curSel').onchange=e=>{S.current=e.target.value;saveS(0);render()};
}
function viewStart(v){
  v.innerHTML=`<div style="max-width:620px;margin:4vh auto 0"><h1>Willkommen in deinem Studienbuch</h1><p class="muted" style="font-size:16px">Leg deinen Studiengang an. Danach fügst du in jedem Semester deine Module hinzu, jedes bekommt automatisch Lessons mit Platz für Folien, Notizen, To-dos, Links und Karteikarten.</p>
  <form id="progForm" class="panel" style="display:grid;gap:10px;margin-top:18px">${progFields()}<button class="btn" style="justify-self:start">Studiengang anlegen</button></form></div>`;
  bindProgForm();
}
function progFields(){return `<label>Name des Studiengangs<input type="text" id="pgName" placeholder="z. B. Wirtschaftsinformatik (Bachelor)" required></label>
  <div class="row" style="flex-wrap:nowrap"><label style="flex:1">Anzahl Semester<select id="pgN">${Array.from({length:12},(_,i)=>`<option ${i===5?'selected':''}>${i+1}</option>`).join('')}</select></label><label style="flex:1">Aktuell im<select id="pgCur">${Array.from({length:12},(_,i)=>`<option value="${i+1}">${i+1}. Semester</option>`).join('')}</select></label></div>`}
function bindProgForm(){$('progForm').onsubmit=e=>{e.preventDefault();const name=$('pgName').value.trim();if(!name)return;const n=+$('pgN').value;const p=newProgram(name,n);S.programs.push(p);S.current=p.semesters[Math.min(n,+$('pgCur').value)-1].id;document.activeElement.blur();saveS(0);go('home')}}
function boxChart(cards){const n=[0,0,0,0,0];cards.forEach(c=>n[Math.min(5,Math.max(1,c.box||1))-1]++);const mx=Math.max(1,...n);
  return `<div class="boxes">${n.map((x,i)=>`<div class="boxCol"><div class="stack" style="height:${Math.max(6,x/mx*100)}%;background:${BOX[i]}">${x||''}</div><small>Fach ${i+1}</small></div>`).join('')}</div><p class="muted" style="font-size:12px;margin:6px 0 0">Gewusst schiebt eine Karte ein Fach weiter, nicht gewusst zurück in Fach 1.</p>`}

/* ---------- calendar ---------- */
function viewCal(v){
  crumbs([{t:'Übersicht',go:'home'},{t:'Uni-Kalender'}]);
  const t=today();ui.calSel||=t;if(!ui.calMonth){const d=new Date();ui.calMonth=new Date(d.getFullYear(),d.getMonth(),1)}
  const M=ui.calMonth,items=calItems(),by={};items.forEach(x=>(by[x.date]||=[]).push(x));
  const start=new Date(M);start.setDate(1-((M.getDay()+6)%7));
  let cells='';for(let i=0;i<42;i++){const d=new Date(start);d.setDate(start.getDate()+i);const k=ymd(d);const its=by[k]||[];
    if(i>=35&&d.getMonth()!==M.getMonth())break;
    cells+=`<button class="day ${d.getMonth()!==M.getMonth()?'out':''} ${k===t?'today':''} ${k===ui.calSel?'sel':''}" data-day="${k}"><span class="dn">${d.getDate()}</span>${its.slice(0,3).map(x=>`<span class="ev" style="background:${esc(x.color)}">${esc(x.title)}</span>`).join('')}${its.length>3?`<span class="muted" style="font-size:11px">+${its.length-3}</span>`:''}<span class="dots">${its.map(x=>`<i style="background:${esc(x.color)}"></i>`).join('')}</span></button>`}
  const sel=by[ui.calSel]||[];const up=items.filter(x=>x.date>=t&&x.type!=='Vorlesung').slice(0,12);
  const mods=allMods();
  v.innerHTML=`<div class="row" style="justify-content:space-between;gap:12px;margin-bottom:14px"><h1>Uni-Kalender</h1><div class="row"><button class="btn ghost small" id="cPrev" aria-label="Voriger Monat">‹</button><b style="font-family:Outfit;font-size:18px;min-width:150px;text-align:center">${MONTHS[M.getMonth()]} ${M.getFullYear()}</b><button class="btn ghost small" id="cNext" aria-label="Nächster Monat">›</button><button class="btn ghost small" id="cToday">Heute</button></div></div>
  <div class="lesson" style="grid-template-columns:minmax(0,1.6fr) minmax(280px,1fr)">
   <div><div class="cal">${WD.map(w=>`<div class="dh">${w}</div>`).join('')}${cells}</div>
    <div class="row" style="margin-top:10px;gap:14px;font-size:13px">${Object.entries(TYPES).map(([k,c])=>`<span class="row" style="gap:5px"><i style="width:10px;height:10px;border-radius:3px;background:${c};display:inline-block"></i>${k}</span>`).join('')}<span class="muted">Vorlesungen erscheinen in der Modulfarbe</span></div></div>
   <div class="side2">
    <div class="panel"><h2 style="margin-bottom:8px">${esc(fmtShort(ui.calSel))}</h2><div class="agenda">${sel.map(agendaRow).join('')||'<p class="muted" style="margin:0">Nichts eingetragen.</p>'}</div>
     <form id="evForm" style="display:grid;gap:6px;margin-top:12px"><input type="text" id="evT" placeholder="z. B. Abgabe Projektplan" required>
      <div class="row" style="flex-wrap:nowrap"><input type="date" id="evD" value="${esc(ui.calSel)}" required><input type="time" id="evH" style="width:auto" aria-label="Uhrzeit"></div>
      <div class="row" style="flex-wrap:nowrap"><select id="evY">${Object.keys(TYPES).map(k=>`<option>${k}</option>`).join('')}</select><select id="evM"><option value="">Kein Modul</option>${mods.map(({s,m})=>`<option value="${m.id}">${esc(m.title)} (${s.nr}. Sem.)</option>`).join('')}</select></div>
      <button class="btn small" style="justify-self:start">Eintragen</button></form></div>
    <div class="panel"><h2 style="margin-bottom:8px">Nächste Fristen &amp; Prüfungen</h2><div class="agenda">${up.map(agendaRow).join('')||'<p class="muted" style="margin:0">Keine offenen Fristen.</p>'}</div></div>
   </div></div>`;
  $('cPrev').onclick=()=>{ui.calMonth=new Date(M.getFullYear(),M.getMonth()-1,1);render()};
  $('cNext').onclick=()=>{ui.calMonth=new Date(M.getFullYear(),M.getMonth()+1,1);render()};
  $('cToday').onclick=()=>{ui.calMonth=null;ui.calSel=t;render()};
  $('evForm').onsubmit=e=>{e.preventDefault();const ti=$('evT').value.trim(),d=$('evD').value;if(!ti||!d)return;(S.events||=[]).push({id:uid(),title:ti,date:d,time:$('evH').value,type:$('evY').value,mod:$('evM').value});ui.calSel=d;const dd=parseD(d);ui.calMonth=new Date(dd.getFullYear(),dd.getMonth(),1);document.activeElement.blur();saveS(0);render()};
}

/* ---------- settings ---------- */
function viewSet(v){
  crumbs([{t:'Übersicht',go:'home'},{t:'Einstellungen & Sync'}]);
  v.innerHTML=`<h1 style="margin-bottom:18px">Einstellungen &amp; Sync</h1>
  <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr));align-items:start">
   <div class="panel"><h2>Studiengänge</h2>${S.programs.map(p=>`<div style="border-bottom:1px solid var(--line);padding:10px 0;display:grid;gap:6px"><input type="text" data-pgname="${p.id}" value="${esc(p.name)}" aria-label="Name des Studiengangs">
     <div class="row"><span class="muted" style="font-size:14px">${p.semesters.length} Semester</span><button class="btn ghost small" data-addsem="${p.id}">+ Semester</button><button class="btn ghost small" data-rmsem="${p.id}" ${p.semesters.length>1?'':'disabled'}>Letztes entfernen</button><button class="btn ghost small" data-rmprog="${p.id}">Studiengang löschen</button></div></div>`).join('')||'<p class="muted">Noch keiner angelegt.</p>'}
     <details style="margin-top:10px" ${S.programs.length?'':'open'}><summary style="cursor:pointer;font-weight:600">+ Neuer Studiengang</summary><form id="progForm" style="display:grid;gap:8px;margin-top:8px">${progFields()}<button class="btn small" style="justify-self:start">Anlegen</button></form></details></div>
   ${syncPanel()}
   <div class="panel"><h2>Backup</h2><p class="muted">Sichere dein Studienbuch ab und zu als Datei, z. B. in OneDrive oder iCloud. Damit kannst du alles wiederherstellen, auch ohne Sync.</p>
    <div class="row"><button class="btn" id="expBtn">Backup herunterladen</button><button class="btn ghost" id="impBtn2">Backup einspielen</button></div><p class="muted" id="bkMsg" style="font-size:13px"></p></div>
   <div class="panel"><h2>Uni-Postfach</h2><p class="muted">Trag die Webadresse deines Uni-Portals oder Postfachs ein. Dann erscheint links ein Knopf, der es direkt öffnet.</p><div style="display:grid;gap:6px"><input type="text" id="mailName" placeholder="Name auf dem Knopf, z. B. Uni-Mail" value="${esc(S.mailName||'')}"><input type="text" inputmode="url" autocapitalize="off" id="mailIn" placeholder="https://…" value="${esc(S.mailUrl||'')}"></div></div>
   <div class="panel"><h2>Als App installieren</h2><p style="margin:0 0 8px"><b>Laptop (Edge oder Chrome):</b> rechts in der Adressleiste auf das Symbol „App installieren“ klicken. Danach startet das Studienbuch wie ein Programm aus dem Startmenü.</p><p style="margin:0 0 8px"><b>iPhone/iPad:</b> in Safari auf Teilen ⇧ und „Zum Home-Bildschirm“.</p><p style="margin:0"><b>Android:</b> Chrome-Menü ⋮ und „App installieren“.</p></div>
   <div class="panel"><h2>Speicher &amp; Version</h2><p class="muted" id="storeInfo">Wird berechnet …</p><p class="muted" style="font-size:13px">Version ${VERSION}</p><button class="btn ghost small" id="updCheck">Nach Updates suchen</button> <span class="muted" id="updMsg" style="font-size:13px"></span></div>
  </div>`;
  $('mailIn').onchange=e=>{S.mailUrl=safeUrl(e.target.value);saveS(0);renderSide()};
  $('mailName').onchange=e=>{S.mailName=e.target.value.trim();saveS(0);renderSide()};
  bindProgForm();
  v.querySelectorAll('[data-pgname]').forEach(i=>i.onchange=()=>{const pr=S.programs.find(x=>x.id===i.dataset.pgname);if(pr&&i.value.trim()){pr.name=i.value.trim();saveS(0)}});
  v.querySelectorAll('[data-rmsem]').forEach(b=>{const pr=S.programs.find(x=>x.id===b.dataset.rmsem);const last=pr.semesters[pr.semesters.length-1];
    const go2=()=>{pr.semesters.pop();if(S.current===last.id)S.current=pr.semesters[pr.semesters.length-1].id;saveS(0);render()};
    if(last.modules.length)arm(b,`Mit ${last.modules.length} Modulen löschen?`,go2);else b.onclick=go2});
  v.querySelectorAll('[data-rmprog]').forEach(b=>arm(b,'Wirklich alles löschen?',()=>{const pr=S.programs.find(x=>x.id===b.dataset.rmprog);pr.semesters.forEach(se=>se.modules.forEach(m=>{delete CARDS[m.id];delete SNIPS[m.id];m.lessons.forEach(l=>{delete NOTES[l.id];l.files.forEach(f=>{IDB.del('files',f.id).catch(()=>{});Sync.remove(f.id)})})}));S.programs=S.programs.filter(x=>x!==pr);if(!findSem(S.current))S.current=allSems()[0]?.s.id||'';saveS(0);saveCards();saveNote();saveSnips();render()}));
  bindSync();
  $('updCheck').onclick=async()=>{$('updMsg').textContent='Prüft …';await checkUpdate();$('updMsg').textContent=$('updBar')?'Neue Version gefunden, siehe unten.':'Du hast die neueste Version.'};
  $('expBtn').onclick=exportBackup;$('impBtn2').onclick=()=>$('backupPick').click();
  (async()=>{try{const e=await navigator.storage.estimate();const p=await navigator.storage.persisted?.();$('storeInfo').textContent=`Belegt: ${(e.usage/1048576).toFixed(1)} MB. ${p?'Der Browser löscht die Daten nicht automatisch.':'Tipp: App installieren, dann behält der Browser die Daten sicher.'}`}catch(x){$('storeInfo').textContent='Keine Angabe möglich.'}})();
}
function syncPanel(){
  if(!Sync.sb)return `<div class="panel"><h2>Sync zwischen Geräten</h2><p class="muted">Noch nicht eingerichtet. Trag hier die Projekt-Adresse und den „anon public“-Schlüssel aus Supabase ein (Project Settings → API).</p>
    <form id="cfgForm" style="display:grid;gap:6px"><input type="text" inputmode="url" id="cfgUrl" placeholder="https://xxxx.supabase.co" autocapitalize="off"><input type="text" id="cfgKey" placeholder="anon public key" autocapitalize="off"><button class="btn small" style="justify-self:start">Speichern und neu laden</button></form>${Sync.err?`<p class="muted" style="color:var(--bad)">${esc(Sync.err)}</p>`:''}</div>`;
  if(!Sync.user)return `<div class="panel"><h2>Sync zwischen Geräten</h2><p class="muted">Melde dich an, dann sind Laptop, Handy und Tablet gleich. Beim ersten Anmelden auf einem neuen Gerät wird der Stand aus dem Sync übernommen.</p>
    <form id="loginForm" style="display:grid;gap:6px"><input type="text" inputmode="email" autocomplete="username" id="lgMail" placeholder="E-Mail" autocapitalize="off"><input type="password" autocomplete="current-password" id="lgPw" placeholder="Passwort (mind. 6 Zeichen)" style="background:var(--card);border:1px solid var(--line);border-radius:9px;padding:9px 11px;font-size:16px;width:100%">
    <div class="row"><button class="btn small">Anmelden</button><button class="btn ghost small" type="button" id="lgNew">Konto erstellen</button></div></form><p class="muted" id="lgMsg" style="font-size:13px"></p></div>`;
  return `<div class="panel"><h2>Sync zwischen Geräten</h2><p style="margin:0 0 6px">Angemeldet als <b>${esc(Sync.user.email)}</b></p><p class="muted" style="margin:0 0 10px">${Sync.last?'Zuletzt abgeglichen: '+Sync.last.toLocaleTimeString('de-AT',{hour:'2-digit',minute:'2-digit'}):'Noch nicht abgeglichen'}${Sync.err?' · '+esc(Sync.err):''}</p>
    <div class="row"><button class="btn small" id="syncNow">Jetzt abgleichen</button><button class="btn ghost small" id="logout">Abmelden</button></div></div>`;
}
function bindSync(){
  if($('cfgForm'))$('cfgForm').onsubmit=async e=>{e.preventDefault();const url=safeUrl($('cfgUrl').value),key=$('cfgKey').value.trim();if(!url||!key)return;await IDB.put('kv','synccfg',{url,key});location.reload()};
  if($('loginForm')){const msg=t=>$('lgMsg').textContent=t;
    $('loginForm').onsubmit=async e=>{e.preventDefault();msg('Meldet an …');const {error}=await Sync.sb.auth.signInWithPassword({email:$('lgMail').value.trim(),password:$('lgPw').value});if(error){msg(/confirm/i.test(error.message)?'Bitte bestätige zuerst die E-Mail von Supabase.':'Anmelden hat nicht geklappt: E-Mail oder Passwort falsch.');return}document.activeElement.blur();msg('');}
    $('lgNew').onclick=async()=>{msg('Erstellt Konto …');const {data,error}=await Sync.sb.auth.signUp({email:$('lgMail').value.trim(),password:$('lgPw').value,options:{emailRedirectTo:location.origin+location.pathname}});if(error){msg('Konto erstellen ging nicht: '+error.message);return}msg(data.session?'Konto erstellt, du bist angemeldet.':'Konto erstellt. Bestätige die E-Mail von Supabase und melde dich dann hier an.')}}
  if($('syncNow'))$('syncNow').onclick=async()=>{await Sync.pull();render()};
  if($('logout'))arm($('logout'),'Wirklich abmelden?',async()=>{await Sync.sb.auth.signOut();Sync.user=null;render()});
}
async function exportBackup(){
  status('Backup wird erstellt …');
  const files={};for(const k of await IDB.keys('files')){const f=await IDB.get('files',k);files[k]=await new Promise(r=>{const fr=new FileReader();fr.onload=()=>r(fr.result);fr.readAsDataURL(f)})}
  const blob=new Blob([JSON.stringify({app:'studienbuch',version:1,saved:new Date().toISOString(),S,NOTES,CARDS,INK,SNIPS,files})],{type:'application/json'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='studienbuch-backup-'+today()+'.json';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),5000);status('Backup erstellt ✓');
}
$('backupPick').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;const msg=$('bkMsg');
  try{const d=JSON.parse(await f.text());if(d.app!=='studienbuch'||!d.S)throw 0;
    if(msg){msg.innerHTML='Das ersetzt alles auf diesem Gerät. <button class="btn bad small" id="impGo">Ja, einspielen</button>';$('impGo').onclick=async()=>{status('Spielt ein …');S=d.S;NOTES=d.NOTES||{};CARDS=d.CARDS||{};INK=d.INK||{};SNIPS=d.SNIPS||{};
      await IDB.clear('files');for(const [k,u] of Object.entries(d.files||{})){await IDB.put('files',k,await (await fetch(u)).blob())}
      allMods().forEach(({m})=>m.lessons.forEach(l=>l.files.forEach(f=>f.up=false)));save('struktur',0);save('notes',0);save('cards',0);save('ink',0);save('snips',0);for(const k in pdfCache)delete pdfCache[k];if(Sync.user)setTimeout(()=>Sync.uploadMissing(),1500);status('Backup eingespielt ✓');go('home')}}
  }catch(x){if(msg)msg.textContent='Das ist keine gültige Studienbuch-Sicherung.'}};

/* ---------- module ---------- */
function viewModule(v){
  const {p,s,m}=findMod(route.id);if(route.k){ui.modTab='cards';route.k=false}
  crumbs([{t:'Übersicht',go:'home'},{t:p.name+', '+s.nr+'. Semester'},{t:m.title}]);
  v.innerHTML=`<div class="row" style="justify-content:space-between;gap:12px"><div class="row" style="gap:14px;flex-wrap:nowrap"><span class="tab" style="background:${esc(m.color)};width:14px;height:44px"></span><h1 id="modTitle">${esc(m.title)}</h1></div>
   <div class="row"><button class="btn ghost small" id="renMod">Umbenennen</button><button class="btn ghost small" id="colMod">Farbe</button><button class="btn ghost small" id="delMod">Modul löschen</button></div></div>
   <div class="tabs"><button data-mtab="info" class="${ui.modTab==='info'?'on':''}">Info</button><button data-mtab="lessons" class="${ui.modTab==='lessons'?'on':''}">Lessons</button><button data-mtab="cards" class="${ui.modTab==='cards'?'on':''}">Karteikasten (${(CARDS[m.id]||[]).length})</button><button data-mtab="code" class="${ui.modTab==='code'?'on':''}">Code-Snippets (${(SNIPS[m.id]||[]).length})</button></div><div id="modBody"></div>`;
  $('renMod').onclick=()=>{const h=$('modTitle');h.outerHTML=`<input type="text" id="modTitleIn" value="${esc(m.title)}" style="font-size:22px;max-width:520px">`;const i=$('modTitleIn');i.focus();i.select();let d=false;const done=()=>{if(d)return;d=true;const t=i.value.trim();if(t){m.title=t;saveS(0)}i.blur();render()};i.onkeydown=e=>{if(e.key==='Enter')done()};i.onblur=done};
  $('colMod').onclick=()=>{m.color=COLORS[(COLORS.indexOf(m.color)+1)%COLORS.length];saveS();render()};
  arm($('delMod'),'Wirklich löschen?',()=>{s.modules=s.modules.filter(x=>x!==m);saveS(0);go('home')});
  const b=$('modBody');
  if(ui.modTab==='cards')return cardsView(b,m);
  if(ui.modTab==='info')return infoView(b,m);
  if(ui.modTab==='code')return codeView(b,m);
  b.innerHTML=`<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(280px,1fr))">${m.lessons.map((l,i)=>{const d=l.todos.filter(t=>t.done).length;
    return `<div class="les" role="button" tabindex="0" data-les="${l.id}"><span class="num" style="background:${esc(m.color)}">${i+1}</span><span style="display:flex;flex-direction:column;gap:4px;flex:1"><h3>${esc(l.title)}</h3>
    <span class="muted" style="font-size:13px">${l.date?esc(fmtDate(l.date))+' · ':''}${l.files.length} PDF · ${l.links.length} Links</span>
    <span style="font-size:13px;color:${l.todos.length&&d===l.todos.length?'var(--ok)':'var(--mute)'}">${l.todos.length?`To-dos ${d}/${l.todos.length}`:'Keine To-dos'}${NOTES[l.id]?' · Notizen':''}</span></span><button class="x" data-delles="${l.id}" aria-label="Lesson löschen" title="Lesson löschen">✕</button></div>`}).join('')}
    <button class="les" id="addLes" style="border-style:dashed;justify-content:center;align-items:center;color:var(--mute)"><h3>+ Lesson</h3></button></div>`;
  $('addLes').onclick=()=>{m.lessons.push(newLesson(m.lessons.length+1));saveS(0);render()};
}

/* ---------- module info ---------- */
const INFO=[['lecturer','Lehrende','z. B. Prof. Muster'],['ects','ECTS',''],['exam','Prüfungsform','z. B. Klausur 60 min + Projektarbeit'],['lms','Kursseite (Link)','https://…']];
function infoView(b,m){
  const i=(m.info||={});
  if(!i.goalList){i.goalList=String(i.goals||'').split(/\n/).map(t=>t.replace(/^\s*[-•*]\s*/,'').trim()).filter(Boolean).map(t=>({id:uid(),text:t,done:false}))}
  i.slots||=[];
  const lms=safeUrl(i.lms);const t0=today();
  const slots=[...i.slots].sort((x,y)=>(x.date+x.time).localeCompare(y.date+y.time));const up=slots.filter(x=>x.date>=t0),past=slots.length-up.length;
  b.innerHTML=`<div class="lesson" style="grid-template-columns:minmax(0,1.1fr) minmax(0,1fr)">
   <div class="side2"><div class="panel" style="border-top:6px solid ${esc(m.color)}"><h2>Ziele des Moduls</h2><p class="muted" style="margin:4px 0 8px;font-size:14px">Was du nach dem Modul können sollst. Abhaken, sobald du es kannst.</p>
    <div>${i.goalList.map(g=>`<div class="todo ${g.done?'done':''}"><input type="checkbox" data-goal="${g.id}" ${g.done?'checked':''} aria-label="erreicht"><span>${esc(g.text)}</span><button class="x" data-delgoal="${g.id}" aria-label="Ziel löschen">✕</button></div>`).join('')||'<p class="muted" style="margin:4px 0">Noch keine Ziele eingetragen.</p>'}</div>
    <form id="goalForm" class="row" style="flex-wrap:nowrap;margin-top:8px"><input type="text" id="goalIn" placeholder="z. B. Projektpläne mit Meilensteinen erstellen"><button class="btn small">Hinzufügen</button></form></div>
    <div class="panel"><h2>Termine &amp; Raum</h2><p class="muted" style="margin:4px 0 10px;font-size:14px">Erscheinen automatisch im Uni-Kalender.</p>
     <div class="agenda">${(ui.allSlots?up:up.slice(0,4)).map(x=>ui.editSlot===x.id?`<form class="panel" id="slEdit" style="display:grid;gap:8px;padding:12px">
      <div class="row" style="flex-wrap:nowrap"><label style="flex:1">Datum<input type="date" id="seD" value="${esc(x.date)}"></label><label>Von<input type="time" id="seT" value="${esc(x.time||'')}"></label><label>Bis<input type="time" id="seE" value="${esc(x.end||'')}"></label></div>
      <label>Raum<input type="text" id="seR" value="${esc(x.room||'')}"></label>
      <div class="row"><button class="btn small" data-scope="one">Nur diesen speichern</button><button class="btn ghost small" type="button" id="seAll">Diesen und alle folgenden</button><button class="btn ghost small" type="button" id="seCancel">Abbrechen</button></div></form>`
     :`<div class="ag"><div class="when">${parseD(x.date).getDate()}<small>${MONTHS[parseD(x.date).getMonth()].slice(0,3)}</small></div><div><b style="font-weight:600">${esc(fmtShort(x.date))}${x.time?', '+esc(x.time)+(x.end?'–'+esc(x.end):''):''}</b><br><small class="muted">${esc(x.room||'')}</small></div><span class="row" style="flex-wrap:nowrap;gap:2px"><button class="x" data-editslot="${x.id}" aria-label="Termin ändern" title="Ändern">✎</button><button class="x" data-delslot="${x.id}" aria-label="Termin löschen">✕</button></span></div>`).join('')||'<p class="muted" style="margin:0">Keine kommenden Termine.</p>'}</div>
     ${up.length>4?`<button class="btn ghost small" id="slMore" style="margin-top:8px">${ui.allSlots?'Weniger anzeigen':'Alle '+up.length+' Termine anzeigen'}</button>`:''}${up.length?` <button class="btn ghost small" id="slClear" style="margin-top:8px">Alle kommenden löschen</button>`:''}${past?`<p class="muted" style="font-size:13px;margin:6px 0 0">${past} vergangene Termine</p>`:''}
     <form id="slotForm" style="display:grid;gap:8px;margin-top:12px;border-top:1px solid var(--line);padding-top:12px">
      <div class="row" style="flex-wrap:nowrap"><label style="flex:1">Erster Termin<input type="date" id="slD" required></label><label>Von<input type="time" id="slT"></label><label>Bis<input type="time" id="slE"></label></div>
      <div class="row" style="flex-wrap:nowrap"><label style="flex:1">Raum<input type="text" id="slR" placeholder="z. B. Raum 2.14"></label><label style="flex:1">Wiederholen<select id="slRep"><option value="0">Einmalig</option><option value="7" selected>Jede Woche</option><option value="14">Alle 2 Wochen</option></select></label></div>
      <label id="slUntilL">Bis einschließlich<input type="date" id="slU"></label>
      <button class="btn small" style="justify-self:start">Termine eintragen</button><span class="muted" id="slMsg" style="font-size:13px"></span></form></div></div>
   <div class="side2"><div class="panel"><h2 style="margin-bottom:10px">Organisatorisches</h2><div style="display:grid;gap:10px">${INFO.map(([k,l,ph])=>`<label>${l}<input type="text" data-info="${k}" value="${esc(i[k]||'')}" placeholder="${esc(ph)}" ${k==='lms'?'inputmode="url" autocapitalize="off"':''}></label>`).join('')}
     <label>Benotung<textarea data-info="grading" rows="5" placeholder="z. B. 60 % Klausur, 40 % Projekt; Notenschlüssel …">${esc(i.grading||'')}</textarea></label></div>
    ${lms?`<a class="btn ghost small" style="display:inline-block;margin-top:12px;text-decoration:none" href="${esc(lms)}" target="_blank" rel="noopener">Kursseite öffnen</a>`:''}</div>
    <div class="panel"><h2>Notizen zur Organisation</h2><textarea id="infNotes" rows="6" placeholder="Abgaben, Gruppen, Literatur, Besonderheiten …" style="margin-top:8px">${esc(i.notes||'')}</textarea></div></div></div>
  <div class="sec"><h2 style="margin-bottom:10px">Unterlagen zum Modul</h2><div class="infoPdf">${pdfPane(m,'Modulbeschreibung oder Infoblatt hier ablegen')}</div></div>`;
  bindPdfPane(m);
  const set=(k,val)=>{i[k]=val;saveS(600)};
  $('infNotes').oninput=e=>set('notes',e.target.value);
  b.querySelectorAll('[data-info]').forEach(x=>x.oninput=()=>set(x.dataset.info,x.tagName==='TEXTAREA'?x.value:x.value.trim()));
  $('goalForm').onsubmit=e=>{e.preventDefault();const t=$('goalIn').value.trim();if(!t)return;i.goalList.push({id:uid(),text:t,done:false});document.activeElement.blur();saveS(0);render();$('goalIn').focus()};
  b.querySelectorAll('[data-goal]').forEach(x=>x.onchange=()=>{const g=i.goalList.find(g=>g.id===x.dataset.goal);if(g){g.done=x.checked;saveS();render()}});
  b.querySelectorAll('[data-delgoal]').forEach(x=>x.onclick=()=>{i.goalList=i.goalList.filter(g=>g.id!==x.dataset.delgoal);saveS(0);render()});
  b.querySelectorAll('[data-editslot]').forEach(x=>x.onclick=()=>{ui.editSlot=x.dataset.editslot;render()});
  if($('slMore'))$('slMore').onclick=()=>{ui.allSlots=!ui.allSlots;render()};
  if($('slClear'))arm($('slClear'),'Wirklich alle löschen?',()=>{i.slots=i.slots.filter(x=>x.date<t0);saveS(0);render()});
  if($('slEdit')){const orig=i.slots.find(x=>x.id===ui.editSlot);
    const done=()=>{ui.editSlot=null;document.activeElement?.blur();saveS(0);render()};
    const vals=()=>({date:$('seD').value||orig.date,time:$('seT').value,end:$('seE').value,room:$('seR').value.trim()});
    $('slEdit').onsubmit=e=>{e.preventDefault();Object.assign(orig,vals());done()};
    $('seCancel').onclick=()=>{ui.editSlot=null;render()};
    $('seAll').onclick=()=>{const v=vals();const shift=Math.round((parseD(v.date)-parseD(orig.date))/864e5);
      const same=x=>x===orig||(x.date>orig.date&&(orig.series?x.series===orig.series:(x.time===orig.time&&x.room===orig.room&&parseD(x.date).getDay()===parseD(orig.date).getDay())));
      i.slots.filter(same).forEach(x=>{const d=parseD(x.date);d.setDate(d.getDate()+shift);x.date=ymd(d);x.time=v.time;x.end=v.end;x.room=v.room});done()};}
  b.querySelectorAll('[data-delslot]').forEach(x=>x.onclick=()=>{i.slots=i.slots.filter(g=>g.id!==x.dataset.delslot);saveS(0);render()});
  const rep=()=>{$('slUntilL').hidden=$('slRep').value==='0'};$('slRep').onchange=rep;rep();
  $('slotForm').onsubmit=e=>{e.preventDefault();const d=$('slD').value;if(!d)return;const step=+$('slRep').value,u=$('slU').value;
    if(step&&!u){$('slMsg').textContent='Bitte „Bis einschließlich“ angeben.';return}
    const base={time:$('slT').value,end:$('slE').value,room:$('slR').value.trim(),series:uid()};let x=parseD(d),n=0;
    do{i.slots.push({id:uid(),date:ymd(x),...base});n++;x=new Date(x.getFullYear(),x.getMonth(),x.getDate()+step)}while(step&&ymd(x)<=u&&n<60);
    document.activeElement.blur();saveS(0);render();status(n+' Termine eingetragen')};
}

/* ---------- lesson ---------- */
function viewLesson(v){
  const {p,s,m,l}=findLes(route.id);const idx=m.lessons.indexOf(l);
  crumbs([{t:'Übersicht',go:'home'},{t:p.name+', '+s.nr+'. Semester'},{t:m.title,go:'module',id:m.id},{t:'Lesson '+(idx+1)}]);
  const prev=m.lessons[idx-1],next=m.lessons[idx+1];
  const cards=(CARDS[m.id]||[]).filter(c=>c.lesson===l.id);
  if(!l.files.find(f=>f.id===ui.file[l.id]))ui.file[l.id]=l.files[0]?.id;
  v.innerHTML=`<div class="row" style="justify-content:space-between;gap:12px;margin-bottom:16px"><div class="row" style="gap:14px;flex-wrap:nowrap;flex:1"><span class="num" style="background:${esc(m.color)};color:#fff;font-family:Outfit;font-weight:800;font-size:26px;width:46px;height:52px;border-radius:8px;display:grid;place-items:center;flex:none">${idx+1}</span>
   <input type="text" id="lesTitle" value="${esc(l.title)}" style="font-family:Outfit;font-size:24px;font-weight:700;border-color:transparent;background:none;padding:4px 6px" aria-label="Titel der Lesson"></div>
   <div class="row"><input type="date" id="lesDate" value="${esc(l.date)}" style="width:auto" aria-label="Datum der Vorlesung" title="Datum der Vorlesung"><input type="time" id="lesTime" value="${esc(l.time||'')}" style="width:auto" aria-label="Uhrzeit"><button class="btn ghost small" id="delLes">Lesson löschen</button><button class="btn ghost small" data-les="${prev?.id||''}" ${prev?'':'disabled'}>‹ Vorige</button><button class="btn ghost small" data-les="${next?.id||''}" ${next?'':'disabled'}>Nächste ›</button></div></div>
  <div class="lesson">
   ${pdfPane(l,'Vorlesungsfolien hier ablegen')}
   <aside class="side2">
    <div class="panel"><div class="row" style="justify-content:space-between;margin-bottom:4px"><div class="tabs" style="margin:0;border:0"><button data-ntab="notes" class="${ui.noteTab!=='meet'?'on':''}">Mitschrift</button><button data-ntab="meet" class="${ui.noteTab==='meet'?'on':''}">Besprechungen${(l.meetings||[]).length?' ('+l.meetings.length+')':''}</button></div><span class="muted" style="font-size:12px">speichert automatisch</span></div>
     ${ui.noteTab==='meet'?`<button class="btn small" id="addMeet" style="margin:6px 0 10px">+ Neue Besprechung</button>
      ${[...(l.meetings||[])].sort((a,b)=>(b.date||'').localeCompare(a.date||'')).map((mt,k)=>`<details class="meet" ${k===0||ui.openMeet===mt.id?'open':''} data-meet="${mt.id}"><summary><b>${esc(mt.title||'Besprechung')}</b> <span class="muted">${esc(fmtDate(mt.date))}</span></summary>
       <div style="display:grid;gap:6px;margin-top:8px"><input type="text" data-mf="title" value="${esc(mt.title||'')}" placeholder="Thema, z. B. Projektplan Sprint 1">
       <div class="row" style="flex-wrap:nowrap"><input type="date" data-mf="date" value="${esc(mt.date||'')}" style="flex:1 1 0"><input type="text" data-mf="who" value="${esc(mt.who||'')}" placeholder="Wer war dabei?" style="flex:1.4 1 0"></div>
       <textarea class="notes" data-mf="text" style="min-height:200px" placeholder="Besprochen, Entscheidungen, wer macht was bis wann …">${esc(mt.text||'')}</textarea>
       <button class="btn ghost small" data-delmeet="${mt.id}" style="justify-self:start">Besprechung löschen</button></div></details>`).join('')||'<p class="muted">Noch keine Besprechungen. Hier hältst du interne Treffen, z. B. zur Projektplanung, fest.</p>'}`
     :`<textarea class="notes" id="notes" placeholder="Deine Mitschrift zu dieser Lesson …">${esc(NOTES[l.id]||'')}</textarea>`}</div>
    <div class="panel"><h2 style="margin-bottom:6px">To-dos nach der Vorlesung</h2><div id="todoList">${l.todos.map(t=>ui.editTodo===t.id?`<form id="todoEdit" style="display:grid;gap:6px;padding:8px 0;border-bottom:1px solid var(--line)"><input type="text" id="teT" value="${esc(t.text)}"><div class="row" style="flex-wrap:nowrap"><label class="muted" for="teD" style="font-size:13px;white-space:nowrap">Frist</label><input type="date" id="teD" value="${esc(t.due||'')}"><button class="btn small">Speichern</button><button class="btn ghost small" type="button" id="teX">Abbrechen</button></div></form>`:`<div class="todo ${t.done?'done':''}"><input type="checkbox" data-todo="${l.id}|${t.id}" ${t.done?'checked':''} aria-label="erledigt"><span>${esc(t.text)}${t.due?` <small style="color:${!t.done&&t.due<today()?'var(--bad)':'var(--mute)'}">bis ${esc(fmtDate(t.due))}</small>`:''}</span><button class="x" data-edittodo="${t.id}" aria-label="To-do bearbeiten" title="Bearbeiten">✎</button><button class="x" data-deltodo="${t.id}" aria-label="To-do löschen">✕</button></div>`).join('')||'<p class="muted" style="margin:4px 0">Noch keine To-dos.</p>'}</div>
     <form id="todoForm" style="display:grid;gap:6px;margin-top:8px"><input type="text" id="todoIn" placeholder="z. B. Übungsblatt 2 abgeben"><div class="row" style="flex-wrap:nowrap"><label class="muted" for="todoDue" style="font-size:13px;white-space:nowrap">Frist</label><input type="date" id="todoDue"><button class="btn small">Hinzufügen</button></div></form></div>
    <div class="panel links"><h2 style="margin-bottom:6px">Links</h2>${l.links.map(k=>{const u=safeUrl(k.url);return `<div class="todo"><span>${u?`<a href="${esc(u)}" target="_blank" rel="noopener">${esc(k.title||u)}</a>`:esc(k.title)}</span><button class="x" data-dellink="${k.id}" aria-label="Link löschen">✕</button></div>`}).join('')||'<p class="muted" style="margin:4px 0">Noch keine Links.</p>'}
     <form id="linkForm" style="display:grid;gap:6px;margin-top:8px"><input type="text" inputmode="url" autocapitalize="off" id="linkUrl" placeholder="https://…"><div class="row" style="flex-wrap:nowrap"><input type="text" id="linkTitle" placeholder="Name (optional)"><button class="btn small">Hinzufügen</button></div></form></div>
    <div class="panel"><div class="row" style="justify-content:space-between;margin-bottom:6px"><h2>Karteikarten</h2><button class="btn ghost small" data-learn="les:${l.id}" ${cards.length?'':'disabled'}>Lernen (${cards.length})</button></div>
     <form id="cardForm" style="display:grid;gap:6px"><textarea id="cq" rows="2" placeholder="Frage"></textarea><textarea id="ca" rows="2" placeholder="Antwort"></textarea><button class="btn small" style="justify-self:start">Karte speichern</button></form>
     ${cards.length?`<p class="muted" style="font-size:13px;margin:12px 0 6px">${cards.length} Karten zu dieser Lesson, ${cards.filter(c=>(c.box||1)>=4).length} sitzen schon gut (Fach 4–5)</p><div class="cardList" id="lesCards">${[...cards].reverse().map(c=>cardRow(c,m,false)).join('')}</div>`:''}</div>
   </aside></div>`;
  $('lesTitle').onchange=e=>{l.title=e.target.value.trim()||l.title;saveS()};
  $('lesDate').onchange=e=>{l.date=e.target.value;saveS()};
  $('lesTime').onchange=e=>{l.time=e.target.value;saveS()};
  const n=$('notes');if(n)n.oninput=()=>{NOTES[l.id]=n.value;saveNote()};
  v.querySelectorAll('[data-ntab]').forEach(x=>x.onclick=()=>{ui.noteTab=x.dataset.ntab;render()});
  if($('addMeet'))$('addMeet').onclick=()=>{const mt={id:uid(),date:today(),title:'',who:'',text:''};(l.meetings||=[]).push(mt);ui.openMeet=mt.id;saveS(0);render();setTimeout(()=>v.querySelector(`[data-meet="${mt.id}"] [data-mf="title"]`)?.focus(),0)};
  v.querySelectorAll('[data-meet]').forEach(d=>{const mt=l.meetings.find(x=>x.id===d.dataset.meet);
    d.querySelectorAll('[data-mf]').forEach(f=>f.oninput=()=>{mt[f.dataset.mf]=f.value;ui.openMeet=mt.id;saveS(800)});
    arm(d.querySelector('[data-delmeet]'),'Wirklich löschen?',()=>{l.meetings=l.meetings.filter(x=>x!==mt);saveS(0);render()})});
  b2: {const f=$('todoEdit');if(!f)break b2;const t=l.todos.find(x=>x.id===ui.editTodo);
    f.onsubmit=e=>{e.preventDefault();const tx=$('teT').value.trim();if(tx)t.text=tx;t.due=$('teD').value||'';ui.editTodo=null;document.activeElement?.blur();saveS(0);render()};
    $('teX').onclick=()=>{ui.editTodo=null;render()};setTimeout(()=>$('teT')?.focus(),0)}
  v.querySelectorAll('[data-edittodo]').forEach(x=>x.onclick=()=>{ui.editTodo=x.dataset.edittodo;render()});
  $('todoForm').onsubmit=e=>{e.preventDefault();const t=$('todoIn').value.trim();if(!t)return;l.todos.push({id:uid(),text:t,done:false,due:$('todoDue').value||''});document.activeElement.blur();saveS();render();$('todoIn').focus()};
  $('linkForm').onsubmit=e=>{e.preventDefault();const u=safeUrl($('linkUrl').value);if(!u){$('linkUrl').focus();return}l.links.push({id:uid(),url:u,title:$('linkTitle').value.trim()});document.activeElement.blur();saveS();render()};
  bindCardEdit(v,m);
  $('cardForm').onsubmit=e=>{e.preventDefault();const q=$('cq').value.trim(),a=$('ca').value.trim();if(!q||!a)return;(CARDS[m.id]||=[]).push({id:uid(),q,a,lesson:l.id,box:1,ok:0,bad:0});document.activeElement.blur();saveCards();render();$('cq').focus()};
  arm($('delLes'),'Wirklich löschen?',()=>{l.files.forEach(f=>{IDB.del('files',f.id).catch(()=>{});Sync.remove(f.id)});m.lessons=m.lessons.filter(x=>x!==l);saveS(0);go('module',m.id)});
  bindPdfPane(l);
}
$('filePick').onchange=e=>{const o=ui.uploadTo;if(o)upload(o,[...e.target.files]);e.target.value=''};

/* ---------- PDF mit Stift ---------- */
const pdfCache={};let pdfToken=0;
if(window.pdfjsLib)pdfjsLib.GlobalWorkerOptions.workerSrc='vendor/pdf.worker.min.js';
const PENS=['#1b1724','#d4452e','#2b5fd9','#1f9d5c'],MARKS=['#ffd400','#7cf06b','#ff8fd0','#6fd3ff'];
let keepPane=null;
const tool={mode:'view',pen:PENS[1],mark:MARKS[0]};let penSeen=false;const undoStack=[];
function pdfPane(o,emptyTitle){
  o.files||=[];if(!o.files.find(f=>f.id===ui.file[o.id]))ui.file[o.id]=o.files[0]?.id;const cur=ui.file[o.id];
  return `<section class="pdfPane" id="pdfPane" data-key="${esc(o.id+'|'+cur+'|'+ui.zoom+'|'+o.files.map(f=>f.id).join(','))}"><div class="pdfBar">${o.files.map(f=>`<button class="fileTab ${f.id===cur?'on':''}" data-file="${f.id}" title="${esc(f.name)}">${esc(f.name)}</button>`).join('')}
   <span style="flex:1"></span>${o.files.length?`<button class="btn ghost small" id="zOut" aria-label="Verkleinern">−</button><button class="btn ghost small" id="zIn" aria-label="Vergrößern">+</button><button class="btn ghost small" id="openFile">Öffnen</button><button class="btn ghost small" id="delFile">Entfernen</button>`:''}<button class="btn small" id="addFile">+ PDF</button></div>
   ${o.files.length?`<div class="inkBar" id="inkBar"></div><div class="pages" id="pages"><p class="muted">PDF wird geladen …</p></div>`:`<div class="drop" id="drop"><div><h3>${esc(emptyTitle)}</h3><p>PDF hierher ziehen oder auf „+ PDF“ tippen.</p></div></div>`}</section>`;
}
function inkBar(){
  const b=$('inkBar');if(!b)return;
  const m=tool.mode;
  b.innerHTML=`<button class="tb ${m==='view'?'on':''}" data-tool="view" title="Blättern">✋ Blättern</button><button class="tb ${m==='pen'?'on':''}" data-tool="pen">✎ Stift</button><button class="tb ${m==='mark'?'on':''}" data-tool="mark">▮ Marker</button><button class="tb ${m==='erase'?'on':''}" data-tool="erase">⌫ Radierer</button>
   <span class="sw">${(m==='mark'?MARKS:PENS).map(c=>`<button class="dot ${c===(m==='mark'?tool.mark:tool.pen)?'on':''}" data-color="${c}" style="background:${c}" aria-label="Farbe"></button>`).join('')}</span>
   <button class="tb" id="undoInk" ${undoStack.length?'':'disabled'}>↶ Rückgängig</button><span class="muted" style="font-size:12px">${penSeen?'Apple Pencil schreibt immer, der Finger blättert.':'Mit dem Apple Pencil kannst du direkt schreiben.'}</span>`;
  b.querySelectorAll('[data-tool]').forEach(x=>x.onclick=()=>{tool.mode=x.dataset.tool;inkBar();setTouch()});
  b.querySelectorAll('[data-color]').forEach(x=>x.onclick=()=>{if(tool.mode==='mark')tool.mark=x.dataset.color;else{tool.pen=x.dataset.color;if(tool.mode!=='pen')tool.mode='pen'}inkBar();setTouch()});
  $('undoInk').onclick=()=>{const u=undoStack.pop();if(!u)return;const arr=INK[u.fid]?.[u.pg];if(arr){const i=arr.indexOf(u.s);if(i>=0)arr.splice(i,1)}redrawInk(u.fid,u.pg);saveInk();inkBar()};
}
function setTouch(){document.querySelectorAll('canvas.ink').forEach(c=>c.style.touchAction=(tool.mode!=='view'&&!penSeen)?'none':'pan-x pan-y')}
function bindPdfPane(o){
  // Gleiches PDF wie vorher: die alte Ansicht behalten, damit die Scroll-Position bleibt
  const np=$('pdfPane');let kept=false;
  if(keepPane&&np&&keepPane.dataset.key===np.dataset.key&&keepPane.querySelector('.pg')){np.replaceWith(keepPane);kept=true;const pg=keepPane.querySelector('.pages');if(pg){pg.scrollTop=keepPane._st||0;pg.scrollLeft=keepPane._sl||0}}
  keepPane=null;
  $('addFile').onclick=()=>{ui.uploadTo=o;$('filePick').click()};
  const drop=$('pdfPane');
  drop.ondragover=e=>{e.preventDefault();($('drop')||drop).classList.add('hover')};drop.ondragleave=()=>($('drop')||drop).classList.remove('hover');
  drop.ondrop=e=>{e.preventDefault();upload(o,[...e.dataTransfer.files])};
  if(!o.files.length)return;
  if(!o.files.find(f=>f.id===ui.file[o.id]))ui.file[o.id]=o.files[0].id;
  $('zIn').onclick=()=>{ui.zoom=Math.min(3,ui.zoom+.25);showPdf(ui.file[o.id])};
  $('zOut').onclick=()=>{ui.zoom=Math.max(.5,ui.zoom-.25);showPdf(ui.file[o.id])};
  $('openFile').onclick=async()=>{const b=await getFile(ui.file[o.id]);if(b){const u=URL.createObjectURL(b);window.open(u,'_blank');setTimeout(()=>URL.revokeObjectURL(u),60000)}};
  arm($('delFile'),'Sicher?',()=>{const id=ui.file[o.id];o.files=o.files.filter(f=>f.id!==id);IDB.del('files',id).catch(()=>{});Sync.remove(id);delete pdfCache[id];delete INK[id];saveInk();saveS(0);render()});
  inkBar();if(!kept)showPdf(ui.file[o.id]);
}
async function upload(o,files){
  files=files.filter(f=>/pdf$/i.test(f.type)||/\.pdf$/i.test(f.name));if(!files.length)return;
  for(const f of files){status('Speichert „'+f.name+'“ …');
    try{const id=uid();const blob=new Blob([await f.arrayBuffer()],{type:'application/pdf'});await IDB.put('files',id,blob);const rec={id,name:f.name.replace(/\.pdf$/i,''),size:f.size,up:false};(o.files||=[]).push(rec);ui.file[o.id]=id;if(Sync.user){status('Lädt „'+f.name+'“ in den Sync …');rec.up=await Sync.uploadFile(id,blob)}saveS(0)}
    catch(e){status('PDF konnte nicht gespeichert werden',true)}}
  render();
}
async function showPdf(id){
  const box=$('pages');if(!box||!id)return;const tok=++pdfToken;
  if(!window.pdfjsLib){box.innerHTML='<p class="muted">Vorschau nicht verfügbar. Tippe auf „Öffnen“.</p>';return}
  try{
    if(!pdfCache[id]){const b=await getFile(id);if(!b)throw 0;pdfCache[id]=await pdfjsLib.getDocument({data:new Uint8Array(await b.arrayBuffer()),isEvalSupported:false}).promise}
    const doc=pdfCache[id];if(tok!==pdfToken)return;box.innerHTML='';
    const W=Math.max(200,box.clientWidth-24)*ui.zoom,dpr=Math.min(2,window.devicePixelRatio||1);
    const first=await doc.getPage(1);const vp1=first.getViewport({scale:1});const ratio=vp1.height/vp1.width;
    const io=new IntersectionObserver(es=>es.forEach(en=>{if(en.isIntersecting){io.unobserve(en.target);drawPage(doc,en.target,W,dpr,id).catch(e=>console.error('page',e))}}),{root:box,rootMargin:'600px'});
    for(let i=1;i<=doc.numPages;i++){const w=document.createElement('div');w.className='pg';w.dataset.p=i;w.style.width=W+'px';w.style.height=(W*ratio)+'px';w.innerHTML='<canvas class="pdf"></canvas><canvas class="ink"></canvas>';box.appendChild(w);io.observe(w)}
  }catch(e){if(tok===pdfToken)box.innerHTML='<p class="muted">Das PDF konnte nicht angezeigt werden. Tippe auf „Öffnen“.</p>'}
}
async function drawPage(doc,w,W,dpr,fid){
  const pg=+w.dataset.p;const p=await doc.getPage(pg);const vp0=p.getViewport({scale:1});const vp=p.getViewport({scale:W/vp0.width*dpr});
  const c=w.querySelector('canvas.pdf'),k=w.querySelector('canvas.ink');
  w.style.height=(vp.height/dpr)+'px';c.width=k.width=vp.width;c.height=k.height=vp.height;
  bindInk(k,fid,pg);redrawInk(fid,pg,k);setTouch();
  await p.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;
}
function strokePath(ctx,st,W,H){
  ctx.save();ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle=st.c;
  if(st.t==='mark'){ctx.globalAlpha=.38;ctx.globalCompositeOperation='multiply';ctx.lineWidth=.022*W}else ctx.lineWidth=Math.max(1.2,.0028*W);
  ctx.beginPath();st.p.forEach(([x,y],i)=>i?ctx.lineTo(x*W,y*H):ctx.moveTo(x*W,y*H));if(st.p.length===1)ctx.lineTo(st.p[0][0]*W+.5,st.p[0][1]*H+.5);ctx.stroke();ctx.restore();
}
function redrawInk(fid,pg,k){
  k=k||document.querySelector(`.pg[data-p="${pg}"] canvas.ink`);if(!k)return;
  const ctx=k.getContext('2d');ctx.clearRect(0,0,k.width,k.height);(INK[fid]?.[pg]||[]).forEach(st=>strokePath(ctx,st,k.width,k.height));
}
function saveInk(){save('ink',600)}
function bindInk(k,fid,pg){
  let cur=null;const pt=e=>{const r=k.getBoundingClientRect();return[Math.round((e.clientX-r.left)/r.width*10000)/10000,Math.round((e.clientY-r.top)/r.height*10000)/10000]};
  const wants=e=>e.pointerType==='pen'||(tool.mode!=='view'&&(e.pointerType!=='touch'||!penSeen));
  const erase=q=>{const arr=INK[fid]?.[pg];if(!arr)return;const n=arr.length;INK[fid][pg]=arr.filter(st=>!st.p.some(([x,y])=>Math.hypot(x-q[0],(y-q[1])*k.height/k.width)<.015));if(INK[fid][pg].length!==n){redrawInk(fid,pg,k);cur.changed=true}};
  // Safari: verhindert, dass der Apple Pencil die Seite scrollt
  const stopTouch=e=>{const t=e.touches&&e.touches[0];if(t&&(t.touchType==='stylus'||(tool.mode!=='view'&&!penSeen)))e.preventDefault()};
  k.addEventListener('touchstart',stopTouch,{passive:false});k.addEventListener('touchmove',stopTouch,{passive:false});
  k.onpointerdown=e=>{
    if(e.pointerType==='pen'&&!penSeen){penSeen=true;inkBar();setTouch()}
    if(!wants(e))return;e.preventDefault();try{k.setPointerCapture(e.pointerId)}catch(x){}
    const mode=tool.mode==='view'?'pen':tool.mode;
    if(mode==='erase'){cur={erase:true};erase(pt(e));return}
    cur={t:mode==='mark'?'mark':'pen',c:mode==='mark'?tool.mark:tool.pen,p:[pt(e)]};
  };
  k.onpointermove=e=>{
    if(!cur)return;e.preventDefault();let evs=e.getCoalescedEvents?e.getCoalescedEvents():[];if(!evs.length)evs=[e];
    if(cur.erase){evs.forEach(x=>erase(pt(x)));return}
    evs.forEach(x=>cur.p.push(pt(x)));redrawInk(fid,pg,k);strokePath(k.getContext('2d'),cur,k.width,k.height);
  };
  k.onpointerup=k.onpointercancel=()=>{
    if(!cur)return;
    if(cur.erase){if(cur.changed)saveInk()}
    else{((INK[fid]||={})[pg]||=[]).push(cur);undoStack.push({fid,pg,s:cur});saveInk();if(undoStack.length===1)inkBar()}
    cur=null;
  };
}

/* ---------- cards ---------- */
function cardRow(c,m,showLesson){
  if(ui.editCard===c.id)return `<form class="card cardEdit" data-cardform="${c.id}" style="display:grid;grid-template-columns:minmax(0,1fr);gap:6px"><textarea data-cf="q" rows="2">${esc(c.q)}</textarea><textarea data-cf="a" rows="3">${esc(c.a)}</textarea>
    <div class="row">${showLesson?`<select data-cf="lesson" style="flex:1 1 0"><option value="">Ohne Lesson</option>${m.lessons.map((l,i)=>`<option value="${l.id}" ${l.id===c.lesson?'selected':''}>${i+1}. ${esc(l.title)}</option>`).join('')}</select>`:''}<button class="btn small">Speichern</button><button class="btn ghost small" type="button" data-cardcancel="1">Abbrechen</button><button class="btn ghost small" type="button" data-cardreset="1" title="Zurück in Fach 1">Fach 1</button></div></form>`;
  const li=m.lessons.findIndex(l=>l.id===c.lesson);
  return `<div class="card"><span class="q">${esc(c.q)}</span><span class="row" style="flex-wrap:nowrap;gap:2px"><span class="pill" style="background:${BOX[(c.box||1)-1]};color:#fff">Fach ${c.box||1}</span><button class="x" data-editcard="${c.id}" aria-label="Karte bearbeiten" title="Bearbeiten">✎</button><button class="x" data-delcard="${c.id}" aria-label="Karte löschen">✕</button></span><span class="a">${esc(c.a)}</span><span class="pill" style="justify-self:end;align-self:end">${c.seen?(c.ok||0)+'× gewusst':'neu'}${showLesson?' · '+(li>=0?'Lesson '+(li+1):'–'):''}</span></div>`;
}
function bindCardEdit(root,m){
  root.querySelectorAll('[data-editcard]').forEach(x=>x.onclick=()=>{ui.editCard=x.dataset.editcard;render()});
  root.querySelectorAll('[data-cardform]').forEach(f=>{const c=(CARDS[m.id]||[]).find(x=>x.id===f.dataset.cardform);if(!c)return;
    f.onsubmit=e=>{e.preventDefault();const q=f.querySelector('[data-cf=q]').value.trim(),a=f.querySelector('[data-cf=a]').value.trim();if(q)c.q=q;if(a)c.a=a;const ls=f.querySelector('[data-cf=lesson]');if(ls)c.lesson=ls.value;ui.editCard=null;document.activeElement?.blur();saveCards();render()};
    f.querySelector('[data-cardcancel]').onclick=()=>{ui.editCard=null;render()};
    f.querySelector('[data-cardreset]').onclick=e=>{c.box=1;e.target.textContent='Fach 1 ✓';saveCards()};
    setTimeout(()=>f.querySelector('textarea')?.focus(),0)});
}

function cardsView(b,m){
  const all=CARDS[m.id]||[];const f=ui.cardFilter;const list=all.filter(c=>!f||c.lesson===f);
  b.innerHTML=`<div class="lesson" style="grid-template-columns:minmax(0,1fr) minmax(280px,.9fr)">
  <div class="panel"><h2>So sicher sitzt der Stoff</h2><p class="muted" style="margin:4px 0 12px">${all.length} Karten im Modul</p>${boxChart(all)}
   <div class="row" style="margin-top:14px"><button class="btn" data-learn="mod:${m.id}" ${all.length?'':'disabled'}>Alle lernen</button><button class="btn ghost" data-learn="modweak:${m.id}" ${all.some(c=>(c.box||1)<=2)?'':'disabled'}>Nur Fach 1 und 2</button></div></div>
  <div class="panel"><h2 style="margin-bottom:8px">Neue Karte</h2><form id="cardForm2" style="display:grid;gap:6px"><textarea id="cq2" rows="2" placeholder="Frage"></textarea><textarea id="ca2" rows="3" placeholder="Antwort"></textarea>
   <div class="row" style="flex-wrap:nowrap"><select id="cl2"><option value="">Ohne Lesson</option>${m.lessons.map((l,i)=>`<option value="${l.id}">${i+1}. ${esc(l.title)}</option>`).join('')}</select><button class="btn small">Speichern</button></div></form>
   <details style="margin-top:12px" ${ui.importOpen?'open':''} id="impDet"><summary style="cursor:pointer;font-weight:600">Mehrere Karten importieren</summary><p class="muted" style="font-size:13px">Eine Karte pro Zeile, Frage und Antwort getrennt durch Tab, Semikolon oder „ :: “. So kannst du auch deinen Karteikasten aus Claude übernehmen: lass ihn dir dort in diesem Format ausgeben und füge ihn hier ein.</p><textarea id="impTxt" rows="5" placeholder="Was ist ein Meilenstein? ; Ein Ereignis ohne Dauer, das einen Projektabschnitt abschließt"></textarea><button class="btn small" id="impBtn" style="margin-top:6px">Importieren</button> <span class="muted" id="impMsg" style="font-size:13px"></span></details></div></div>
  <div class="sec"><div class="row" style="justify-content:space-between;margin-bottom:10px"><h2>Alle Karten</h2><select id="cf" style="width:auto"><option value="">Alle Lessons</option>${m.lessons.map((l,i)=>`<option value="${l.id}" ${f===l.id?'selected':''}>${i+1}. ${esc(l.title)}</option>`).join('')}</select></div>
  <div style="display:grid;gap:8px">${list.map(c=>cardRow(c,m,true)).join('')||'<div class="empty">Noch keine Karten. Leg oben eine an oder importiere eine Liste.</div>'}</div></div>`;
  bindCardEdit(b,m);
  $('cf').onchange=e=>{ui.cardFilter=e.target.value;render()};
  $('impDet').ontoggle=e=>ui.importOpen=e.target.open;
  $('cardForm2').onsubmit=e=>{e.preventDefault();const q=$('cq2').value.trim(),a=$('ca2').value.trim();if(!q||!a)return;(CARDS[m.id]||=[]).push({id:uid(),q,a,lesson:$('cl2').value,box:1,ok:0,bad:0});document.activeElement.blur();saveCards();render()};
  $('impBtn').onclick=()=>{const lines=$('impTxt').value.split(/\r?\n/);let n=0;const arr=(CARDS[m.id]||=[]);
    lines.forEach(t=>{const p=t.split(/\t| :: |;/);if(p.length>=2&&p[0].trim()&&p.slice(1).join(';').trim()){arr.push({id:uid(),q:p[0].trim(),a:p.slice(1).join(';').trim(),lesson:$('cl2').value,box:1,ok:0,bad:0});n++}});
    if(n){$('impTxt').value='';document.activeElement.blur();saveCards();render()}else $('impMsg').textContent='Keine Zeile erkannt.'};
}

/* ---------- Code-Snippets ---------- */
const LANGS=[['javascript','JavaScript'],['jsx','React Native / JSX'],['typescript','TypeScript'],['python','Python'],['java','Java'],['csharp','C#'],['cpp','C++'],['c','C'],['kotlin','Kotlin'],['swift','Swift'],['php','PHP'],['sql','SQL'],['xml','HTML / XML'],['css','CSS'],['json','JSON'],['bash','Terminal / Bash'],['plaintext','Text']];
const langName=k=>(LANGS.find(x=>x[0]===k)||[k,k||'Text'])[1];
function snipCount(){let n=0;for(const k in SNIPS)if(findMod(k))n+=SNIPS[k].length;return n}
function findSnip(id){for(const k in SNIPS){const sn=(SNIPS[k]||[]).find(x=>x.id===id);if(sn){const r=findMod(k);if(r)return{sn,m:r.m}}}return null}
function lessonOpts(m,sel){return `<option value="">Ohne Lesson</option>`+(m?m.lessons.map((l,i)=>`<option value="${l.id}" ${l.id===sel?'selected':''}>${i+1}. ${esc(l.title)}</option>`).join(''):'')}
async function copyText(t){try{await navigator.clipboard.writeText(t);return true}catch(e){const a=document.createElement('textarea');a.value=t;a.setAttribute('readonly','');a.style.cssText='position:fixed;top:0;left:0;opacity:0';document.body.appendChild(a);a.select();let ok=false;try{ok=document.execCommand('copy')}catch(x){}a.remove();return ok}}
// Tab im Code-Feld rückt ein, statt zum nächsten Feld zu springen
function tabKey(e){if(e.key!=='Tab'||e.shiftKey)return;e.preventDefault();const t=e.target;t.setRangeText('  ',t.selectionStart,t.selectionEnd,'end');t.dispatchEvent(new Event('input'))}

function snipForm(sn,mods,m){
  const lang=sn?.lang||ui.snipLang||'javascript';
  return `<form class="snipForm" data-snipform="${sn?sn.id:''}" style="display:grid;gap:8px">
   <input type="text" data-sf="title" placeholder="Titel, z. B. Liste mit map() verdoppeln" value="${esc(sn?.title||'')}" aria-label="Titel">
   <div class="row" style="flex-wrap:nowrap">${mods.length>1?`<select data-sf="mod" aria-label="Modul">${mods.map(x=>`<option value="${x.id}" ${x===m?'selected':''}>${esc(x.title)}</option>`).join('')}</select>`:''}
    <select data-sf="lang" aria-label="Sprache">${LANGS.map(([k,n])=>`<option value="${k}" ${k===lang?'selected':''}>${n}</option>`).join('')}</select>
    <select data-sf="lesson" aria-label="Lesson">${lessonOpts(m,sn?.lesson)}</select></div>
   <textarea data-sf="code" class="codeIn" rows="9" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" placeholder="Code hier einfügen …" aria-label="Code">${esc(sn?.code||'')}</textarea>
   <textarea data-sf="expl" rows="4" placeholder="Erklärung in eigenen Worten: Was macht der Code, wann brauche ich ihn, worauf muss ich achten?" aria-label="Erklärung">${esc(sn?.expl||'')}</textarea>
   <div class="row"><button class="btn small">${sn?'Speichern':'Snippet speichern'}</button>${sn?'<button class="btn ghost small" type="button" data-sfcancel="1">Abbrechen</button>':''}<span class="muted" data-sfmsg style="font-size:13px"></span></div></form>`;
}
function snipCard(sn,m,showMod,mods){
  if(ui.editSnip===sn.id)return `<div class="snip">${snipForm(sn,mods,m)}</div>`;
  const li=m.lessons.findIndex(l=>l.id===sn.lesson);const hl=sn.lang==='plaintext'?'nohighlight':'language-'+(sn.lang||'plaintext');
  return `<article class="snip" data-lang="${esc(sn.lang)}" data-search="${esc([sn.title,sn.expl,sn.code,langName(sn.lang),m.title].join(' ').toLowerCase())}">
   <div class="snipHead"><span class="tab" style="background:${esc(m.color)}"></span><h3>${esc(sn.title)}</h3>
    ${showMod?`<button class="pill" data-snipmod="${m.id}" title="Zum Modul">${esc(m.title)}</button>`:''}${li>=0?`<button class="pill" data-les="${sn.lesson}" title="Zur Lesson">Lesson ${li+1}</button>`:''}
    <span style="flex:1"></span><button class="x" data-editsnip="${sn.id}" aria-label="Snippet bearbeiten" title="Bearbeiten">✎</button><button class="x" data-delsnip="${sn.id}" aria-label="Snippet löschen" title="Löschen">✕</button></div>
   ${sn.expl?`<p class="snipExpl">${esc(sn.expl)}</p>`:''}
   <div class="codeBox"><div class="codeBar"><span>${esc(langName(sn.lang))}</span><button class="copyBtn" data-copysnip="${sn.id}">Kopieren</button></div><pre><code class="${hl}">${esc(sn.code)}</code></pre></div></article>`;
}
function snipLayout(mods,m){
  const list=[];mods.forEach(x=>(SNIPS[x.id]||[]).forEach(sn=>list.push({sn,m:x})));
  const langs=[...new Set(list.map(x=>x.sn.lang))];if(ui.snipL&&!langs.includes(ui.snipL))ui.snipL='';
  const def=m||findMod(ui.snipMod)?.m||curSem()?.s.modules[0]||mods[0];
  const starter=m&&!list.some(x=>x.sn.starter)?`<div class="panel"><h2>Startpaket JavaScript</h2><p class="muted" style="margin:6px 0 10px">${STARTER.length} kommentierte Beispiele zu den JS-Grundlagen aus EMS: Typisierung, == und ===, Objekte, Value und Reference, Klassen, First-Class-Functions und Arrow Functions. Du kannst sie danach frei ändern oder löschen.</p><button class="btn ghost small" data-snipstarter="${m.id}">Beispiele einfügen</button></div>`:'';
  return `<div class="lesson" style="grid-template-columns:minmax(0,1.6fr) minmax(300px,1fr)">
   <div>${list.length?`<div class="row" style="flex-wrap:nowrap;margin-bottom:12px"><input type="text" id="snipSearch" placeholder="Suchen in Titel, Code und Erklärung …" value="${esc(ui.snipQ||'')}" aria-label="Snippets durchsuchen"><select id="snipLang" style="width:auto;flex:none" aria-label="Sprache filtern"><option value="">Alle Sprachen</option>${langs.map(k=>`<option value="${esc(k)}" ${k===ui.snipL?'selected':''}>${esc(langName(k))}</option>`).join('')}</select></div>`:''}
    <div style="display:grid;gap:12px">${list.map(x=>snipCard(x.sn,x.m,!m,mods)).join('')}</div>
    ${list.length?`<div class="empty" id="snipNone" hidden>Kein Snippet passt zur Suche.</div>`:`<div class="empty">Noch keine Code-Snippets${m?' in diesem Modul':''}. Leg rechts dein erstes an: Code einfügen, Sprache wählen und in eigenen Worten erklären, was er macht.</div>`}</div>
   <div class="side2"><div class="panel"><h2 style="margin-bottom:8px">Neues Snippet</h2>${snipForm(null,mods,def)}</div>${starter}</div></div>`;
}
function codeView(b,m){b.innerHTML=snipLayout([m],m);bindSnips(b,[m])}
function viewCode(v){
  crumbs([{t:'Übersicht',go:'home'},{t:'Code-Sammlung'}]);
  const mods=allMods().map(x=>x.m);
  v.innerHTML=`<h1>Code-Sammlung</h1><p class="muted" style="margin:6px 0 18px">Alle Code-Snippets aus deinen Modulen an einem Ort. Im Modul findest du sie unter dem Reiter „Code-Snippets“.</p>`+(mods.length?snipLayout(mods,null):'<div class="empty">Leg zuerst einen Studiengang mit Modulen an.</div>');
  if(mods.length)bindSnips(v,mods);
}
function bindSnips(root,mods){
  if(window.hljs)root.querySelectorAll('.codeBox pre code').forEach(el=>{try{hljs.highlightElement(el)}catch(e){}});
  root.querySelectorAll('[data-copysnip]').forEach(b=>b.onclick=async()=>{const r=findSnip(b.dataset.copysnip);if(!r)return;const ok=await copyText(r.sn.code);b.textContent=ok?'Kopiert ✓':'Ging nicht';setTimeout(()=>{if(b.isConnected)b.textContent='Kopieren'},1600)});
  root.querySelectorAll('[data-editsnip]').forEach(b=>b.onclick=()=>{ui.editSnip=b.dataset.editsnip;render();setTimeout(()=>root.querySelector(`[data-snipform="${b.dataset.editsnip}"] [data-sf=code]`)?.focus(),0)});
  root.querySelectorAll('[data-delsnip]').forEach(b=>arm(b,'Löschen?',()=>{for(const k in SNIPS)SNIPS[k]=SNIPS[k].filter(x=>x.id!==b.dataset.delsnip);saveSnips();render()}));
  root.querySelectorAll('[data-snipmod]').forEach(b=>b.onclick=()=>{ui.modTab='code';go('module',b.dataset.snipmod)});
  root.querySelectorAll('[data-snipstarter]').forEach(b=>b.onclick=()=>{const id=b.dataset.snipstarter;const arr=(SNIPS[id]||=[]);const t=Date.now();STARTER.forEach((x,i)=>arr.push({id:uid(),created:t+i,updated:t+i,lang:'javascript',lesson:'',starter:true,...x}));saveSnips();render();status(STARTER.length+' Beispiele eingefügt')});
  root.querySelectorAll('[data-snipform]').forEach(f=>{
    const q=k=>f.querySelector(`[data-sf="${k}"]`);const ms=q('mod');
    if(ms)ms.onchange=()=>{q('lesson').innerHTML=lessonOpts(findMod(ms.value)?.m,'')};
    q('code').onkeydown=tabKey;
    const c=f.querySelector('[data-sfcancel]');if(c)c.onclick=()=>{ui.editSnip=null;render()};
    f.onsubmit=e=>{e.preventDefault();const title=q('title').value.trim(),code=q('code').value.replace(/\s+$/,'');
      if(!title||!code){f.querySelector('[data-sfmsg]').textContent='Titel und Code ausfüllen.';(title?q('code'):q('title')).focus();return}
      const modId=ms?ms.value:mods[0].id;const data={title,code,lang:q('lang').value,lesson:q('lesson').value,expl:q('expl').value.trim(),updated:Date.now()};
      ui.snipLang=data.lang;ui.snipMod=modId;const id=f.dataset.snipform;
      if(id){const r=findSnip(id);if(r){Object.assign(r.sn,data);if(r.m.id!==modId){SNIPS[r.m.id]=SNIPS[r.m.id].filter(x=>x!==r.sn);(SNIPS[modId]||=[]).push(r.sn)}}ui.editSnip=null}
      else (SNIPS[modId]||=[]).unshift({id:uid(),created:Date.now(),...data});
      document.activeElement?.blur();saveSnips();render()};
  });
  const s=root.querySelector('#snipSearch'),lf=root.querySelector('#snipLang');
  const filt=()=>{const t=(s?.value||'').toLowerCase().trim(),L=lf?.value||'';ui.snipQ=s?.value||'';ui.snipL=L;let n=0;
    root.querySelectorAll('article.snip').forEach(a=>{const ok=(!t||a.dataset.search.includes(t))&&(!L||a.dataset.lang===L);a.hidden=!ok;if(ok)n++});
    const em=root.querySelector('#snipNone');if(em)em.hidden=!!n};
  if(s)s.oninput=filt;if(lf)lf.onchange=filt;filt();
}
const STARTER=[
 {title:'Dynamische Typisierung',code:`let foo = 42;      // number
foo = 'bar';       // jetzt string
foo = true;        // jetzt boolean

console.log(typeof foo); // "boolean"`,expl:'JavaScript ist dynamisch typisiert: Beim Anlegen einer Variable schreibt man keinen Typ hin, und dieselbe Variable kann später einen Wert eines ganz anderen Typs bekommen. Der Wert selbst hat aber trotzdem immer einen Typ, den man mit typeof abfragen kann.'},
 {title:'Schwache Typisierung (automatische Umwandlung)',code:`"123" + 1   // "1231"  → + mit String hängt an
"123" - 1   // 122     → - rechnet, String wird zur Zahl
"5" * "2"   // 10
[] + []     // ""
[] + {}     // "[object Object]"
true + 1    // 2`,expl:'JavaScript ist schwach typisiert: Passen die Typen nicht zusammen, wandelt die Sprache sie automatisch um (Type Coercion), statt einen Fehler zu werfen. Beim Plus-Operator gewinnt der String und es wird verkettet, bei Minus, Mal und Geteilt wird dagegen in Zahlen umgewandelt. Das führt leicht zu Fehlern, deshalb Eingaben bewusst mit Number() oder String() umwandeln.'},
 {title:'== und === vergleichen',code:`0 == '0'           // true  (Typ wird umgewandelt)
0 === '0'          // false (number ≠ string)

null == undefined  // true
null === undefined // false

'' == 0            // true  … überraschend!
'' === 0           // false`,expl:'Der doppelte Vergleich == wandelt beide Seiten vorher in denselben Typ um (lose Gleichheit) und liefert deshalb manchmal überraschende Ergebnisse. Der dreifache Vergleich === prüft Wert und Typ ohne Umwandlung (strikte Gleichheit). Faustregel aus der Vorlesung: immer === und !== verwenden.'},
 {title:'Objekte, Destructuring und Spread',code:`const person = {
  name: 'Anna',
  alter: 22,
  gruessen() { return 'Hallo, ich bin ' + this.name; }
};

person.alter = 23;            // Eigenschaft ändern
person['stadt'] = 'Innsbruck'; // neue Eigenschaft
console.log(person.gruessen());

const { name, alter } = person;     // Destructuring
const kopie = { ...person, alter: 24 }; // Spread: Kopie mit Änderung
const liste = [1, 2, 3];
const neu = [...liste, 4];          // [1, 2, 3, 4]`,expl:'Ein Objekt sammelt zusammengehörige Werte als Schlüssel-Wert-Paare und kann auch Funktionen (Methoden) enthalten. Mit Destructuring zieht man einzelne Eigenschaften direkt in Variablen, mit dem Spread-Operator ... kopiert man Objekte oder Arrays und kann dabei Werte ergänzen oder überschreiben. In React Native begegnet dir das ständig, zum Beispiel bei const [wert, setWert] = useState(\'\').'},
 {title:'Value und Reference',code:`// Primitive Werte werden kopiert (by value)
let a = 5;
let b = a;
b = 10;
console.log(a); // 5  → a bleibt gleich

// Objekte und Arrays werden per Referenz weitergegeben
const o1 = { punkte: 1 };
const o2 = o1;     // gleiche Referenz, kein neues Objekt
o2.punkte = 99;
console.log(o1.punkte); // 99 → beide zeigen auf dasselbe Objekt

const o3 = { ...o1 };   // echte (flache) Kopie
o3.punkte = 0;
console.log(o1.punkte); // 99

console.log({ x: 1 } === { x: 1 }); // false: zwei verschiedene Objekte`,expl:'Primitive Typen wie number, string und boolean werden beim Zuweisen kopiert, Änderungen an der Kopie betreffen das Original nicht. Objekte und Arrays dagegen liegen nur einmal im Speicher, und die Variable hält eine Referenz darauf. Wer so eine Referenz weitergibt und dann etwas ändert, ändert das Original mit. Eine Kopie bekommt man mit Spread (flach) oder structuredClone() (tief). Deshalb liefert auch der Vergleich zweier gleich aussehender Objekte false.'},
 {title:'Klassen und Vererbung',code:`class Tier {
  constructor(name) {
    this.name = name;
  }
  vorstellen() {
    return \`Ich bin \${this.name}\`;
  }
}

class Hund extends Tier {
  bellen() {
    console.log('Wuff');
  }
}

const bello = new Hund('Bello');
bello.bellen();                  // "Wuff"
console.log(bello.vorstellen()); // "Ich bin Bello"`,expl:'Mit class legt man eine Vorlage für Objekte an, der constructor wird beim Erzeugen mit new aufgerufen. Mit extends erbt eine Klasse alle Methoden einer anderen und kann eigene ergänzen. Unter der Haube arbeitet JavaScript prototypenbasiert: class ist nur eine bequemere Schreibweise für Prototypen.'},
 {title:'Funktionen als First-Class Citizens',code:`function doppelt(n) {
  return n * 2;
}

const f = doppelt;           // Funktion in Variable speichern
console.log(f(4));           // 8

[1, 2, 3].map(doppelt);      // [2, 4, 6] → als Argument übergeben

function macheMultiplikator(faktor) {
  return n => n * faktor;    // Funktion als Rückgabewert
}
const mal3 = macheMultiplikator(3);
console.log(mal3(5));        // 15`,expl:'In JavaScript sind Funktionen ganz normale Werte: Man kann sie in Variablen speichern, anderen Funktionen als Argument übergeben (Callback, etwa bei map, filter oder einem onPress-Handler) und auch als Ergebnis zurückgeben. Funktionen, die andere Funktionen entgegennehmen oder liefern, heißen Higher-Order Functions.'},
 {title:'Arrow Functions',code:`// klassisch
function summe(a, b) {
  return a + b;
}

// als Arrow Function
const summe2 = (a, b) => a + b;   // ein Ausdruck: return entfällt
const quadrat = x => x * x;        // ein Parameter: Klammern optional
const hallo = () => 'Hallo!';      // kein Parameter: leere Klammern
const mitBlock = (a, b) => {       // mehrere Zeilen: {} und return
  const s = a + b;
  return s * 2;
};

[1, 2, 3, 4].filter(n => n % 2 === 0); // [2, 4]`,expl:'Arrow Functions sind eine kurze Schreibweise für Funktionen. Besteht der Körper nur aus einem Ausdruck, wird dessen Ergebnis automatisch zurückgegeben. Ein wichtiger Unterschied: Arrow Functions haben kein eigenes this, sondern übernehmen es aus der Umgebung. In React Native schreibt man Komponenten und Event-Handler meist als Arrow Functions.'}
];

/* ---------- learn mode ---------- */
let L=null;
function startLearn(spec){
  const [k,id]=spec.split(':');const pool=[];
  const push=(m,f)=>(CARDS[m.id]||[]).forEach(c=>{if(!f||f(c))pool.push({c,m})});
  const weak=c=>(c.box||1)<=2;
  if(k==='mod'||k==='modweak'){const r=findMod(id);if(r)push(r.m,k==='modweak'?weak:null)}
  if(k==='sem'||k==='semweak'){const s=findSem(id)?.s;s?.modules.forEach(m=>push(m,k==='semweak'?weak:null))}
  if(k==='les'){const r=findLes(id);if(r)push(r.m,c=>c.lesson===id)}
  if(k==='all')allMods().forEach(({m})=>push(m));
  if(!pool.length){status('Noch keine Karteikarten');return}
  pool.forEach(x=>x.r=Math.random());
  pool.sort((a,b)=>(a.c.box||1)-(b.c.box||1)||(a.c.seen||0)-(b.c.seen||0)||a.r-b.r);
  L={pool,i:0,show:false,ok:0,bad:0};closeSide();drawLearn();
}
function drawLearn(){
  const el=$('learn');if(!L){el.hidden=true;el.innerHTML='';return}el.hidden=false;
  if(L.i>=L.pool.length){el.innerHTML=`<div class="learn"><div class="flash" style="align-items:center;justify-content:center;text-align:center"><h1>Runde geschafft</h1><p style="font-size:18px">${L.ok} gewusst, ${L.bad} noch nicht.</p><div class="row" style="justify-content:center"><button class="btn" id="lAgain">Nicht gewusste wiederholen</button><button class="btn ghost" id="lClose">Fertig</button></div></div></div>`;
    $('lClose').onclick=()=>{L=null;drawLearn();render()};const miss=L.pool.filter(x=>x.miss);$('lAgain').disabled=!miss.length;$('lAgain').onclick=()=>{L={pool:miss.map(x=>({c:x.c,m:x.m})),i:0,show:false,ok:0,bad:0};drawLearn()};return}
  const {c,m}=L.pool[L.i];const li=m.lessons.findIndex(l=>l.id===c.lesson);
  el.innerHTML=`<div class="learn"><div class="row" style="justify-content:space-between"><span class="muted">Karte ${L.i+1} von ${L.pool.length} · ${L.ok} ✓ ${L.bad} ✗</span><button class="btn ghost small" id="lClose">Beenden</button></div>
   <div class="flash"><span class="edge" style="background:${esc(m.color)}"></span><span class="lab">${esc(m.title)}${li>=0?' · Lesson '+(li+1):''} · Fach ${c.box||1}</span><div class="qq">${esc(c.q)}</div>${L.show?`<div class="aa">${esc(c.a)}</div>`:''}
   <div class="learnBtns">${L.show?`<button class="btn bad" id="lNo">Nicht gewusst</button><button class="btn ok" id="lYes">Gewusst</button>`:`<button class="btn" id="lShow">Antwort zeigen</button>`}</div></div>
   <p class="muted" style="text-align:center;font-size:13px;margin:10px 0 0">Tastatur: Leertaste zeigt die Antwort, 1 = nicht gewusst, 2 = gewusst</p></div>`;
  $('lClose').onclick=()=>{L=null;drawLearn();render()};
  if(L.show){$('lNo').onclick=()=>answer(false);$('lYes').onclick=()=>answer(true)}else $('lShow').onclick=()=>{L.show=true;drawLearn()};
}
function answer(ok){const it=L.pool[L.i];const c=it.c;c.box=ok?Math.min(5,(c.box||1)+1):1;c.seen=Date.now();if(ok){c.ok=(c.ok||0)+1;L.ok++}else{c.bad=(c.bad||0)+1;L.bad++;it.miss=true}
  saveCards();L.i++;L.show=false;drawLearn()}
document.addEventListener('keydown',e=>{if(!L)return;if(e.key==='Escape'){L=null;drawLearn();render();return}if(L.i>=L.pool.length)return;if(e.key===' '&&!L.show){e.preventDefault();L.show=true;drawLearn()}else if(L.show&&e.key==='1')answer(false);else if(L.show&&e.key==='2')answer(true)});

/* ---------- confirm-in-page ---------- */
function arm(btn,label,fn){if(!btn)return;const t0=btn.textContent;btn.onclick=()=>{if(btn.dataset.armed){fn();return}btn.dataset.armed=1;btn.textContent=label;btn.classList.add('bad');btn.style.color='#fff';setTimeout(()=>{delete btn.dataset.armed;btn.textContent=t0;btn.classList.remove('bad');btn.style.color=''},3500)}}

/* ---------- global events ---------- */
document.addEventListener('click',e=>{
  const t=e.target.closest('[data-delles],[data-go],[data-mod],[data-les],[data-sem],[data-addsem],[data-addmod],[data-mtab],[data-file],[data-deltodo],[data-dellink],[data-delcard],[data-delev],[data-day],[data-learn],#learnAll');if(!t||!S)return;
  const d=t.dataset;
  if(t.id==='learnAll')return startLearn('all:x');
  if(d.go){e.preventDefault();return go(d.go,d.id)}
  if(d.addsem){const pr=S.programs.find(x=>x.id===d.addsem);pr.semesters.push({id:uid(),nr:pr.semesters.length+1,modules:[]});saveS(0);return render()}
  if(d.addmod){const s=findSem(d.addmod).s;const m=newModule('Neues Modul',allMods().length);s.modules.push(m);ui.modTab='lessons';saveS(0);go('module',m.id);setTimeout(()=>$('renMod')?.click(),50);return}
  if(d.mod){ui.modTab='lessons';ui.cardFilter='';return go('module',d.mod)}
  if(d.delles){e.stopPropagation();if(!t.dataset.armed){t.dataset.armed=1;t.textContent='Löschen?';t.style.cssText='background:var(--bad);color:#fff;font-weight:600;font-size:13px';setTimeout(()=>{if(t.isConnected){delete t.dataset.armed;t.textContent='✕';t.style.cssText=''}},3500);return}
    const r=findLes(d.delles);if(r){r.l.files.forEach(f=>{IDB.del('files',f.id).catch(()=>{});Sync.remove(f.id)});delete NOTES[r.l.id];(CARDS[r.m.id]||[]).forEach(c=>{if(c.lesson===r.l.id)c.lesson=''});r.m.lessons=r.m.lessons.filter(x=>x!==r.l);saveS(0);saveNote();saveCards()}return render()}
  if(d.les){e.preventDefault();return go('lesson',d.les)}
  if(d.sem){ui['open_'+d.sem]=!ui['open_'+d.sem];return renderSide()}
  if(d.mtab){ui.modTab=d.mtab;return render()}
  if(d.file){ui.file[route.id]=d.file;return render()}
  if(d.deltodo){const r=findLes(route.id);r.l.todos=r.l.todos.filter(x=>x.id!==d.deltodo);saveS();return render()}
  if(d.dellink){const r=findLes(route.id);r.l.links=r.l.links.filter(x=>x.id!==d.dellink);saveS();return render()}
  if(d.delcard){if(!t.dataset.armed){t.dataset.armed=1;t.textContent='Löschen?';t.style.cssText='background:var(--bad);color:#fff;font-size:12px;font-weight:600';setTimeout(()=>{if(t.isConnected){delete t.dataset.armed;t.textContent='✕';t.style.cssText=''}},3500);return}
    for(const k in CARDS)CARDS[k]=CARDS[k].filter(c=>c.id!==d.delcard);saveCards();return render()}
  if(d.delev){e.preventDefault();S.events=(S.events||[]).filter(x=>x.id!==d.delev);saveS(0);return render()}
  if(d.day){ui.calSel=d.day;const dd=parseD(d.day);if(dd.getMonth()!==ui.calMonth?.getMonth())ui.calMonth=new Date(dd.getFullYear(),dd.getMonth(),1);return render()}
  if(d.learn)return startLearn(d.learn);
});
document.addEventListener('change',e=>{const d=e.target.dataset;if(!d||!d.todo)return;const [lid,tid]=d.todo.split('|');const r=findLes(lid);const t=r?.l.todos.find(x=>x.id===tid);if(!t)return;t.done=e.target.checked;saveS();setTimeout(render,route.v==='home'?350:0)});
document.addEventListener('focusout',()=>setTimeout(()=>{if(renderLater&&!isTyping())render()},0));
function closeSide(){$('side').classList.remove('open');$('scrim').classList.remove('open')}
$('menuBtn').onclick=()=>{$('side').classList.add('open');$('scrim').classList.add('open')};
$('scrim').onclick=closeSide;
window.addEventListener('hashchange',()=>{route=readHash();render()});
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installEvt=e;renderSide()});
window.addEventListener('appinstalled',()=>{installEvt=null;renderSide()});

/* ---------- Updates ---------- */
const VERSION='15';
async function checkUpdate(){
  try{const r=await fetch('version.json?t='+Date.now(),{cache:'no-store'});if(!r.ok)return;const j=await r.json();
    if(j.v&&j.v!==VERSION&&!$('updBar')){const d=document.createElement('div');d.id='updBar';d.className='updBar';d.innerHTML='<span>Es gibt eine neue Version vom Studienbuch.</span><button class="btn small" id="updGo">Jetzt laden</button>';document.body.appendChild(d);
      $('updGo').onclick=async()=>{try{const rs=await navigator.serviceWorker?.getRegistrations?.();for(const x of rs||[])await x.update();const ks=await caches.keys();for(const k of ks)await caches.delete(k)}catch(e){}location.reload()}}
  }catch(e){}
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')checkUpdate()});
setInterval(checkUpdate,10*60000);

/* ---------- boot ---------- */
async function boot(){
  route=readHash();
  try{
    S=await IDB.get('kv','struktur');NOTES=(await IDB.get('kv','notes'))||{};CARDS=(await IDB.get('kv','cards'))||{};INK=(await IDB.get('kv','ink'))||{};SNIPS=(await IDB.get('kv','snips'))||{};
    if(!S){S=newStructure();await IDB.put('kv','struktur',S)}else S=migrate(S);
    S.events||=[];status('Auf diesem Gerät gespeichert');
  }catch(e){S=S||newStructure();status('Speichern nicht möglich (privates Fenster?)',true)}
  loaded=true;render();
  await Sync.init();if(!Sync.user)status(Sync.sb?'Nicht angemeldet: nur auf diesem Gerät':'Auf diesem Gerät gespeichert');
  try{navigator.storage?.persist?.()}catch(e){}
  checkUpdate();
  if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('sw.js').catch(()=>{});
}
boot();
}
