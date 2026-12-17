import {queueMail} from './queue.js';
import {transactionMessage,inspectionMessages} from './transactionNoticeRules.js';
export async function queueTransaction(module,doc,event,session){
 const message=transactionMessage(module,doc,event);
 if(message)await queueMail(message,session);
}
export async function queueInspection(doc,session,rescheduled=false){
 for(const message of inspectionMessages(doc,new Date(),rescheduled))await queueMail(message,session);
}
