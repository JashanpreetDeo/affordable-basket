import {useEffect,useState} from 'react';
import {supabase} from './supabase-client.js';
export function useAccountSession(){
 const [state,setState]=useState({loading:Boolean(supabase),userId:null});
 useEffect(()=>{
  if(!supabase)return;
  let active=true,events=0;
  const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>{
   events++;if(active)setState({loading:false,userId:session?.user?.id??null});
  });
  supabase.auth.getSession().then(({data,error})=>{if(active&&!events)setState({loading:false,userId:error?null:data?.session?.user?.id??null});}).catch(()=>{if(active&&!events)setState({loading:false,userId:null});});
  return ()=>{active=false;subscription.unsubscribe();};
 },[]);
 return state;
}
