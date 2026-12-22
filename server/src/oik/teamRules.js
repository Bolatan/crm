// Team names are exact membership keys used by existing access scopes.
// Do not silently merge, rename, or change the casing of legacy team names.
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
