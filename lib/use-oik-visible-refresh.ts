'use client';
import {useEffect,useRef,useState,useCallback} from 'react';
import {createVisibleRefresh} from './oik-visible-refresh.mjs';

type Options={
 intervalMs:number;
 enabled?:boolean;
 initial?:boolean;
 load:(manual:boolean,isCurrent:()=>boolean)=>Promise<void>;
};

// All manual, timed, and visibility refreshes share the same in-flight guard.
// When the view is disabled or unmounted, its old response cannot update it.
export function useOikVisibleRefresh({intervalMs,enabled=true,initial=true,load}:Options){
 const [refreshing,setRefreshing]=useState(false);
 const loadRef=useRef(load);
 const trigger=useRef<(()=>void)|null>(null);
 useEffect(()=>{loadRef.current=load;},[load]);
 useEffect(()=>{
  setRefreshing(false);
  if(!enabled)return;
  const scheduler=createVisibleRefresh({
   intervalMs,initial,isVisible:()=>!document.hidden&&document.hasFocus(),
   schedule:(callback,delay)=>window.setTimeout(callback,delay),
   cancel:handle=>window.clearTimeout(handle),
   load:(manual,isCurrent)=>loadRef.current(manual,isCurrent),onRefreshing:setRefreshing,
  });
  trigger.current=scheduler.refreshNow;
  document.addEventListener('visibilitychange',scheduler.visibilityChanged);
  window.addEventListener('focus',scheduler.visibilityChanged);window.addEventListener('blur',scheduler.visibilityChanged);
  return()=>{trigger.current=null;scheduler.stop();document.removeEventListener('visibilitychange',scheduler.visibilityChanged);window.removeEventListener('focus',scheduler.visibilityChanged);window.removeEventListener('blur',scheduler.visibilityChanged);};
 },[enabled,initial,intervalMs]);
 const refreshNow=useCallback(()=>trigger.current?.(),[]);
 return {refreshing,refreshNow};
}
