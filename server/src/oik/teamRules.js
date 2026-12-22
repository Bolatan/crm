// Team names are exact membership keys used by existing access scopes.
// Rename only explicitly, without merging or silently changing legacy team names.
const nameKey=name=>name.trim().toLowerCase();
export function teamInput(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['name','description'].includes(k)))throw Error('Provide a team name and optional description');
 const name=typeof body.name==='string'?body.name.trim():'';
 if(!name||name.length>100||/[\u0000-\u001f\u007f]/.test(name))throw Error('Enter a valid team name (1–100 characters)');
 if(body.description!==undefined&&(typeof body.description!=='string'||body.description.length>500))throw Error('Description must be at most 500 characters');
 return {name,description:(body.description||'').trim()};
}
export const teamNameExists=(teams,name)=>teams.some(t=>nameKey(t.name)===nameKey(name));
export function teamDirectory(registered,users){
 const teams=new Map(registered.map(t=>[t.name,{name:t.name,description:t.description||'',members:0,activeMembers:0,registered:true}]));
 for(const user of users){
  const name=user.team;
  if(typeof name!=='string'||!name.trim())continue;
  if(!teams.has(name))teams.set(name,{name,description:'',members:0,activeMembers:0,registered:false});
  const item=teams.get(name);item.members++;if(user.active!==false)item.activeMembers++;
 }
 return [...teams.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.name.localeCompare(b.name,'en',{sensitivity:'variant'}));
}
export function selectableTeam(value,teams){
 if(typeof value!=='string')throw Error('Select a registered team or No team');
 if(value===''||teams.some(t=>t.name===value))return value;
 throw Error('Select an existing team or create one in Administration > Teams');
}

// Team edits identify the precise existing name (not a case-folded name). The
// caller persists the catalogue and the optional membership update atomically.
export function teamEditPlan(teams,body){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['currentName','name','description'].includes(k))||typeof body.currentName!=='string'||!body.currentName.trim()||(!Object.hasOwn(body,'name')&&!Object.hasOwn(body,'description')))return {status:422,error:'Choose a team and provide its new name or description'};
 const previous=teams.find(t=>t.name===body.currentName);
 if(!previous)return {status:404,error:'Team not found or already renamed; refresh the team directory'};
 let next;
 try{
  // Validate the new data, but keep the exact old name for description-only edits.
  next=teamInput({name:Object.hasOwn(body,'name')?body.name:previous.name,description:Object.hasOwn(body,'description')?body.description:previous.description||''});
 }catch(e){return {status:422,error:e.message};}
 if(!Object.hasOwn(body,'name'))next.name=previous.name;
 const renamed=next.name!==previous.name;
 if(renamed&&teamNameExists(teams.filter(t=>t.name!==previous.name),next.name))return {status:409,error:'A team with this name already exists'};
 const team={...previous,...next,registered:true};
 return {previous,team,teams:teams.map(t=>t.name===previous.name?team:t),membershipUpdate:renamed?{filter:{team:previous.name},update:{$set:{team:team.name}}}:null};
}
