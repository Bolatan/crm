// Codes are scoped to the selected estate. Legacy/manual codes remain unchanged.
export function nextBlockCode(codes) {
 let highest=0;
 for(const value of codes){
  if(typeof value!=='string')continue;
  const match=/^BLK-(\d+)$/i.exec(value.trim());
  if(!match)continue;
  const sequence=Number(match[1]);
  if(Number.isSafeInteger(sequence)&&sequence>highest)highest=sequence;
 }
 if(highest>=Number.MAX_SAFE_INTEGER)return null;
 return 'BLK-'+String(highest+1).padStart(3,'0');
}
