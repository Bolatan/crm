import {DomainError} from '../services/domainError.js';
export const PIPELINE_STAGES=['enquiry','qualified','offer','won','lost'];
const closed=stage=>['won','lost'].includes(stage);
export function pipelineStageMove(current,input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['from','to','reason'].includes(k)))throw new DomainError(422,'Invalid pipeline stage change');
 const {from,to,reason}=input;
 if(!PIPELINE_STAGES.includes(from)||!PIPELINE_STAGES.includes(to)||from===to)throw new DomainError(422,'Choose two different pipeline stages');
 if(current!==from)throw new DomainError(409,'Opportunity changed; refresh the pipeline before moving it');
 if(reason!==undefined&&(typeof reason!=='string'||reason.length>1000))throw new DomainError(422,'Enter a stage change reason of up to 1000 characters');
 const text=reason?.trim()||'';
 if((closed(from)||closed(to))&&!text)throw new DomainError(422,'A reason is required when closing or reopening an opportunity');
 return {from,to,reason:text||null};
}
