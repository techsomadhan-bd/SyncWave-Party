const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','access-control-allow-origin':'*','access-control-allow-headers':'content-type,authorization','access-control-allow-methods':'GET,POST,OPTIONS'}});
const id=()=>crypto.randomUUID().replaceAll('-','').slice(0,16).toUpperCase();
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
const aggregateActivity=sessions=>{const active=Object.values(sessions||{}).map(s=>s.activity||'muted');return ['video','voice','music','muted'].find(x=>active.includes(x))||'muted'};
async function actor(env,name,cls='PARTY_HUB'){return env[cls].get(env[cls].idFromName(name))}
export default {
 async fetch(req,env){
  const url=new URL(req.url);if(req.method==='OPTIONS')return json({ok:true});
  if(!url.pathname.startsWith('/api/'))return json({error:'Not found'},404);
  if(url.pathname==='/api/health'){try{const dir=await actor(env,'health-check-directory','DIRECTORY');const directoryHealth=await dir.fetch('https://directory/list');const hub=await actor(env,'health-check-party-hub','PARTY_HUB');const partyHealth=await hub.fetch('https://party/health');if(!directoryHealth.ok||!partyHealth.ok)throw new Error('Durable Object health check failed');return json({ok:true,service:'SyncWave Party API',version:1,durableObjects:{directory:true,partyHub:true}})}catch(error){return json({ok:false,service:'SyncWave Party API',error:'Backend storage unavailable'},503)}}
  if(url.pathname==='/api/lookup'&&req.method==='GET'){const code=(url.searchParams.get('code')||'').toUpperCase();if(!/^[A-Z0-9]{8}$/.test(code))return json({error:'Invalid party code'},400);const dir=await actor(env,'public-directory','DIRECTORY');return dir.fetch('https://directory/lookup?code='+encodeURIComponent(code));}
  if(url.pathname==='/api/parties'&&req.method==='GET'){const dir=await actor(env,'public-directory','DIRECTORY');return dir.fetch('https://directory/list');}
  if(url.pathname==='/api/parties'&&req.method==='POST'){
   let body;try{body=await req.json()}catch{return json({error:'Invalid JSON'},400)}
   const partyId=id(),partyCode=id().slice(0,8),ownerToken=token(),ownerSession=token(),linkToken=token().slice(0,24),qrToken=token().slice(0,24);
   const peerId=String(body.peerId||'');if(!/^wave-[a-z0-9]{6}$/i.test(peerId))return json({error:'Invalid peer ID'},400);
   const data={id:partyId,code:partyCode,peerId,name:String(body.name||'My Party').slice(0,48),ownerToken,ownerSession,linkToken,qrToken,visibility:body.visibility==='public'?'public':'private',join:{code:true,link:true,qr:true},approval:false,createdAt:Date.now(),memberCount:1,activity:'muted'};
   const hub=await actor(env,partyId);const init=await hub.fetch('https://party/init',{method:'POST',body:JSON.stringify(data)});
   if(!init.ok)return json({error:'Could not create party'},500);
   const dir=await actor(env,'public-directory','DIRECTORY');await dir.fetch('https://directory/upsert',{method:'POST',body:JSON.stringify(data)});
   return json({id:partyId,code:partyCode,ownerToken,ownerSession,linkToken,qrToken,party:{id:partyId,code:partyCode,peerId,name:data.name,visibility:data.visibility,memberCount:1,activity:'muted'}},201);
  }
  const match=url.pathname.match(/^\/api\/parties\/([A-Z0-9]+)(?:\/(settings|preview|join|presence|leave|validate))?$/i);if(!match)return json({error:'Not found'},404);
  const [,partyId,action='preview']=match;const hub=await actor(env,partyId);
  const forwarded=new Request('https://party/'+action+url.search,req);return hub.fetch(forwarded);
 }
};
export class PartyHub {
 constructor(state,env){this.state=state;this.env=env}
 async fetch(req){
  const url=new URL(req.url),path=url.pathname.replace(/^\//,'');
  let p=await this.state.storage.get('party');
  if(path==='health'&&req.method==='GET')return json({ok:true,storage:true});
  if(path==='init'&&req.method==='POST'){if(p)return json({error:'Exists'},409);p=await req.json();await this.state.storage.put('party',p);await this.state.storage.put('sessions',{[p.ownerSession]:{name:'Host',joinedAt:Date.now(),lastSeen:Date.now(),owner:true}});return json({ok:true})}
  if(!p)return json({error:'Party not found'},404);
  const auth=req.headers.get('authorization')||'',owner=auth==='Bearer '+p.ownerToken;
  if(path==='preview'&&req.method==='GET'){
   const method=url.searchParams.get('method')||'code',value=url.searchParams.get('value')||'';
   if(p.visibility==='private'){
    const allowed=p.join?.[method]===true;
    const valid=method==='code'?value.toUpperCase()===p.code:method==='link'?value===p.linkToken:method==='qr'?value===p.qrToken:false;
    if(!allowed||!valid)return json({error:'This party is private or this invite method is disabled'},403);
   }else if(method!=='public'&&method!=='code'&&method!=='link'&&method!=='qr')return json({error:'Invalid join method'},400);
   else if(method!=='public'&&p.join?.[method]===false)return json({error:'This invite method is disabled'},403);
   return json({id:p.id,code:p.join?.code===true?p.code:null,peerId:p.peerId,name:p.name,visibility:p.visibility,memberCount:p.memberCount||0,activity:p.activity||'muted',approval:!!p.approval,locked:!!p.locked});
  }
  if(path==='settings'&&req.method==='POST'){
   if(!owner)return json({error:'Owner authorization required'},403);
   const b=await req.json();if(typeof b.name==='string')p.name=b.name.slice(0,48);if(['public','private'].includes(b.visibility))p.visibility=b.visibility;
   if(b.join&&typeof b.join==='object')for(const k of ['code','link','qr'])if(typeof b.join[k]==='boolean')p.join[k]=b.join[k];
   if(typeof b.approval==='boolean')p.approval=b.approval;if(typeof b.locked==='boolean')p.locked=b.locked;
   await this.state.storage.put('party',p);const dir=await actor(this.env,'public-directory','DIRECTORY');await dir.fetch('https://directory/upsert',{method:'POST',body:JSON.stringify(p)});return json({ok:true});
  }
  if(path==='join'&&req.method==='POST'){
   const b=await req.json(),method=b.method||'code',value=String(b.value||'');
   if(p.visibility==='private'){
    const valid=method==='code'?value.toUpperCase()===p.code:method==='link'?value===p.linkToken:method==='qr'?value===p.qrToken:false;
    if(!p.join?.[method]||!valid)return json({error:'Join method disabled or invalid invite'},403);
   }else if(method!=='public'&&p.join?.[method]===false)return json({error:'Join method disabled'},403);
   const session=token(),now=Date.now();let sessions=(await this.state.storage.get('sessions'))||{};for(const [key,value] of Object.entries(sessions))if(now-(value.lastSeen||value.joinedAt||0)>90000)delete sessions[key];sessions[session]={name:String(b.name||'Guest').slice(0,24),method,activity:'muted',joinedAt:now,lastSeen:now};await this.state.storage.put('sessions',sessions);p.memberCount=Object.keys(sessions).length;p.activity=aggregateActivity(sessions);await this.state.storage.put('party',p);const dir=await actor(this.env,'public-directory','DIRECTORY');await dir.fetch('https://directory/upsert',{method:'POST',body:JSON.stringify(p)});
   return json({ok:true,session,peerId:p.peerId,invites:{link:p.join?.link?p.linkToken:null,qr:p.join?.qr?p.qrToken:null},party:{id:p.id,code:p.join?.code===true?p.code:null,peerId:p.peerId,name:p.name,memberCount:p.memberCount}});
  }
  if(path==='validate'&&req.method==='POST'){const b=await req.json(),now=Date.now(),sessions=(await this.state.storage.get('sessions'))||{};for(const [key,value] of Object.entries(sessions))if(now-(value.lastSeen||value.joinedAt||0)>90000)delete sessions[key];const session=sessions[b.session];if(!session)return json({valid:false},403);if(session.method==='public'&&p.visibility!=='public')return json({valid:false,reason:'Party is no longer public'},403);if(session.method&&session.method!=='public'&&p.join?.[session.method]!==true)return json({valid:false,reason:'Invite method disabled'},403);session.lastSeen=now;await this.state.storage.put('sessions',sessions);return json({valid:true,name:session.name})}
  if(path==='presence'&&req.method==='POST'){const b=await req.json();if(!b.session)return json({error:'Session required'},401);const now=Date.now(),sessions=(await this.state.storage.get('sessions'))||{};for(const [key,value] of Object.entries(sessions))if(now-(value.lastSeen||value.joinedAt||0)>90000)delete sessions[key];if(!sessions[b.session])return json({error:'Invalid session'},401);sessions[b.session].lastSeen=now;if(typeof b.activity==='string'&&['muted','music','voice','video'].includes(b.activity))sessions[b.session].activity=b.activity;p.memberCount=Object.keys(sessions).length;p.activity=aggregateActivity(sessions);await this.state.storage.put('sessions',sessions);await this.state.storage.put('party',p);const dir=await actor(this.env,'public-directory','DIRECTORY');await dir.fetch('https://directory/upsert',{method:'POST',body:JSON.stringify(p)});return json({ok:true,memberCount:p.memberCount})}
  if(path==='leave'&&req.method==='POST'){const b=await req.json(),sessions=(await this.state.storage.get('sessions'))||{};delete sessions[b.session];await this.state.storage.put('sessions',sessions);p.memberCount=Object.keys(sessions).length;p.activity=aggregateActivity(sessions);await this.state.storage.put('party',p);const dir=await actor(this.env,'public-directory','DIRECTORY');await dir.fetch('https://directory/upsert',{method:'POST',body:JSON.stringify(p)});return json({ok:true})}
  return json({error:'Method not allowed'},405);
 }
}
export class PartyDirectory {
 constructor(state){this.state=state}
 async fetch(req){const url=new URL(req.url);if(url.pathname.endsWith('/list')){const all=(await this.state.storage.get('parties'))||{};const now=Date.now();return json(Object.values(all).filter(p=>p.visibility==='public'&&now-p.updatedAt<90000).sort((a,b)=>(b.memberCount||0)-(a.memberCount||0)).slice(0,100).map(({id,peerId,name,memberCount,activity})=>({id,peerId,name,memberCount,activity})))}
 if(url.pathname.endsWith('/lookup')){const code=(url.searchParams.get('code')||'').toUpperCase(),codes=(await this.state.storage.get('codes'))||{},partyId=codes[code];if(!partyId)return json({error:'Party not found'},404);const all=(await this.state.storage.get('parties'))||{},p=all[partyId];if(!p)return json({error:'Party not found'},404);if(p.join?.code!==true)return json({error:'Party Code joining is disabled'},403);return json({id:p.id,peerId:p.peerId,name:p.name,visibility:p.visibility})}
 if(url.pathname.endsWith('/upsert')&&req.method==='POST'){const p=await req.json(),all=(await this.state.storage.get('parties'))||{},codes=(await this.state.storage.get('codes'))||{};all[p.id]={id:p.id,code:p.code,peerId:p.peerId,name:p.name,visibility:p.visibility,memberCount:p.memberCount||0,activity:p.activity||'muted',updatedAt:Date.now()};if(p.code)codes[p.code]=p.id;await this.state.storage.put('parties',all);await this.state.storage.put('codes',codes);return json({ok:true})}return json({error:'Not found'},404)}
}
