import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path: string[] }> };
type SQL = NeonQueryFunction<false,false>;
type Actor = { id: string; name: string; role: string; must_change_password: boolean };
const out = (data: unknown, status=200) => NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
const fail = (message:string,status=400,code?:string) => out({success:false,message,...(code?{code}:{})},status);
const uuid = z.string().uuid();
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const timeOnly = /^([01]\d|2[0-3]):[0-5]\d$/;
const day = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const currentTime = () => new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
const schedule = {timeZone:'Asia/Kolkata',checkInOpensAt:'10:00',checkInClosesAt:'10:30',halfDayOpensAt:'14:00',halfDayClosesAt:'14:30',lateAfter:'10:20',dayEndsAt:'18:30',minWorkHours:8,maxWorkHours:12,fullDayHours:8,halfDayHours:4,reviewDayTypeOptions:['full_day','half_day','absent']};
const int = (s:string|null, fallback:number, max=500) => Math.max(1,Math.min(max,Math.floor(Number(s)||fallback)));
const count = (v:unknown)=>Number(v||0);
const dateOk=(s:unknown):s is string=>typeof s==='string'&&isoDay.test(s)&&!Number.isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const gps=z.object({latitude:z.number().min(-90).max(90),longitude:z.number().min(-180).max(180),accuracy:z.number().min(0).max(100000).optional()});
const str=z.string().trim().max(3000);
const short=z.string().trim().min(1).max(254);
const email=z.string().trim().email().max(254).transform(s=>s.toLowerCase());
const tags=z.array(z.string().trim().max(120)).max(100).default([]);
const contact=z.object({name:short,email,phone:short,categories:z.array(z.enum(['vendor','partner','donor','volunteer'])).max(4).default([]),vendorTypes:tags,gstNumber:str.optional(),panNumber:str.optional(),registeredAddress:str.optional(),company:str.optional(),position:str.optional(),address:str.optional(),notes:str.optional(),tags});
const partner=z.object({name:short,email,phone:short,address:z.object({street:short,city:short,state:short,zipCode:short,country:short}),contactPerson:str.optional(),designation:str.optional(),category:z.enum(['corporate','government','educational_institute','ngo','other']),partnerType:z.enum(['regular','wholesale','vip']).default('regular'),panNumber:str.optional(),gstNumber:str.optional(),taxId:str.optional(),notes:str.optional(),active:z.boolean().default(true),tags,creditLimit:z.number().nonnegative().finite().default(5000),creditStatus:z.enum(['good','review','hold']).default('good')});
type Row=Record<string,any>;
function rec(r:Row):Row{return {...r.data,_id:r.id,createdBy:r.created_by,createdAt:r.created_at,updatedAt:r.updated_at};}
function attendance(r:Row){return {_id:r.id,date:r.day,checkIn:r.check_in,checkOut:r.check_out,status:r.status,approvalStatus:r.approval_status,punctuality:r.punctuality,dayType:r.day_type,notes:r.notes,rejectionReason:r.rejection_reason,locationVerified:false,entrySource:'web',totalHours:r.check_in&&r.check_out?Math.max(0,(Date.parse(r.check_out)-Date.parse(r.check_in))/3600000):0,breakTime:0,createdAt:r.created_at,updatedAt:r.updated_at,teamMember:{_id:r.user_id,firstName:r.name||'',lastName:'',teamMemberId:r.username||''}};}
async function actor(sql:SQL,req:NextRequest):Promise<Actor|null>{
 const token=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];if(!token)return null;
 const hash=createHash('sha256').update(token).digest('hex');
 const rows=await sql`WITH touched AS (UPDATE karyam_sessions SET last_seen_at=now() WHERE token_hash=${hash} AND expires_at>now() AND last_seen_at>now()-interval '30 minutes' RETURNING user_id)
 SELECT u.id,u.name,u.role,u.must_change_password FROM karyam_users u JOIN touched t ON t.user_id=u.id WHERE u.status='active'`;
 return (rows[0] as Actor|undefined)||null;
}
async function log(sql:SQL,a:Actor,action:string,resource:string,details:string){await sql`INSERT INTO karyam_activity(user_id,action,resource,details,status) VALUES(${a.id},${action},${resource},${details},'success')`;}
async function listAttendance(sql:SQL, a:Actor, from:string|null,to:string|null,member:string|null,status:string|null,onlyMine=false){
 if((from&&!dateOk(from))||(to&&!dateOk(to))||(member&&!uuid.safeParse(member).success))return null;
 return (await sql`SELECT a.*,u.name,u.username FROM karyam_attendance a JOIN karyam_users u ON a.user_id=u.id
 WHERE (${from}::date IS NULL OR a.day>=${from}::date) AND (${to}::date IS NULL OR a.day<=${to}::date)
 AND (${onlyMine?a.id:member}::uuid IS NULL OR a.user_id=${onlyMine?a.id:member}::uuid)
 AND (${status}::text IS NULL OR a.status=${status}) ORDER BY a.day DESC,a.check_in DESC LIMIT 5000`).map(attendance);
}
function paginate<T>(data:T[],page:number,limit:number){return {data:data.slice((page-1)*limit,page*limit),pagination:{total:data.length,page,limit,pages:Math.ceil(data.length/limit),totalPages:Math.ceil(data.length/limit),hasNext:page*limit<data.length,hasPrev:page>1}};}
async function attendanceOps(sql:SQL,a:Actor,req:NextRequest,parts:string[]){
 const method=req.method, sub=parts[1]||'', id=parts[1]||'', action=parts[2]||'', q=req.nextUrl.searchParams;
 const today=day(), now=currentTime();
 if(method==='GET'){
  if(sub==='settings')return out(schedule);
  if(sub==='today'){const r=await sql`SELECT a.*,u.name,u.username FROM karyam_attendance a JOIN karyam_users u ON a.user_id=u.id WHERE a.user_id=${a.id} AND a.day=${today}::date`;return out(r[0]?attendance(r[0]):null);}
  if(sub==='my-attendance'){const rows=await listAttendance(sql,a,null,null,null,null,true);return out(rows?.slice(0,90)||[]);}
  if(a.role!=='root')return fail('Not authorized',403);
  if(sub==='today-stats'){const records=await listAttendance(sql,a,today,today,null,null)||[];const u=await sql`SELECT count(*) AS total FROM karyam_users WHERE status='active'`;const hours=records.reduce((s,r)=>s+r.totalHours,0);return out({totalTeamMembers:count(u[0]?.total),presentToday:records.filter(r=>r.checkIn).length,lateArrivals:records.filter(r=>r.status==='late').length,totalHours:hours,avgHours:records.length?hours/records.length:0,attendanceRecords:records});}
  if(sub==='pending-approvals'){const rows=await sql`SELECT a.*,u.name,u.username FROM karyam_attendance a JOIN karyam_users u ON a.user_id=u.id WHERE a.approval_status='pending' ORDER BY day DESC`;return out(rows.map(attendance));}
  if(sub==='stats'){const month=Number(q.get('month')),year=Number(q.get('year'));if(!Number.isInteger(year)||!Number.isInteger(month)||year<2000||year>2100||month<1||month>12)return fail('Valid month and year required');const from=String(year)+'-'+String(month).padStart(2,'0')+'-01';const to=new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);const rows=await listAttendance(sql,a,from,to,q.get('teamMemberId'),null);if(!rows)return fail('Invalid filters');const hours=rows.reduce((s,r)=>s+r.totalHours,0);return out({totalDays:rows.length,presentDays:rows.filter(r=>r.status==='present').length,lateDays:rows.filter(r=>r.status==='late').length,halfDays:rows.filter(r=>r.status==='half-day').length,totalHours:hours,averageHours:rows.length?hours/rows.length:0});}
  if(!sub){const rows=await listAttendance(sql,a,q.get('startDate'),q.get('endDate'),q.get('teamMember'),q.get('status'));if(!rows)return fail('Invalid filters');return out(q.has('page')?paginate(rows,int(q.get('page'),1,100000),int(q.get('limit'),20)):rows);}
  if(uuid.safeParse(id).success){const r=await sql`SELECT a.*,u.name,u.username FROM karyam_attendance a JOIN karyam_users u ON a.user_id=u.id WHERE a.id=${id}`;return r[0]?out(attendance(r[0])):fail('Attendance not found',404);}
 }
 if(method==='POST'&&(sub==='checkin'||sub==='checkout')){
  const b=await req.json().catch(()=>null);if(!b)return fail('Invalid request');
  if(b.teamMember&&b.teamMember!==a.id)return fail('Only your own attendance can be clocked',403);
  const loc=b.gpsLocation?gps.safeParse(b.gpsLocation):null;if(loc&&!loc.success)return fail('Invalid location');
  const location=loc?.success?JSON.stringify(loc.data):null;
  if(sub==='checkin'){
   if(now<schedule.checkInOpensAt&&!String(b.earlyCheckInReason||'').trim())return fail('Please provide a reason for starting early.',400,'EARLY_CHECK_IN_REASON_REQUIRED');
   const punctuality=now<schedule.checkInOpensAt?'early':now>schedule.lateAfter?'late':'on_time';
   const notes=String(b.earlyCheckInReason||'').slice(0,1000);
   const r=await sql`INSERT INTO karyam_attendance(user_id,day,check_in,status,punctuality,approval_status,check_in_location,notes)
   VALUES(${a.id},${today}::date,now(),${punctuality==='late'?'late':'present'},${punctuality},'pending',${location}::jsonb,${notes}) ON CONFLICT(user_id,day) DO NOTHING RETURNING *`;
   if(!r[0])return fail('Attendance already recorded for today.',409);
   await log(sql,a,'create','attendance','Checked in');return out(attendance({...r[0],name:a.name}),201);
  }
  const field=now<schedule.dayEndsAt?'earlyCheckOutReason':now>schedule.dayEndsAt?'lateCheckOutReason':null;
  if(field&&!String(b[field]||'').trim())return fail('Please provide a reason for this checkout time.',400,field==='earlyCheckOutReason'?'EARLY_CHECK_OUT_REASON_REQUIRED':'LATE_CHECK_OUT_REASON_REQUIRED');
  const note=field?String(b[field]).slice(0,1000):'';
  const r=await sql`UPDATE karyam_attendance SET check_out=now(),check_out_location=${location}::jsonb,updated_at=now(),approval_status='pending',
  notes=concat_ws(' | ',NULLIF(notes,''),NULLIF(${note},'')),day_type=CASE WHEN now()-check_in>=interval '8 hours' THEN 'full_day' WHEN now()-check_in>=interval '4 hours' THEN 'half_day' ELSE 'needs_review' END
  WHERE user_id=${a.id} AND day=${today}::date AND check_in IS NOT NULL AND check_out IS NULL RETURNING *`;
  if(!r[0])return fail('No open check-in for today.',409);
  await log(sql,a,'update','attendance','Checked out');return out(attendance({...r[0],name:a.name}));
 }
 if(a.role!=='root')return fail('Not authorized',403);
 if(method==='PATCH'&&uuid.safeParse(id).success&&['approve','reject'].includes(action)){
  const b=await req.json().catch(()=>({}));const reason=String(b.rejectionReason||'').trim().slice(0,1000);
  if(action==='reject'&&!reason)return fail('Provide a rejection reason');
  const r=await sql`UPDATE karyam_attendance SET approval_status=${action==='approve'?'approved':'rejected'},reviewed_by=${a.id},rejection_reason=${reason||null},updated_at=now()
  WHERE id=${id} AND approval_status='pending' AND user_id<>${a.id} RETURNING *`;
  if(!r[0])return fail('No eligible pending attendance record. You cannot approve your own attendance.',409);
  await log(sql,a,'update','attendance',action);return out(attendance(r[0]));
 }
 return fail('This attendance operation has not been migrated yet.',501);
}
async function directoryOps(sql:SQL,a:Actor,req:NextRequest,p:string[]){
 const kind=p[0],sub=p[1]||'',action=p[2]||'',q=req.nextUrl.searchParams,method=req.method;
 const schema=kind==='contacts'?contact:partner;
 async function add(input:unknown){
  const parsed=schema.safeParse(input);if(!parsed.success)throw new Error(parsed.error.issues[0]?.message||'Invalid fields');
  const data={...parsed.data,...(kind==='contacts'?{status:'pending'}:{totalOrders:0,totalSpent:0,loyaltyPoints:0})};
  const rows=await sql`INSERT INTO karyam_directory(kind,data,created_by) VALUES(${kind},${JSON.stringify(data)}::jsonb,${a.id}) RETURNING *`;return rec(rows[0]);
 }
 if(method==='GET'){
  if(uuid.safeParse(sub).success){const r=await sql`SELECT * FROM karyam_directory WHERE id=${sub} AND kind=${kind}`;return r[0]?out(rec(r[0])):fail('Record not found',404);}
  if(sub&&!['search','stats','type','tag'].includes(sub))return fail('This operation is not migrated yet.',501);
  const results=(await sql`SELECT * FROM karyam_directory WHERE kind=${kind} ORDER BY created_at DESC LIMIT 5000`).map(rec);
  if(sub==='stats'&&kind==='partners'){const active=results.filter(r=>r.active).length;const group=(k:(r:Row)=>string)=>Object.entries(results.reduce((o,r)=>{const key=k(r);o[key]=(o[key]||0)+1;return o;},{} as Record<string,number>)).map(([_id,count])=>({_id,count}));return out({totalCount:results.length,activeCount:active,inactiveCount:results.length-active,byType:group(r=>r.partnerType),byCountry:group(r=>r.address?.country||'Unknown'),recentlyAdded:results.slice(0,5)});}
  const term=(q.get('search')||q.get('query')||q.get('q')||'').toLowerCase();
  const rows=results.filter(r=>(!term||[r.name,r.email,r.phone,r.company,r.address?.city].some(v=>String(v||'').toLowerCase().includes(term)))&&(!q.get('type')||r.partnerType===q.get('type'))&&(!q.has('active')||String(r.active)===q.get('active'))&&(!q.get('city')||r.address?.city===q.get('city'))&&(!q.get('country')||r.address?.country===q.get('country'))&&(!q.get('tags')||String(q.get('tags')).split(',').every(t=>r.tags?.includes(t)))&&(!q.get('startDate')||String(r.createdAt).slice(0,10)>=q.get('startDate')!)&&(!q.get('endDate')||String(r.createdAt).slice(0,10)<=q.get('endDate')!)&&(sub!=='type'||r.partnerType===action)&&(sub!=='tag'||r.tags?.includes(action)));
  const sort=q.get('sort')||'createdAt';if(['name','createdAt','email','totalSpent'].includes(sort)){const direction=q.get('order')==='asc'?1:-1;rows.sort((a,b)=>direction*String(a[sort]??'').localeCompare(String(b[sort]??''),undefined,{numeric:true}));}
  return out(kind==='partners'&&!sub?paginate(rows,int(q.get('page'),1,100000),int(q.get('limit'),20)):rows);
 }
 if(method==='POST'&&!sub){const data=await req.json().catch(()=>null);try{const result=await add(data);await log(sql,a,'create',kind,'Record created');return out(result,201);}catch(e){return fail((e as {code?:string}).code==='23505'?'A partner with this email already exists.':e instanceof Error&&!(e as {code?:string}).code?e.message:'Record could not be saved',400);}}
 if(method==='POST'&&sub==='import'&&kind==='contacts'){const data=await req.json().catch(()=>null);if(!Array.isArray(data?.rows)||data.rows.length>500)return fail('Provide up to 500 rows');let created=0;const failed=[];for(const [i,row] of data.rows.entries()){try{await add(row);created++;}catch{failed.push({row:i+1,message:'Invalid or duplicate record'});}}await log(sql,a,'import',kind,'Imported '+created+' contacts');return out({created,failed});}
 if(!uuid.safeParse(sub).success)return fail('Operation not migrated',501);
 const existing=(await sql`SELECT * FROM karyam_directory WHERE id=${sub} AND kind=${kind}`)[0];
 if(!existing)return fail('Record not found',404);
 if(method==='DELETE'){await sql`DELETE FROM karyam_directory WHERE id=${sub} AND kind=${kind}`;await log(sql,a,'delete',kind,'Record deleted');return out({message:'Record deleted'});}
 const b=await req.json().catch(()=>null);if(!b||typeof b!=='object')return fail('Invalid request');
 let data=existing.data as Row;
 if(method==='PUT'&&!action){const parsed=schema.safeParse({...data,...b});if(!parsed.success)return fail(parsed.error.issues[0]?.message||'Invalid fields');data={...data,...parsed.data};}
 else if(method==='PATCH'&&kind==='partners'&&action==='status'&&typeof b.active==='boolean')data={...data,active:b.active};
 else if(method==='PATCH'&&kind==='partners'&&action==='tags'&&['add','remove'].includes(p[3])){const parsed=tags.safeParse(b.tags);if(!parsed.success)return fail('Invalid tags');data={...data,tags:p[3]==='add'?[...new Set([...(data.tags||[]),...parsed.data])]:data.tags.filter((t:string)=>!parsed.data.includes(t))};}
 else if(method==='PATCH'&&kind==='contacts'&&action==='review'&&['approved','rejected'].includes(b.decision)){if(b.decision==='rejected'&&!String(b.note||'').trim())return fail('Provide a rejection reason');data={...data,status:b.decision,reviewedBy:a.id,reviewedAt:new Date().toISOString(),reviewNote:String(b.note||'').slice(0,500)};}
 else return fail('Operation not migrated',501);
 const rows=await sql`UPDATE karyam_directory SET data=${JSON.stringify(data)}::jsonb,updated_at=now() WHERE id=${sub} AND kind=${kind} RETURNING *`;
 await log(sql,a,'update',kind,'Record updated');return out(rec(rows[0]));
}
async function handle(req:NextRequest,ctx:Ctx){
 try{
  if(!process.env.DATABASE_URL)return fail('Database not configured',503);
  const sql=neon(process.env.DATABASE_URL);const a=await actor(sql,req);
  if(!a)return fail('Unauthorized',401);
  if(a.must_change_password)return fail('Change your temporary password before continuing',403,'PASSWORD_CHANGE_REQUIRED');
  const p=(await ctx.params).path, key=p.join('/'), m=req.method, q=req.nextUrl.searchParams;
  if(p[0]==='attendance')return await attendanceOps(sql,a,req,p);
  if(p[0]==='notifications'){
   if(m==='GET'){const n=await sql`SELECT count(*) AS total FROM karyam_notifications WHERE user_id=${a.id} AND NOT is_read`;if(key==='notifications/unread-count')return out({unreadCount:count(n[0]?.total)});const rows=await sql`SELECT id AS "_id",title,message,type,is_read AS "isRead",created_at AS "createdAt" FROM karyam_notifications WHERE user_id=${a.id} AND (${q.get('unreadOnly')==='true'}=false OR NOT is_read) ORDER BY created_at DESC LIMIT ${int(q.get('limit'),20)}`;return out({success:true,count:rows.length,unreadCount:count(n[0]?.total),hasMore:false,nextCursor:null,data:rows});}
   if(m==='PATCH'&&key==='notifications/read-all'){await sql`UPDATE karyam_notifications SET is_read=true WHERE user_id=${a.id}`;return out({success:true});}
   if(m==='PATCH'&&uuid.safeParse(p[1]).success&&p[2]==='read'){await sql`UPDATE karyam_notifications SET is_read=true WHERE user_id=${a.id} AND id=${p[1]}`;return out({success:true});}
   if(m==='DELETE'&&uuid.safeParse(p[1]).success){await sql`DELETE FROM karyam_notifications WHERE user_id=${a.id} AND id=${p[1]}`;return out({success:true});}
  }
  if(key==='activity/batch'&&m==='POST'){const b=await req.json().catch(()=>null);if(!Array.isArray(b?.logs)||b.logs.length>10)return fail('Invalid batch');for(const item of b.logs){if(!['view','export','import'].includes(item.action))continue;await sql`INSERT INTO karyam_activity(user_id,action,resource,details,status,origin) VALUES(${a.id},${item.action},${String(item.resource||'').slice(0,100)},${String(item.details||'').slice(0,500)},'success','client')`;}return out({success:true});}
  if(a.role!=='root')return fail('Not authorized',403);
  if(['contacts','partners'].includes(p[0]))return await directoryOps(sql,a,req,p);
  if(m==='GET'&&key==='admin/stats'){const u=await sql`SELECT count(*) AS total,count(*) FILTER(WHERE status='active') AS active,count(*) FILTER(WHERE status='pending') AS pending FROM karyam_users`;const alerts=await sql`SELECT count(*) AS total FROM karyam_activity WHERE status='error' AND created_at>=now()-interval '7 days'`;return out({totalUsers:count(u[0]?.total),activeUsers:count(u[0]?.active),pendingApprovals:count(u[0]?.pending),systemAlerts:count(alerts[0]?.total),systemAlertWindowDays:7});}
  if(m==='GET'&&['admin/users','users'].includes(key)){const u=await sql`SELECT id AS "_id",id,name,email,role,status,created_at AS "createdAt" FROM karyam_users ORDER BY created_at`;return out(u);}
  if(m==='GET'&&(key==='approvals/stats'||key==='approvals/all')){const rows=await sql`SELECT a.*,u.name,u.username FROM karyam_attendance a JOIN karyam_users u ON a.user_id=u.id WHERE a.approval_status='pending' AND a.user_id<>${a.id} ORDER BY a.day DESC`;const stats={attendance:rows.length,total:rows.length};return out(key==='approvals/all'?{sections:['attendance'],attendance:rows.map(attendance),summary:stats}:{sections:['attendance'],...stats});}
  if(m==='GET'&&key==='teams/live-status'){const rows=await sql`SELECT id,name,manager_id FROM karyam_teams ORDER BY name`;if(!rows.length)return out({data:[]});const people=await sql`SELECT t.team_id,u.id,u.name,u.role,a.check_in,a.check_out,a.status FROM karyam_team_users t JOIN karyam_users u ON u.id=t.user_id LEFT JOIN karyam_attendance a ON a.user_id=u.id AND a.day=${day()}::date`;return out({data:rows.map(team=>({_id:team.id,name:team.name,manager:null,members:people.filter(p=>p.team_id===team.id).map(p=>({_id:p.id,name:p.name,role:p.role,position:null,online:false,checkedIn:!!p.check_in&&!p.check_out,checkInTime:p.check_in,checkOutTime:p.check_out,attendanceStatus:p.status,workLocation:null,locationName:null,projects:[]}))}))});}
  if(m==='GET'&&key==='health')return out({success:true,database:'neon'});
  return fail('This feature is not yet connected to the new database.',501);
 }catch(e){if((e as {code?:string}).code==='23505')return fail('A matching record already exists',409);console.error('Karyam core API failed',e instanceof Error?e.name:'unknown');return fail('Could not complete this operation. Please try again.',503);}
}
export const GET=handle;export const POST=handle;export const PUT=handle;export const PATCH=handle;export const DELETE=handle;
