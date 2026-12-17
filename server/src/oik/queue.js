import {OikMail} from './artifactModels.js';
export async function queueMail(data,session=null){
 if(!data.recipientId)return;
 await OikMail.updateOne({key:data.key},{$setOnInsert:{...data,status:'pending',attempts:0,nextAt:data.nextAt||new Date()}},{upsert:true,session});
}
export const queueClient=(key,clientId,kind,module,recordId,subject,text,session=null,reminder=undefined)=>queueMail({key,recipientType:'client',recipientId:String(clientId||''),kind,module,recordId,subject,text,...(reminder?{reminder}:{})},session);
