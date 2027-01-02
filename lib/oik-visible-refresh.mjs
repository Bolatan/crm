// A visibility-aware scheduler shared by the CRM's read-only views.
export const OIK_REFRESH_MS = Object.freeze({ leads: 60_000, dashboard: 300_000, social: 300_000 });

/**
 * @param {{ intervalMs:number, initial?:boolean, isVisible:()=>boolean,
 * schedule:(callback:()=>void, delay:number)=>any, cancel:(handle:any)=>void,
 * load:(manual:boolean, isCurrent:()=>boolean)=>Promise<void>,
 * onRefreshing:(refreshing:boolean)=>void }} options
 */
export function createVisibleRefresh({intervalMs,initial=true,isVisible,schedule,cancel,load,onRefreshing}){
 let active=true, running=false, timer=null;
 const clear=()=>{if(timer!==null){cancel(timer);timer=null;}};
 const arm=()=>{clear();if(active&&isVisible())timer=schedule(()=>{timer=null;void run(false);},intervalMs);};
 async function run(manual=false){
  if(!active||running||!isVisible())return;
  clear();running=true;onRefreshing(true);
  try{await load(manual,()=>active);}
  catch{/* The view controls error presentation and retains its last data. */}
  finally{running=false;if(active){onRefreshing(false);arm();}}
 }
 const visibilityChanged=()=>{if(!isVisible()){clear();return;}void run(false);};
 if(initial)void run(false);else arm();
 return {refreshNow:()=>{void run(true);},visibilityChanged,stop:()=>{active=false;clear();}};
}

// Urgent future reminders are checked more frequently; overdue alerts don't keep the loop hot.
/** @param {{minutesUntil:number,management?:boolean}[]} alerts */
export function followupRefreshDelay(alerts){
 return alerts.some(a=>!a.management&&a.minutesUntil>0&&a.minutesUntil<=5)?30_000:120_000;
}
